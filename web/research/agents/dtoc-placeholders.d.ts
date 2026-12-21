/**
 * Reversible Tool-Output Placeholders (DTOC, arXiv:2609.26121)
 *
 * Replaces lossy rolling summaries and irreversible truncation with explicit,
 * reversible context management:
 *   1. Persist raw tool outputs in the run artifact store (`run_artifacts`).
 *   2. Insert compact, schema-aware placeholders (`[[DTOC:dtoc_...]]`) into the
 *      active prompt so reasoning retains exact structural awareness (keys, line
 *      count, shape, args digest, IFC label, artifact link).
 *   3. Capture tool outputs from folded/compacted middle turns so nothing is
 *      irreversibly lost during rolling or graph-based compaction.
 *   4. Allow one-step on-demand restoration (`restore_tool_output`) by
 *      placeholderId or artifactId—full payload or targeted jsonPath / line
 *      range / pattern slice—while respecting CaMeL quarantine & Fides IFC.
 *
 * Pure, runtime-agnostic TypeScript (zero Node/DOM globals).
 */
export declare const DTOC_VERSION = 1;
export declare const DTOC_TOOL_NAME = "restore_tool_output";
export declare const DTOC_PLACEHOLDER_PREFIX = "dtoc_";
export declare const DEFAULT_DTOC_INLINE_THRESHOLD_BYTES = 8192;
export declare const DEFAULT_DTOC_COMPACT_THRESHOLD_BYTES = 512;
export declare const DEFAULT_DTOC_MAX_ENTRIES = 128;
export declare const DEFAULT_DTOC_RESTORE_MAX_CHARS = 16000;
export declare const MAX_DTOC_RESTORE_CHARS = 40000;
export declare const MAX_DTOC_FETCH_BYTES = 256000;
export declare const DTOC_TOOL_NAME_SET: Set<string>;
export declare function isDtocTool(toolName?: string): boolean;
export declare const RESTORE_TOOL_OUTPUT_DECLARATION: {
    name: string;
    description: string;
    parameters: {
        type: string;
        properties: {
            placeholderId: {
                type: string;
                description: string;
            };
            artifactId: {
                type: string;
                description: string;
            };
            jsonPath: {
                type: string;
                description: string;
            };
            pattern: {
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
            offsetChars: {
                type: string;
                description: string;
            };
            maxChars: {
                type: string;
                description: string;
            };
            rehydrateIntoContext: {
                type: string;
                description: string;
            };
        };
    };
};
export type DtocPlaceholderStatus = 'placeholder' | 'compacted_placeholder' | 'restored';
export type DtocOutputFormat = 'json' | 'markdown' | 'table' | 'code' | 'text';
export interface DtocPlaceholderRecord {
    placeholderId: string;
    artifactId: string;
    contentHash: string;
    runId: string;
    workspaceId: string;
    round: number;
    turnIdx: number;
    callId: string;
    toolName: string;
    argsDigest: string;
    format: DtocOutputFormat;
    bytes: number;
    placeholderBytes: number;
    tokensEst: number;
    lineCount: number;
    shapeSummary: string;
    headPreview: string;
    tailPreview: string;
    status: DtocPlaceholderStatus;
    restoredCount: number;
    lastRestoredRound: number | null;
    restoredAt: string;
    quarantined: boolean;
    varHandle: string;
    confidentiality: string;
    integrity: string;
    createdAt: string;
}
export interface DtocStats {
    totalPlaceholders: number;
    activePlaceholders: number;
    compactedPlaceholders: number;
    restoredPlaceholders: number;
    totalRestorations: number;
    totalOriginalBytes: number;
    totalPlaceholderBytes: number;
    bytesSaved: number;
    tokensSavedEst: number;
}
export interface DtocState {
    version: number;
    entries: Record<string, DtocPlaceholderRecord>;
    order: string[];
    artifactToPlaceholder: Record<string, string>;
    stats: DtocStats;
}
export declare function extractArgsDigest(args?: any, maxLen?: number): string;
export declare function analyzeToolOutputStructure(serialized: string, parsedObj?: any): {
    format: DtocOutputFormat;
    lineCount: number;
    shapeSummary: string;
};
export declare function computeDtocPlaceholderId({ workspaceId, toolName, contentHash, round, turnIdx, }?: {
    workspaceId?: string;
    toolName?: string;
    contentHash?: string;
    round?: number;
    turnIdx?: number;
}): string;
export declare function formatDtocPlaceholderMarker({ placeholderId, artifactId, toolName, bytes, lineCount, shapeSummary, argsDigest, quarantined, varHandle, }: {
    placeholderId: string;
    artifactId: string;
    toolName?: string;
    bytes?: number;
    lineCount?: number;
    shapeSummary?: string;
    argsDigest?: string;
    quarantined?: boolean;
    varHandle?: string;
}): string;
export declare function createEmptyDtocState(): DtocState;
export declare function normalizeDtocState(raw?: any): DtocState;
/**
 * Synchronous pass: compress large tool outputs / turn text parts inline into reversible
 * DTOC placeholders (`[[DTOC:...]]` + `[[OFFLOAD:...]]`) and emit unique artifact records.
 */
export declare function compressToolOutputsToPlaceholdersSync(loopContents?: any, { thresholdBytes, runId, workspaceId, nextIdFn, contentAddressed, dtocState, round, }?: any): {
    contents: any;
    artifacts: any[];
    placeholderIds: string[];
    dtocState: DtocState;
    offloadedCount: number;
    deduplicatedCount: number;
    savedBytes: number;
};
/**
 * Compress large tool outputs / turn text parts inline into reversible DTOC
 * placeholders (`[[DTOC:...]]` + `[[OFFLOAD:...]]`) and optionally persist
 * deduplicated artifact records via `saveArtifactFn`.
 */
export declare function compressToolOutputsToPlaceholders(loopContents?: any, options?: any): any;
/**
 * Render a compact `<dtoc-placeholders>` index block suitable for embedding in
 * compacted context anchors (`<session-summary>`) so every folded tool output
 * remains reversibly addressable in one step.
 */
export declare function renderDtocCompactionManifest(dtocState: DtocState | any, placeholderIds?: string[] | null, { maxItems, maxChars }?: {
    maxItems?: number;
    maxChars?: number;
}): string;
/**
 * Before rolling or ReCAP compaction folds/drops middle turns, capture every
 * non-trivial tool output inside `foldedTurns` as a persistent, reversible DTOC
 * placeholder in `run_artifacts` + `dtocState`, and generate `<dtoc-placeholders>`.
 */
export declare function captureFoldedToolOutputsAsPlaceholders({ foldedTurns, allTurns, dtocState, workspaceId, runId, round, minBytes, nextIdFn, contentAddressed, }?: {
    foldedTurns?: any[];
    allTurns?: any[];
    dtocState?: any;
    workspaceId?: string;
    runId?: string;
    round?: number;
    minBytes?: number;
    nextIdFn?: any;
    contentAddressed?: boolean;
}): {
    dtocState: DtocState;
    artifacts: any[];
    placeholderIds: string[];
    manifestMarkdown: string;
};
/**
 * Offload an arbitrary text/JSON payload (such as an EPHEMERAL glob/grep/read dump)
 * into a content-addressed run artifact + reversible DTOC placeholder record.
 */
export declare function createDtocPointerForPayload({ payload, toolName, argsDigest, callId, turnIdx, round, workspaceId, runId, dtocState, status, headChars, tailChars, nextIdFn, contentAddressed, }?: {
    argsDigest?: string | undefined;
    callId?: string | undefined;
    contentAddressed?: boolean | undefined;
    dtocState?: any;
    headChars?: number | undefined;
    nextIdFn?: any;
    payload?: any;
    round?: number | undefined;
    runId?: string | undefined;
    status?: DtocPlaceholderStatus | undefined;
    tailChars?: number | undefined;
    toolName?: string | undefined;
    turnIdx?: number | undefined;
    workspaceId?: string | undefined;
}): {
    dtocState: DtocState;
    placeholderId: string;
    artifactId: string;
    contentHash: string;
    marker: string;
    record: DtocPlaceholderRecord;
    artifact: {
        artifactId: string;
        placeholderId: string;
        contentHash: string;
        workspaceId: string;
        runId: string;
        toolName: string;
        content: string;
        bytes: number;
        summaryPreview: string;
        confidentiality: "external_connector" | "internal" | "private_workspace" | "public" | "secret";
        integrity: "endorsed_verified" | "quarantined_structured" | "trusted_internal" | "untrusted_raw" | "workspace_tainted";
        ifcLabel: import("../security/security-core.js").IfcLabel;
    } | null;
    deduplicated: boolean;
    bytes: number;
    shapeSummary: string;
    lineCount: number;
};
/**
 * Extract a targeted JSON dot/bracket path or slice (e.g., `result.items[0:5]`, `rows[2].name`)
 * from parsed JSON or raw JSON text.
 */
export declare function extractJsonPathValue(input: any, jsonPath?: string): {
    ok: boolean;
    value?: any;
    error?: string;
};
export declare function sliceLinesWithRange(text: string, startLine?: number, endLine?: number): {
    content: string;
    startLine: number;
    endLine: number;
    totalLines: number;
};
export declare function filterLinesByPattern(text: string, pattern: string, { contextLines, maxMatches }?: {
    contextLines?: number;
    maxMatches?: number;
}): {
    content: string;
    matchCount: number;
    totalLines: number;
};
/**
 * One-step on-demand DTOC restoration handler (`restore_tool_output`).
 * Resolves `placeholderId` or `artifactId`, enforces CaMeL quarantine fail-closed,
 * fetches raw artifact content, applies optional targeted extraction, and updates
 * `dtocState` restoration telemetry.
 */
export declare function resolveDtocRestoration({ dtocState, args, fetchArtifactFn, capabilityVars, runId, currentRound, }: {
    dtocState?: any;
    args?: any;
    fetchArtifactFn: (artifactId: string, opts?: {
        runId?: string;
        offsetChars?: number;
        maxChars?: number;
        allowLargeSlice?: boolean;
    }) => Promise<any> | any;
    capabilityVars?: any;
    runId?: string;
    currentRound?: number;
}): Promise<{
    ok: boolean;
    placeholderId: string;
    artifactId: string;
    dtocState: DtocState;
    error: string;
} | {
    varHandle?: string | undefined;
    integrity?: string | undefined;
    sourceKind?: string | undefined;
    sourceOrigin?: string | undefined;
    typedPayload?: any;
    error?: string | undefined;
    ok: boolean;
    blocked: boolean;
    quarantined: boolean;
    placeholderId: string;
    artifactId: string;
    dtocState: DtocState;
} | {
    error?: undefined;
    ok: boolean;
    restored: boolean;
    restoredComplete: boolean;
    mode: "char_slice" | "full" | "json_path" | "line_range" | "pattern";
    placeholderId: string;
    artifactId: string;
    toolName: string;
    argsDigest: string;
    totalBytes: number;
    totalLines: number;
    offsetChars: number;
    returnedChars: number;
    hasMore: boolean;
    nextOffsetChars: number | null;
    content: string;
    confidentiality: any;
    integrity: any;
    ifcLabel: any;
    dtocState: DtocState;
}>;
/**
 * Loop compaction primitives, repeat-call guard, artifact offloading, and rolling summary helpers.
 */
//# sourceMappingURL=dtoc-placeholders.d.ts.map