/**
 * FeAVL (Versioned Content-Addressed Document Revision Store) backed by HashRope.
 * Pure runtime-agnostic implementations for both in-memory sandbox histories
 * (`createFeavlDocHistoryStore`) and SQLite/DO persisted histories
 * (`createSqlFeavlDocRevisionStore`).
 */
export declare function createFeavlDocHistoryStore({ maxVersionsPerDoc }?: {
    maxVersionsPerDoc?: number;
}): {
    hasDoc: (keyPath: string) => boolean;
    commitVersion: (keyPath: string, content?: string, { source, reason, updatedAt, }?: {
        source?: string;
        reason?: string;
        updatedAt?: string;
    }) => {
        ok: boolean;
        docKey: string;
        keyPath: string;
        version: any;
        rootId: any;
        hash61: any;
        deduplicated: boolean;
        updatedAt: any;
        contentBytes?: undefined;
    } | {
        ok: boolean;
        docKey: string;
        keyPath: string;
        version: number;
        rootId: string;
        hash61: string;
        contentBytes: number;
        deduplicated: boolean;
        updatedAt: string;
    };
    listVersions: (keyPath?: string) => {
        version: any;
        rootId: any;
        hash61: any;
        lineCount: any;
        byteLength: any;
        contentBytes: any;
        source: any;
        reason: any;
        updatedAt: any;
    }[];
    listDocKeys: () => string[];
    getVersionContent: (keyPath?: string, ver?: string | number) => any;
    diffVersions: (keyPath?: string, fromVer?: string | number, toVer?: string | number) => {
        ok: boolean;
        error: string;
    } | {
        additions: number;
        deletions: number;
        rawDiff: string;
        error?: undefined;
        ok: boolean;
        keyPath: string;
        fromVersion: any;
        toVersion: any;
        fromHash61: any;
        toHash61: any;
    };
    getStats: (keyPath?: string) => {
        docCount: number;
        totalVersions: number;
        latestVersion: any;
        ropeNodes: number;
    } | {
        latestVersion?: undefined;
        docCount: number;
        totalVersions: number;
        ropeNodes: number;
    };
    getRopeArray: (rootId: string) => any[];
};
export declare function createSqlFeavlDocRevisionStore({ sql, maxVersionsPerDoc }: {
    sql: any;
    maxVersionsPerDoc?: number;
}): {
    ensureSchema: () => void;
    resetMemoryCache: () => void;
    commitDoc: ({ keyPath, docKey, content, source, reason, updatedAt, updateWorkspaceDocs, }?: {
        keyPath?: string;
        docKey?: string;
        content?: string;
        source?: string;
        reason?: string;
        updatedAt?: string;
        updateWorkspaceDocs?: boolean;
    }) => {
        ok: boolean;
        docKey: string;
        keyPath: string;
        version: number;
        rootId: string;
        hash61: string;
        contentBytes: number;
        deduplicated: boolean;
        updatedAt: string;
    };
    listVersions: (keyPath?: string) => any;
    listHistory: (keyPath?: string) => {
        ok: boolean;
        keyPath: string;
        versions: any;
        stats: {
            docCount: number;
            totalVersions: number;
        };
        docs?: undefined;
    } | {
        keyPath?: undefined;
        versions?: undefined;
        ok: boolean;
        docs: any;
        stats: {
            docCount: number;
            totalVersions: number;
        };
    };
    diffVersions: (keyPath?: string, fromVer?: string | number, toVer?: string | number) => {
        ok: boolean;
        error: string;
    } | {
        additions: number;
        deletions: number;
        rawDiff: string;
        error?: undefined;
        ok: boolean;
        keyPath: string;
        fromVersion: any;
        toVersion: any;
        fromHash61: any;
        toHash61: any;
    };
    getStats: () => {
        docCount: number;
        totalVersions: number;
    };
};
//# sourceMappingURL=feavl.d.ts.map