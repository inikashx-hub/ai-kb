/**
 * Shared Google Drive Bridge pure engine for AI Studio Playground.
 *
 * Complements an existing Google AI Studio -> Google Drive -> Apps Script -> ai-kb
 * pipeline using shared Drive naming/folder conventions (default marker: "append ai-kb").
 * Handles marker detection, clean markdown serialization/parsing, invisible replay
 * metadata footers, content-hash deduplication, conflict detection, append-queue
 * state transitions, and RFC 6902 patch ops for undoable imports.
 *
 * Pure zero-dependency module: browser- and server-safe.
 */
export type DriveTriggerMode = 'filename' | 'folder';
export type DriveMarkerState = 'triggered' | 'draft' | 'external';
export type DriveOwnership = 'app_created' | 'external_readonly';
export type DriveQueueStatus = 'pending' | 'writing' | 'written' | 'conflict' | 'failed';
export type DriveBranchId = 'A' | 'B';
export interface DriveBridgeConfig {
    workspaceSlot: string;
    inboxFolderId: string;
    inboxFolderName: string;
    triggerMode: DriveTriggerMode;
    triggerMarker: string;
    filenameTemplate: string;
    includeReplayFooter: boolean;
}
export interface DriveBridgeItem {
    fileId: string;
    name: string;
    mimeType: string;
    modifiedTime: string;
    headRevisionId?: string;
    webViewLink?: string;
    parents?: string[];
    appProperties?: Record<string, string>;
    canEdit?: boolean;
    isAppCreated?: boolean;
    markerState: DriveMarkerState;
    ownership: DriveOwnership;
    contentHash?: string;
}
export interface DriveReplayDimSteerAxes {
    conciseness: number;
    citationStrictness: number;
    trapDepth: number;
    formality: number;
}
export interface ReplayFooterMeta {
    model?: string;
    thinkingLevel?: string;
    temperature?: number;
    structuredOutput?: boolean;
    targetRecall?: number;
    dimSteerAxes?: DriveReplayDimSteerAxes;
    prefixKey?: string;
    sourceRevision?: number;
    branchId?: DriveBranchId;
    versionId?: number;
    exportedAt?: string;
}
export interface SerializeMarkdownInput {
    title: string;
    systemInstruction?: string;
    prompt: string;
    output: string;
    citations?: Array<{
        title: string;
        url?: string;
    }>;
    createdAt?: string;
    replayMeta?: ReplayFooterMeta;
    includeReplayFooter?: boolean;
}
export interface ParsedDriveMarkdown {
    title: string;
    systemInstruction: string;
    prompt: string;
    output: string;
    replayMeta: ReplayFooterMeta | null;
    cleanMarkdown: string;
    contentHash: string;
}
export interface DriveQueueEntry {
    queueId: string;
    branchId: DriveBranchId;
    title: string;
    targetFileName: string;
    targetFolderId: string;
    applyMarker: boolean;
    markdownBody: string;
    contentHash: string;
    duplicateOfFileId: string | null;
    duplicateOfName: string | null;
    status: DriveQueueStatus;
    sourceRevision: number;
    linkedFileId: string | null;
    linkedCanEdit: boolean;
    createdAt: string;
    writtenFileId?: string;
    writtenWebViewLink?: string;
    errorMessage?: string;
}
export interface DriveMarkdownSections {
    systemInstruction: string;
    prompt: string;
    output: string;
}
export interface LinkedDriveDoc {
    fileId: string;
    name: string;
    mimeType: string;
    modifiedTime: string;
    headRevisionId?: string;
    contentHash: string;
    ownership: DriveOwnership;
    webViewLink?: string;
    branchId?: DriveBranchId;
    baseSections?: DriveMarkdownSections;
}
export interface DuplicateCheckResult {
    isDuplicate: boolean;
    reason: 'none' | 'matches_queue' | 'matches_drive';
    matchedId: string | null;
    matchedName: string | null;
}
export interface ConflictCheckResult {
    hasConflict: boolean;
    reason: 'none' | 'modified_time_changed' | 'content_hash_changed' | 'both_changed' | 'head_revision_changed';
}
export interface BridgePatchOp {
    op: 'replace';
    path: string;
    value: unknown;
}
export interface LineDiffOp {
    kind: 'same' | 'del' | 'add';
    line: string;
}
export type SectionMergeStatus = 'same' | 'local_only' | 'remote_only' | 'auto_merged' | 'conflict';
export type DriveSyncField = keyof DriveMarkdownSections;
export interface SectionMergeOutcome {
    field: DriveSyncField;
    label: string;
    status: SectionMergeStatus;
    base: string;
    local: string;
    remote: string;
    merged: string;
    diffLines: LineDiffOp[];
}
export interface ThreeWayMarkdownMergeResult {
    hasConflicts: boolean;
    hasAnyChanges: boolean;
    autoMergedCount: number;
    conflictFields: DriveSyncField[];
    sections: SectionMergeOutcome[];
    mergedSections: DriveMarkdownSections;
}
export declare const DEFAULT_DRIVE_BRIDGE_CONFIG: DriveBridgeConfig;
export declare function normalizeDriveBridgeConfig(raw?: Partial<DriveBridgeConfig> | null): DriveBridgeConfig;
/**
 * Strips the invisible Playground replay metadata HTML comment footer so
 * human-visible markdown and content hashes match Apps Script output.
 */
export declare function stripReplayFooter(markdown: string): {
    cleanMarkdown: string;
    replayMeta: ReplayFooterMeta | null;
};
/**
 * Deterministic 32-bit FNV-1a hex content hash over normalized markdown
 * (ignoring line endings, trailing whitespace, and replay metadata footer).
 */
export declare function computeNormalizedContentHash(markdown: string): string;
export declare function isAppCreatedDriveFile(file: {
    appProperties?: Record<string, string> | null;
    isAppCreated?: boolean;
}): boolean;
export declare function detectMarkerState(params: {
    name: string;
    parents?: string[];
    folderName?: string;
    config: DriveBridgeConfig;
    isAppCreated?: boolean;
    appProperties?: Record<string, string> | null;
}): DriveMarkerState;
export declare function classifyDriveItem(raw: {
    id?: string;
    fileId?: string;
    name?: string;
    mimeType?: string;
    modifiedTime?: string;
    headRevisionId?: string;
    webViewLink?: string;
    parents?: string[];
    appProperties?: Record<string, string>;
    canEdit?: boolean;
    isAppCreated?: boolean;
}, config: DriveBridgeConfig, folderName?: string): DriveBridgeItem;
export declare function buildBridgeFilename(params: {
    title: string;
    createdAt?: string;
    applyMarker: boolean;
    config: DriveBridgeConfig;
}): string;
export declare function serializePlaygroundRunToMarkdown(input: SerializeMarkdownInput): string;
export declare function parseDriveMarkdownToPlayground(rawContent: string, fileName?: string): ParsedDriveMarkdown;
export declare function checkDuplicateDraft(params: {
    contentHash: string;
    queueEntries: readonly DriveQueueEntry[];
    driveItems: readonly DriveBridgeItem[];
    excludeQueueId?: string;
}): DuplicateCheckResult;
export declare function detectDriveConflict(params: {
    linkedDoc: LinkedDriveDoc | null;
    remoteModifiedTime?: string;
    remoteContentHash?: string;
    remoteHeadRevisionId?: string;
}): ConflictCheckResult;
/**
 * Computes a clean line-level diff between `before` and `after` Markdown text.
 * Uses trim-prefix/suffix + DP LCS on medium sections, with a graceful line-set fallback
 * if either side exceeds the bounded DP window.
 */
export declare function diffMarkdownLines(before: string, after: string): LineDiffOp[];
/**
 * 3-way Markdown merge across System Instruction, Prompt, and Response sections.
 * Disjoint section edits and disjoint line edits merge automatically; overlapping
 * line edits produce a structured conflict outcome with git-style markers and line diffs.
 */
export declare function mergeDriveMarkdownThreeWay(params: {
    base?: Partial<DriveMarkdownSections> | null;
    local: DriveMarkdownSections;
    remote: DriveMarkdownSections;
}): ThreeWayMarkdownMergeResult;
export declare function buildDriveBridgeSnapshotOps(params: {
    branchId: DriveBranchId;
    parsed: Pick<ParsedDriveMarkdown, 'systemInstruction' | 'prompt' | 'output' | 'replayMeta'>;
    allowEmpty?: boolean;
}): BridgePatchOp[];
export declare function enqueueDraftEntry(queue: readonly DriveQueueEntry[], entry: DriveQueueEntry): DriveQueueEntry[];
export declare function updateQueueEntry(queue: readonly DriveQueueEntry[], queueId: string, patch: Partial<DriveQueueEntry>): DriveQueueEntry[];
export declare function removeQueueEntry(queue: readonly DriveQueueEntry[], queueId: string): DriveQueueEntry[];
//# sourceMappingURL=playground-drive-bridge.d.ts.map