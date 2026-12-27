/**
 * Pure POSIX ustar tar packer/unpacker with strict tar-slip, symlink, and zip-bomb guards.
 * Zero Node-only dependencies: shared by Express (`server-sandbox.mjs`) and Cloudflare Worker
 * (`workers/worker-workspace/worker.mjs`) for binary-safe workspace snapshots.
 */
export declare const MAX_TAR_ARCHIVE_FILES = 2000;
export declare const MAX_TAR_SINGLE_FILE_BYTES: number;
export declare const MAX_TAR_TOTAL_UNCOMPRESSED_BYTES: number;
export declare const MAX_TAR_COMPRESSED_BYTES: number;
export interface TarInputEntry {
    path: string;
    data: Uint8Array | string;
    mode?: number;
    mtimeMs?: number;
}
export interface ParsedTarEntry {
    path: string;
    data: Uint8Array;
    bytes: number;
    mode: number;
    mtimeMs: number;
}
export interface TarLimits {
    maxFiles?: number;
    maxSingleFileBytes?: number;
    maxTotalBytes?: number;
    zeroCopy?: boolean;
    onSkip?: (info: {
        path: string;
        reason: string;
    }) => void;
}
export declare function normalizeArchiveEntryPath(rawPath?: string): string;
export declare function buildUstarTar(entries?: TarInputEntry[], { maxFiles, maxSingleFileBytes, maxTotalBytes, onSkip, }?: TarLimits): Uint8Array;
export declare function parseUstarTar(tarBytes: Uint8Array | ArrayBuffer, { maxFiles, maxSingleFileBytes, maxTotalBytes, zeroCopy, }?: TarLimits): ParsedTarEntry[];
export declare function isLikelyUtf8TextBytes(bytes: Uint8Array | ArrayBuffer): boolean;
//# sourceMappingURL=sandbox-archive.d.ts.map