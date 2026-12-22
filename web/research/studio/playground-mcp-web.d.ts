/**
 * MCP-Web Single-Tool Bridge (arXiv:2612.19621 — Lekschas & Reif, Dec 2026)
 * + DuetUI Bidirectional Context Loop (arXiv:2509.13444 — Xu et al., Sep 2025).
 *
 * Exposes the Playground's reactive state, RFC 6902 patch actions, Drive append
 * queue, and RETIRE stream controls through ONE unified MCP tool schema
 * (`playground_mcp_web`) so human GUI edits and external MCP clients share the
 * exact same state. Every manual edit feeds back as implicit DuetUI context
 * that synthesizes task-oriented micro-module proposals.
 *
 * Pure zero-dependency module: browser- and server-safe.
 */
export type McpWebAction = (typeof MCP_WEB_ACTIONS)[number];
export type DuetSignalKind = 'prompt_edit' | 'prefix_edit' | 'model_switch' | 'thinking_change' | 'recall_tune' | 'schema_toggle' | 'branch_run' | 'stream_revoke' | 'drive_queue' | 'patch_undo' | 'agent_accept' | 'agent_dismiss';
export type DuetFocusArea = 'grounding' | 'cost_latency' | 'structure' | 'export_aikb' | 'prompt_craft';
export interface DuetContextSignal {
    id: string;
    kind: DuetSignalKind;
    actor: 'human' | 'agent';
    detail: string;
    timestamp: string;
}
export interface DuetContextLoopState {
    signals: DuetContextSignal[];
    dismissedModuleIds: string[];
    acceptedCount: number;
    customModules: DuetTaskModule[];
}
export interface DuetPatchOp {
    op: 'replace' | 'add' | 'remove' | 'test';
    path: string;
    value?: unknown;
}
export interface DuetTaskModule {
    id: string;
    title: string;
    focus: DuetFocusArea;
    rationale: string;
    ctaLabel: string;
    actionType: 'patch' | 'queue_aikb' | 'set_tab' | 'toggle_split';
    branchId?: 'A' | 'B';
    targetTab?: string;
    patchOps?: DuetPatchOp[];
    source: 'synthesized' | 'mcp_agent';
}
export interface DuetSteeringSummary {
    humanSignals: number;
    agentSignals: number;
    acceptedCount: number;
    dominantFocus: DuetFocusArea;
    focusLabel: string;
    lastSignalDetail: string;
}
export interface McpWebKnowledgePackItem {
    id: string;
    title: string;
    subject?: string;
    tokensEst?: number;
    attached?: boolean;
}
export interface BidirectionalRecentEdit {
    revision: number;
    actor: string;
    summary: string;
    paths?: string[];
}
export interface BidirectionalEditContext {
    revision?: number;
    steering?: DuetSteeringSummary | null;
    recentEdits?: BidirectionalRecentEdit[];
    recentSignals?: Array<{
        kind: DuetSignalKind;
        actor: 'human' | 'agent';
        detail: string;
    }>;
}
export interface McpWebToolCallRequest {
    action: McpWebAction;
    baseRevision?: number;
    ops?: DuetPatchOp[];
    branchId?: 'A' | 'B';
    enabled?: boolean;
    tab?: string;
    summary?: string;
    includeOutputs?: boolean;
    packQuery?: string;
    module?: Partial<DuetTaskModule>;
}
export interface McpWebToolCallResult {
    content: Array<{
        type: 'text';
        text: string;
    }>;
    isError: boolean;
    action?: McpWebAction;
    normalizedRequest?: McpWebToolCallRequest;
    nextSnapshot?: PlaygroundSharedSnapshot;
    nextRevision?: number;
    appliedEntry?: PatchLogEntry;
    conflicts?: PatchConflict[];
}
export interface McpWebJsonRpcRequest {
    jsonrpc?: string;
    id?: string | number | null;
    method?: string;
    params?: Record<string, unknown>;
}
export interface McpWebJsonRpcResponse {
    jsonrpc: '2.0';
    id: string | number | null;
    result?: unknown;
    error?: {
        code: number;
        message: string;
    };
}
export interface McpWebSnapshotLike {
    systemInstruction?: string;
    prompt?: string;
    structuredOutput?: boolean;
    jsonSchemaText?: string;
    targetRecall?: number;
    useCacheWeaver?: boolean;
    seedText?: string;
    splitEnabled?: boolean;
    evidenceIds?: string[];
    rubricFocus?: string[];
    dimSteerAxes?: {
        conciseness?: number;
        citationStrictness?: number;
        trapDepth?: number;
        formality?: number;
    };
    branchA?: {
        model?: string;
        thinkingLevel?: string;
        outputText?: string;
    };
    branchB?: {
        model?: string;
        thinkingLevel?: string;
        outputText?: string;
    };
}
export interface McpWebExecutionContext {
    revision: number;
    snapshot: McpWebSnapshotLike;
    history?: readonly PatchLogEntry[];
    knowledgePacks?: readonly McpWebKnowledgePackItem[];
    activeStreams?: number;
    pendingDriveQueue?: number;
    steering?: DuetSteeringSummary;
    recentEdits?: readonly BidirectionalRecentEdit[];
}
export interface McpWebToolSchema {
    name: string;
    description: string;
    inputSchema: {
        type: 'object';
        properties: Record<string, unknown>;
        required: string[];
        additionalProperties: boolean;
    };
}
export declare const MCP_WEB_SINGLE_TOOL_NAME = "playground_mcp_web";
export declare const MCP_WEB_PROTOCOL_VERSION = "2025-11-25";
export declare const MCP_WEB_ACTIONS: string[];
export declare function buildMcpWebSingleToolSchema(): {
    name: string;
    description: string;
    inputSchema: {
        type: string;
        properties: {
            action: {
                type: string;
                enum: string[];
                description: string;
            };
            baseRevision: {
                type: string;
                minimum: number;
                description: string;
            };
            ops: {
                type: string;
                description: string;
                items: {
                    type: string;
                };
            };
            branchId: {
                type: string;
                enum: string[];
                description: string;
            };
            enabled: {
                type: string;
                description: string;
            };
            tab: {
                type: string;
                enum: string[];
                description: string;
            };
            summary: {
                type: string;
                description: string;
            };
            includeOutputs: {
                type: string;
                description: string;
            };
            packQuery: {
                type: string;
                description: string;
            };
            module: {
                type: string;
                description: string;
            };
        };
        required: string[];
        additionalProperties: boolean;
    };
};
export declare function validateMcpWebRequest(raw: any): {
    ok: boolean;
    error: string;
    request?: undefined;
} | {
    error?: undefined;
    ok: boolean;
    request: {
        action: string;
    };
};
export declare function executeMcpWebToolCall(args: any, context: any): {
    isError: boolean;
    content: {
        type: string;
        text: string;
    }[];
    conflicts?: undefined;
    action?: undefined;
    normalizedRequest?: undefined;
    nextSnapshot?: undefined;
    nextRevision?: undefined;
    appliedEntry?: undefined;
} | {
    isError: boolean;
    action: string;
    normalizedRequest: {
        action: string;
    };
    content: {
        type: string;
        text: string;
    }[];
    conflicts?: undefined;
    nextSnapshot?: undefined;
    nextRevision?: undefined;
    appliedEntry?: undefined;
} | {
    isError: boolean;
    action: string;
    conflicts: never[] | {
        path: any;
        reason: string;
        expectedBaseRevision: any;
        actualRevision: any;
    }[];
    content: {
        type: string;
        text: string;
    }[];
    normalizedRequest?: undefined;
    nextSnapshot?: undefined;
    nextRevision?: undefined;
    appliedEntry?: undefined;
} | {
    conflicts?: undefined;
    isError: boolean;
    action: string;
    normalizedRequest: {
        action: string;
        ops: ({
            op: string;
            path: string;
            value?: undefined;
        } | {
            op: string;
            path: string;
            value: any;
        } | undefined)[];
    };
    nextSnapshot: {
        systemInstruction: string;
        prompt: string;
        structuredOutput: boolean;
        jsonSchemaText: string;
        targetRecall: number;
        useCacheWeaver: boolean;
        seedText: string;
        splitEnabled: boolean;
        evidenceIds: any;
        rubricFocus: any;
        dimSteerAxes: {
            conciseness: number;
            citationStrictness: number;
            trapDepth: number;
            formality: number;
        };
        branchA: {
            model: any;
            thinkingLevel: any;
            outputText: string;
        };
        branchB: {
            model: any;
            thinkingLevel: any;
            outputText: string;
        };
    };
    nextRevision: any;
    appliedEntry: {
        id: any;
        revision: any;
        baseRevision: any;
        actor: any;
        summary: string;
        ops: ({
            op: string;
            path: string;
            value?: undefined;
        } | {
            op: string;
            path: string;
            value: any;
        } | undefined)[];
        reverseOps: ({
            op: string;
            path: any;
            value: any;
        } | {
            value?: undefined;
            op: string;
            path: any;
        } | undefined)[];
        timestamp: any;
    } | undefined;
    content: {
        type: string;
        text: string;
    }[];
};
export declare function handleMcpWebJsonRpc(payload: any, context: any): {
    jsonrpc: string;
    id: any;
    result: {
        protocolVersion?: undefined;
        capabilities?: undefined;
        serverInfo?: undefined;
        instructions?: undefined;
        tools?: undefined;
    };
    error?: undefined;
} | {
    jsonrpc: string;
    id: any;
    result: {
        protocolVersion: string;
        capabilities: {
            tools: {
                listChanged: boolean;
            };
        };
        serverInfo: {
            name: string;
            version: string;
        };
        instructions: string;
        tools?: undefined;
    };
    error?: undefined;
} | {
    jsonrpc: string;
    id: any;
    result: {
        protocolVersion?: undefined;
        capabilities?: undefined;
        serverInfo?: undefined;
        instructions?: undefined;
        tools: {
            name: string;
            description: string;
            inputSchema: {
                type: string;
                properties: {
                    action: {
                        type: string;
                        enum: string[];
                        description: string;
                    };
                    baseRevision: {
                        type: string;
                        minimum: number;
                        description: string;
                    };
                    ops: {
                        type: string;
                        description: string;
                        items: {
                            type: string;
                        };
                    };
                    branchId: {
                        type: string;
                        enum: string[];
                        description: string;
                    };
                    enabled: {
                        type: string;
                        description: string;
                    };
                    tab: {
                        type: string;
                        enum: string[];
                        description: string;
                    };
                    summary: {
                        type: string;
                        description: string;
                    };
                    includeOutputs: {
                        type: string;
                        description: string;
                    };
                    packQuery: {
                        type: string;
                        description: string;
                    };
                    module: {
                        type: string;
                        description: string;
                    };
                };
                required: string[];
                additionalProperties: boolean;
            };
        }[];
    };
    error?: undefined;
} | {
    jsonrpc: string;
    id: any;
    error: {
        code: number;
        message: string;
    };
    result?: undefined;
} | {
    error?: undefined;
    jsonrpc: string;
    id: any;
    result: {
        isError: boolean;
        content: {
            type: string;
            text: string;
        }[];
        conflicts?: undefined;
        action?: undefined;
        normalizedRequest?: undefined;
        nextSnapshot?: undefined;
        nextRevision?: undefined;
        appliedEntry?: undefined;
    } | {
        isError: boolean;
        action: string;
        normalizedRequest: {
            action: string;
        };
        content: {
            type: string;
            text: string;
        }[];
        conflicts?: undefined;
        nextSnapshot?: undefined;
        nextRevision?: undefined;
        appliedEntry?: undefined;
    } | {
        isError: boolean;
        action: string;
        conflicts: never[] | {
            path: any;
            reason: string;
            expectedBaseRevision: any;
            actualRevision: any;
        }[];
        content: {
            type: string;
            text: string;
        }[];
        normalizedRequest?: undefined;
        nextSnapshot?: undefined;
        nextRevision?: undefined;
        appliedEntry?: undefined;
    } | {
        conflicts?: undefined;
        isError: boolean;
        action: string;
        normalizedRequest: {
            action: string;
            ops: ({
                op: string;
                path: string;
                value?: undefined;
            } | {
                op: string;
                path: string;
                value: any;
            } | undefined)[];
        };
        nextSnapshot: {
            systemInstruction: string;
            prompt: string;
            structuredOutput: boolean;
            jsonSchemaText: string;
            targetRecall: number;
            useCacheWeaver: boolean;
            seedText: string;
            splitEnabled: boolean;
            evidenceIds: any;
            rubricFocus: any;
            dimSteerAxes: {
                conciseness: number;
                citationStrictness: number;
                trapDepth: number;
                formality: number;
            };
            branchA: {
                model: any;
                thinkingLevel: any;
                outputText: string;
            };
            branchB: {
                model: any;
                thinkingLevel: any;
                outputText: string;
            };
        };
        nextRevision: any;
        appliedEntry: {
            id: any;
            revision: any;
            baseRevision: any;
            actor: any;
            summary: string;
            ops: ({
                op: string;
                path: string;
                value?: undefined;
            } | {
                op: string;
                path: string;
                value: any;
            } | undefined)[];
            reverseOps: ({
                op: string;
                path: any;
                value: any;
            } | {
                value?: undefined;
                op: string;
                path: any;
            } | undefined)[];
            timestamp: any;
        } | undefined;
        content: {
            type: string;
            text: string;
        }[];
    };
};
export declare function createDuetContextLoop(): {
    signals: never[];
    dismissedModuleIds: never[];
    acceptedCount: number;
    customModules: never[];
};
export declare function sanitizeDuetContextLoop(raw: any): {
    signals: {
        id: string;
        kind: string;
        actor: string;
        detail: string;
        timestamp: any;
    }[];
    dismissedModuleIds: any;
    acceptedCount: number;
    customModules: never[];
};
export declare function recordDuetSignal(loop: any, signal: any): any;
export declare function dismissDuetModule(loop: any, moduleId: any): any;
export declare function registerMcpDuetModule(loop: any, module: any): any;
export declare function computeDuetSteeringSummary(loop: any): {
    humanSignals: number;
    agentSignals: number;
    acceptedCount: any;
    dominantFocus: string;
    focusLabel: any;
    lastSignalDetail: any;
};
export declare function synthesizeDuetModules(params: any): any[];
export declare function sanitizeKnowledgePacks(raw: any): {
    id: string;
    title: string;
    subject: any;
    tokensEst: number | undefined;
    attached: any;
}[];
export declare function sanitizeBidirectionalContext(raw: any): {
    revision: number | undefined;
    steering: {
        humanSignals: number;
        agentSignals: number;
        acceptedCount: number;
        dominantFocus: string;
        focusLabel: string;
        lastSignalDetail: string;
    } | null;
    recentEdits: {
        revision: number;
        actor: string;
        summary: string;
        paths: any;
    }[];
    recentSignals: {
        kind: string;
        actor: string;
        detail: string;
    }[];
} | null;
/**
 * Formats recent direct UI edits and DuetUI steering focus into a bounded,
 * cache-safe volatile suffix block injected on the next Gemini API turn.
 */
export declare function buildBidirectionalContextBlock(ctx: any): string;
export declare function mapDimSteerAxisToDuetKind(axisId: any): "prompt_edit" | "recall_tune";
export declare function buildMcpWebBridgeSnippet(endpointUrl: any): string;
//# sourceMappingURL=playground-mcp-web.d.ts.map