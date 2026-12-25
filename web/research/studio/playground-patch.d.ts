/**
 * Unified Two-Way State & RFC 6902 JSON Patch engine for the AI Studio Playground.
 * Combines shared program state (Nightjar, arXiv:2512.14805), Shared Context Store
 * (CA-MCP, arXiv:2601.11595), a shared edit language for UI + NL edits
 * (arXiv:2608.26359), and AG-UI STATE_SNAPSHOT / STATE_DELTA patch streams.
 *
 * Pure zero-dependency module: zero node:* imports, browser- and server-safe.
 */
import type { DimSteerAxisValues } from './playground-dimsteer.js';
import type { PlaygroundModelId, PlaygroundThinkingLevel } from './playground-core.js';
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
export interface PlaygroundSnapshotInput {
    systemInstruction?: string;
    prompt?: string;
    structuredOutput?: boolean;
    jsonSchemaText?: string;
    targetRecall?: number;
    useCacheWeaver?: boolean;
    seedText?: string;
    splitEnabled?: boolean;
    evidenceIds?: readonly string[];
    rubricFocus?: readonly string[];
    dimSteerAxes?: Partial<DimSteerAxisValues>;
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
export declare function cloneSnapshot(snapshot: PlaygroundSnapshotInput): PlaygroundSharedSnapshot;
export declare function isAllowedPatchPath(path: unknown): path is string;
export declare function validateJsonPatchOp(raw: unknown): {
    ok: true;
    op: JsonPatchOp;
} | {
    ok: false;
    error: string;
};
export declare function sanitizeJsonPatchOps(rawOps: unknown): {
    ok: true;
    ops: JsonPatchOp[];
} | {
    ok: false;
    error: string;
};
/**
 * Checks whether proposed ops touch paths already modified after `baseRevision`.
 */
export declare function detectPatchConflicts(ops: readonly JsonPatchOp[], baseRevision: number, currentRevision: number, history: readonly PatchLogEntry[]): PatchConflict[];
/**
 * Atomically validates and applies an RFC 6902 patch batch with optional
 * optimistic-concurrency baseRevision conflict detection and inverse-op capture.
 */
export declare function applyJsonPatchWithLog(params: {
    snapshot: PlaygroundSnapshotInput;
    currentRevision: number;
    baseRevision?: number;
    rawOps: unknown;
    actor: PatchActor;
    summary?: string;
    history?: readonly PatchLogEntry[];
    entryId?: string;
    timestamp?: string;
}): PatchApplyResult;
/**
 * Generates minimal RFC 6902 diff operations between two snapshots so UI
 * edits and model tool-call edits share one identical edit language.
 */
export declare function createSnapshotDiffOps(prev: PlaygroundSharedSnapshot, next: PlaygroundSharedSnapshot): JsonPatchOp[];
/**
 * Replays a sequence of patch entries from a baseline snapshot up to `targetRevision`.
 * Clones `baseline` once and mutates the working copy in place with atomic LIFO
 * rollback on mid-entry failure, avoiding O(H · snapshotSize) full re-cloning.
 */
export declare function replayPatchLog(baseline: PlaygroundSnapshotInput, entries: readonly PatchLogEntry[], targetRevision?: number): {
    snapshot: PlaygroundSharedSnapshot;
    revision: number;
    appliedCount: number;
    error?: string;
};
/**
 * Applies the inverse operations of a patch entry to perform exact Undo.
 */
export declare function revertPatchEntry(snapshot: PlaygroundSnapshotInput, entry: PatchLogEntry): {
    ok: boolean;
    snapshot: PlaygroundSharedSnapshot;
    error?: string;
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
export declare function summarizePatchOps(ops: readonly JsonPatchOp[]): string;
//# sourceMappingURL=playground-patch.d.ts.map