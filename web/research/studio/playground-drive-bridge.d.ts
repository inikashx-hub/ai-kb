export interface DriveBridgeConfig {
    enabled: boolean;
    folderName: string;
    autoSync: boolean;
    conflictStrategy: 'manual' | 'prefer_local' | 'prefer_remote';
    workspaceSlot?: string;
    triggerMarker?: string;
    triggerMode?: 'filename' | 'folder';
    inboxFolderId?: string;
    inboxFolderName?: string;
    includeReplayFooter?: boolean;
    [key: string]: unknown;
}
export interface PlaygroundDriveConfigState {
    enabled: boolean;
    folderName: string;
    autoSync: boolean;
    conflictStrategy: 'manual' | 'prefer_local' | 'prefer_remote';
    workspaceSlot?: string;
    triggerMarker: string;
    triggerMode: 'filename' | 'folder';
    inboxFolderId: string;
    inboxFolderName: string;
    includeReplayFooter: boolean;
    [key: string]: unknown;
}
export interface DriveQueueEntry {
    id?: string;
    queueId?: string;
    branchId?: 'A' | 'B';
    title?: string;
    filename?: string;
    targetFileName?: string;
    targetFolderId?: string;
    applyMarker?: boolean;
    markdown?: string;
    markdownBody?: string;
    contentHash: string;
    duplicateOfFileId?: string | null;
    duplicateOfName?: string | null;
    status: 'pending' | 'writing' | 'written' | 'synced' | 'conflict' | 'failed';
    sourceRevision?: number;
    linkedFileId?: string | null;
    linkedCanEdit?: boolean;
    createdAt: string;
    updatedAt?: string;
    error?: string;
    errorMessage?: string;
    writtenFileId?: string;
    writtenWebViewLink?: string;
}
export interface DriveClassifiedItem {
    fileId: string;
    name: string;
    mimeType: string;
    modifiedTime: string;
    headRevisionId?: string;
    webViewLink?: string;
    canEdit: boolean;
    isAppCreated: boolean;
    markerState: 'triggered' | 'draft' | 'external';
    ownership: 'app_created' | 'external';
    contentHash: string;
}
export interface DriveSections {
    systemInstruction: string;
    prompt: string;
    output: string;
}
export interface DriveParsedDoc extends Record<string, unknown> {
    id: string;
    title: string;
    model: string;
    updatedAt: string;
    systemInstruction: string;
    prompt: string;
    output: string;
    response: string;
    cleanMarkdown: string;
    contentHash: string;
    replayMeta: Record<string, unknown> | null;
    rawMarkdown: string;
}
export interface DriveDiffLine {
    type: 'same' | 'add' | 'del';
    line: string;
}
export interface DriveMergeSection {
    field: keyof DriveSections;
    label: string;
    status: 'same' | 'local_only' | 'remote_only' | 'auto_merged' | 'conflict';
    local: string;
    remote: string;
    merged: string;
    diffLines: DriveDiffLine[];
}
export interface DriveSectionMergeResult {
    sections: DriveMergeSection[];
    mergedSections: DriveSections;
    conflictFields: Array<keyof DriveSections>;
    hasConflicts: boolean;
    hasAnyChanges: boolean;
    autoMergedCount: number;
}
export declare const DEFAULT_DRIVE_BRIDGE_CONFIG: DriveBridgeConfig;
export declare const DEFAULT_PLAYGROUND_DRIVE_CONFIG: PlaygroundDriveConfigState;
export declare function normalizeDriveBridgeConfig(raw: Partial<PlaygroundDriveConfigState> & {
    triggerMarker: string;
}): PlaygroundDriveConfigState;
export declare function normalizeDriveBridgeConfig(raw: unknown): DriveBridgeConfig;
export declare function computeNormalizedContentHash(text: string): string;
export declare function buildBridgeFilename(run?: {
    id?: string;
    title?: string;
    createdAt?: string;
    applyMarker?: boolean;
    config?: Partial<DriveBridgeConfig>;
}): string;
export declare function classifyDriveItem(item: {
    name?: string;
    mimeType?: string;
}): 'markdown' | 'json' | 'folder' | 'other';
export declare function classifyDriveItem(item: unknown, config: Partial<DriveBridgeConfig>, folderName?: string): DriveClassifiedItem;
export declare function serializePlaygroundRunToMarkdown(run?: Record<string, unknown>): string;
export declare function parseDriveMarkdownToPlayground(markdown: string, _fileName?: string): DriveParsedDoc;
export declare function checkDuplicateDraft(queue: DriveQueueEntry[], markdown: string): DriveQueueEntry | null;
export declare function checkDuplicateDraft(opts: {
    contentHash: string;
    queueEntries?: readonly DriveQueueEntry[];
    driveItems?: readonly Pick<DriveClassifiedItem, 'fileId' | 'name' | 'contentHash'>[];
}): {
    isDuplicate: boolean;
    matchedId: string | null;
    matchedName: string | null;
};
export declare function enqueueDraftEntry<T extends Partial<DriveQueueEntry>>(queue?: readonly T[], entry?: T): T[];
export declare function updateQueueEntry<T extends Partial<DriveQueueEntry>>(queue: readonly T[] | undefined, id: string, patch?: Partial<T>): T[];
export declare function removeQueueEntry<T extends Partial<DriveQueueEntry>>(queue: readonly T[] | undefined, id: string): T[];
export declare function detectDriveConflict(localHash: string, remoteHash: string, baseHash?: string): {
    conflict: boolean;
    kind: 'none' | 'local_ahead' | 'remote_ahead' | 'diverged';
};
export declare function detectDriveConflict(opts: {
    linkedDoc: {
        modifiedTime?: string;
        contentHash?: string;
        headRevisionId?: string;
    };
    remoteModifiedTime?: string;
    remoteContentHash?: string;
    remoteHeadRevisionId?: string;
}): {
    hasConflict: boolean;
    reason: string;
    remoteChanged?: boolean;
    localChanged?: boolean;
};
export declare function diffMarkdownLines(a: string, b: string): DriveDiffLine[];
export declare function mergeDriveMarkdownThreeWay(base: string, local: string, remote: string): {
    merged: string;
    hasConflicts: boolean;
};
export declare function mergeDriveMarkdownThreeWay(opts: {
    base: DriveSections | null;
    local: DriveSections;
    remote: DriveSections;
}): DriveSectionMergeResult;
export declare function buildDriveBridgeSnapshotOps(parsed: Record<string, unknown>): Array<{
    op: 'replace';
    path: string;
    value: unknown;
}>;
export declare function buildDriveBridgeSnapshotOps(opts: {
    branchId: 'A' | 'B';
    allowEmpty?: boolean;
    parsed: Partial<DriveSections> & Record<string, unknown>;
}): Array<{
    op: 'replace';
    path: string;
    value: unknown;
}>;
//# sourceMappingURL=playground-drive-bridge.d.ts.map