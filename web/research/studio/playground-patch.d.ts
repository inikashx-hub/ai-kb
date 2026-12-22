/**
 * Unified Two-Way State & RFC 6902 JSON Patch engine for the AI Studio Playground.
 * Combines shared program state (Nightjar, arXiv:2512.14805), Shared Context Store
 * (CA-MCP, arXiv:2601.11595), a shared edit language for UI + NL edits
 * (arXiv:2608.26359), and AG-UI STATE_SNAPSHOT / STATE_DELTA patch streams.
 *
 * Pure zero-dependency module: zero node:* imports, browser- and server-safe.
 */
import type { DimSteerAxisValues } from './playground-dimsteer.js';
export type JsonPatchOpKind = 'add' | 'replace' | 'remove' | 'test';
export type PatchActor = 'user' | 'agent' | 'system' | 'patch';
export interface JsonPatchOp {
    op: JsonPatchOpKind;
    path: string;
    value?: unknown;
}
export interface PlaygroundBranchSnapshot {
    model: PlaygroundModelId;
    thinkingLevel: PlaygroundThinkingLevel;
    outputText: string;
}
export interface PlaygroundSharedSnapshot {
    systemInstruction: string;
    prompt: string;
    structuredOutput: boolean;
    jsonSchemaText: string;
    targetRecall: number;
    useCacheWeaver: boolean;
    seedText: string;
    splitEnabled: boolean;
    evidenceIds: string[];
    rubricFocus: string[];
    dimSteerAxes: DimSteerAxisValues;
    branchA: PlaygroundBranchSnapshot;
    branchB: PlaygroundBranchSnapshot;
}
export interface PatchConflict {
    path: string;
    reason: string;
    expectedBaseRevision: number;
    actualRevision: number;
}
export interface PatchLogEntry {
    id: string;
    revision: number;
    baseRevision: number;
    actor: PatchActor;
    summary: string;
    ops: JsonPatchOp[];
    reverseOps: JsonPatchOp[];
    timestamp: string;
    undone?: boolean;
}
export interface PatchApplyResult {
    ok: boolean;
    nextSnapshot: PlaygroundSharedSnapshot;
    nextRevision: number;
    appliedOps: JsonPatchOp[];
    reverseOps: JsonPatchOp[];
    conflicts: PatchConflict[];
    error?: string;
    entry?: PatchLogEntry;
}
export declare const ALLOWED_PATCH_PATHS: string[];
export declare function cloneSnapshot(snapshot: any): {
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
export declare function isAllowedPatchPath(path: any): boolean;
export declare function validateJsonPatchOp(raw: any): {
    ok: boolean;
    error: string;
    op?: undefined;
} | {
    error?: undefined;
    ok: boolean;
    op: {
        op: string;
        path: string;
        value?: undefined;
    };
} | {
    error?: undefined;
    ok: boolean;
    op: {
        op: string;
        path: string;
        value: any;
    };
};
export declare function sanitizeJsonPatchOps(rawOps: any): {
    ok: boolean;
    error: string;
    ops?: undefined;
} | {
    error?: undefined;
    ok: boolean;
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
/**
 * Checks whether proposed ops touch paths already modified after `baseRevision`.
 */
export declare function detectPatchConflicts(ops: any, baseRevision: any, currentRevision: any, history: any): {
    path: any;
    reason: string;
    expectedBaseRevision: any;
    actualRevision: any;
}[];
/**
 * Atomically validates and applies an RFC 6902 patch batch with optional
 * optimistic-concurrency baseRevision conflict detection and inverse-op capture.
 */
export declare function applyJsonPatchWithLog(params: any): {
    ok: boolean;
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
    appliedOps: never[];
    reverseOps: never[];
    conflicts: never[];
    error: string | undefined;
    entry?: undefined;
} | {
    ok: boolean;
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
    appliedOps: never[];
    reverseOps: never[];
    conflicts: {
        path: any;
        reason: string;
        expectedBaseRevision: any;
        actualRevision: any;
    }[];
    error: string;
    entry?: undefined;
} | {
    error?: undefined;
    ok: boolean;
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
    appliedOps: ({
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
    conflicts: never[];
    entry: {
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
    };
};
/**
 * Generates minimal RFC 6902 diff operations between two snapshots so UI
 * edits and model tool-call edits share one identical edit language.
 */
export declare function createSnapshotDiffOps(prev: any, next: any): {
    op: string;
    path: string;
    value: any;
}[];
/**
 * Replays a sequence of patch entries from a baseline snapshot up to `targetRevision`.
 * Clones `baseline` once and mutates the working copy in place with atomic LIFO
 * rollback on mid-entry failure, avoiding O(H · snapshotSize) full re-cloning.
 */
export declare function replayPatchLog(baseline: any, entries: any, targetRevision: any): {
    snapshot: {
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
    revision: number;
    appliedCount: number;
    error: string;
} | {
    error?: undefined;
    snapshot: {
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
    revision: number;
    appliedCount: number;
};
/**
 * Applies the inverse operations of a patch entry to perform exact Undo.
 */
export declare function revertPatchEntry(snapshot: any, entry: any): {
    ok: boolean;
    snapshot: {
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
    error?: undefined;
} | {
    ok: boolean;
    snapshot: {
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
    error: string | undefined;
};
/**
 * Declares the two-way MCP/Interactions API function-calling tools that let
 * Gemini read STATE_SNAPSHOT and emit validated RFC 6902 STATE_DELTA patches.
 */
export declare function buildTwoWayPatchTools(): ({
    type: string;
    name: string;
    description: string;
    parameters: {
        type: string;
        properties: {
            includeOutputs: {
                type: string;
                description: string;
            };
            baseRevision?: undefined;
            rationale?: undefined;
            ops?: undefined;
        };
        required?: undefined;
    };
} | {
    type: string;
    name: string;
    description: string;
    parameters: {
        type: string;
        properties: {
            includeOutputs?: undefined;
            baseRevision: {
                type: string;
                description: string;
            };
            rationale: {
                type: string;
                description: string;
            };
            ops: {
                type: string;
                description: string;
                items: {
                    type: string;
                    properties: {
                        op: {
                            type: string;
                            enum: string[];
                        };
                        path: {
                            type: string;
                        };
                        value: {};
                    };
                    required: string[];
                };
            };
        };
        required: string[];
    };
})[];
export declare function summarizePatchOps(ops: any): any;
//# sourceMappingURL=playground-patch.d.ts.map