/**
 * Pure runtime-agnostic Content-Addressed 61-bit Mersenne HashRope Store.
 * Zero Node/DOM globals — runs identically on Browser, Cloudflare Workers, and Node.js.
 */
export declare const MOD61: bigint;
export declare const BASE61 = 1315423911n;
export declare function addMod61(a: bigint | number, b: bigint | number): bigint;
export declare function mulMod61(a: bigint | number, b: bigint | number): bigint;
export declare function powBase61(exp?: number): bigint;
export declare function formatHash61Hex(h: bigint | number | string): string;
export declare function canonicalStringify(value: any): string;
export declare function hashString61(str?: string): bigint;
export declare function formatBytesCompact(bytes?: number): string;
export interface HashRopeNode {
    kind: 'leaf' | 'branch';
    hash: string;
    hashBig: bigint;
    prefixHash: string;
    subtreeHash: string;
    leftHash: string;
    rightHash: string;
    byteLength: number;
    tokenEst: number;
    leafCount: number;
    height: number;
    item?: any;
}
export interface RopeStore {
    get(h: string): HashRopeNode | undefined;
    set(h: string, node: HashRopeNode): Map<string, HashRopeNode>;
    has(h: string): boolean;
    delete(h: string): boolean;
    clear(): void;
    readonly size: number;
    entries(): IterableIterator<[string, HashRopeNode]>;
    keys(): IterableIterator<string>;
    values(): IterableIterator<HashRopeNode>;
}
export declare function createRopeStore(initialNodes?: any): RopeStore;
export declare function fromArrayToRope(store: RopeStore, items?: Iterable<any>): string;
export declare function concatRopes(store: RopeStore, leftHash?: string, rightHash?: string): string;
export declare function appendRopeItem(store: RopeStore, rootHash: string | undefined, item: any): string;
export declare function ropeToArray(store: RopeStore, rootHash?: string): any[];
type SplitPair = [string, string] & {
    leftHash: string;
    rightHash: string;
};
export declare function splitRope(store: RopeStore, rootHash?: string, index?: number): SplitPair;
export declare function sliceRope(store: RopeStore, rootHash?: string, start?: number, end?: number): string;
export declare function commonPrefixLength(storeA: RopeStore, rootHashA?: string, storeB?: RopeStore, rootHashB?: string): number;
export declare function collectReachableHashes(store: RopeStore, rootHash?: string): Set<string>;
export declare function exportRopeDelta(store: RopeStore, rootHash?: string, knownHashesOrOpts?: any): {
    rootHash: string;
    nodes: any[];
};
export declare function hydrateRopeFromSnapshot(arg1?: any, arg2?: any): any;
export declare function computeRopeStats(store: RopeStore, rootHash?: string, { parentRootHash, parentStore, mode, }?: {
    parentRootHash?: string;
    parentStore?: RopeStore | null;
    mode?: string;
}): {
    prefixHash: string;
    subtreeHash: string;
    parentPrefixHash: string;
    totalTurns: number;
    byteLength: number;
    tokenEst: number;
    height: number;
    uniqueNodes: number;
    uniqueLeaves: number;
    totalLogicalNodes: number;
    sharedNodes: number;
    sharedPrefixTurns: number;
    dedupedBytes: number;
    mode: string;
};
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
        deduplicated: boolean;
        contentBytes: number;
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
export {};
//# sourceMappingURL=hashrope.d.ts.map