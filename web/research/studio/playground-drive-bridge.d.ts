export interface DriveBridgeConfig {
    enabled: boolean;
    folderName: string;
    autoSync: boolean;
    conflictStrategy: 'manual' | 'prefer_local' | 'prefer_remote';
}
export interface DriveQueueEntry {
    id: string;
    filename: string;
    markdown: string;
    contentHash: string;
    status: 'pending' | 'synced' | 'conflict' | 'failed';
    createdAt: string;
    updatedAt: string;
    error?: string;
}
export declare const DEFAULT_DRIVE_BRIDGE_CONFIG: DriveBridgeConfig;
export declare function normalizeDriveBridgeConfig(raw: unknown): DriveBridgeConfig;
export declare function computeNormalizedContentHash(text: string): string;
export declare function buildBridgeFilename(run?: {
    id?: string;
    title?: string;
    createdAt?: string;
}): string;
export declare function classifyDriveItem(item?: {
    name?: string;
    mimeType?: string;
}): 'markdown' | 'json' | 'folder' | 'other';
export declare function serializePlaygroundRunToMarkdown(run?: Record<string, unknown>): string;
export declare function parseDriveMarkdownToPlayground(markdown: string): Record<string, unknown>;
export declare function checkDuplicateDraft(queue: DriveQueueEntry[] | undefined, markdown: string): DriveQueueEntry | null;
export declare function enqueueDraftEntry(queue?: DriveQueueEntry[], entry?: Partial<DriveQueueEntry>): DriveQueueEntry[];
export declare function updateQueueEntry(queue: DriveQueueEntry[] | undefined, id: string, patch?: Partial<DriveQueueEntry>): DriveQueueEntry[];
export declare function removeQueueEntry(queue: DriveQueueEntry[] | undefined, id: string): DriveQueueEntry[];
export declare function detectDriveConflict(localHash: string, remoteHash: string, baseHash?: string): {
    conflict: boolean;
    kind: 'none' | 'local_ahead' | 'remote_ahead' | 'diverged';
};
export declare function diffMarkdownLines(a: string, b: string): Array<{
    type: 'same' | 'add' | 'del';
    line: string;
}>;
export declare function mergeDriveMarkdownThreeWay(base: string, local: string, remote: string): {
    merged: string;
    hasConflicts: boolean;
};
export declare function buildDriveBridgeSnapshotOps(parsed?: Record<string, unknown>): Array<{
    op: string;
    path: string;
    value: unknown;
}>;
//# sourceMappingURL=playground-drive-bridge.d.ts.map