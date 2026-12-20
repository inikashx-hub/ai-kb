/**
 * CAV-SkipList Authenticated Versioned State Index.
 * Pure runtime-agnostic deterministic Merkle + SkipList state sync & tamper-evidence
 * using shared synchronous SHA-256 primitives from security/primitives.
 */
import { canonicalCavJson, sha256HexSync } from '../security/primitives.js';
export { canonicalCavJson, sha256HexSync };
export declare function diffCavMerkleSummaries(localSummary?: any, remoteSummary?: any): {
    inSync: boolean;
    localRoot: string;
    remoteRoot: string;
    differingNamespaces: string[];
};
export declare function verifyCavMembershipProof(proof?: any, expectedRootHash?: string): {
    valid: boolean;
    reason: string;
    computedNamespaceRoot?: undefined;
    computedGlobal?: undefined;
    namespace?: undefined;
    key?: undefined;
    rootHash?: undefined;
} | {
    valid: boolean;
    reason: string;
    computedNamespaceRoot: any;
    computedGlobal?: undefined;
    namespace?: undefined;
    key?: undefined;
    rootHash?: undefined;
} | {
    computedNamespaceRoot?: undefined;
    valid: boolean;
    reason: string;
    computedGlobal: string;
    namespace?: undefined;
    key?: undefined;
    rootHash?: undefined;
} | {
    computedNamespaceRoot?: undefined;
    reason?: undefined;
    computedGlobal?: undefined;
    valid: boolean;
    namespace: any;
    key: any;
    rootHash: any;
};
export declare function createSqlCavSkipListStore({ sql }: {
    sql: any;
}): {
    ensureSchema: () => void;
    resetMemoryCache: () => void;
    recordStandingRulesAndAudit: ({ rules, auditLog, nowMs }?: {
        rules?: any[] | null;
        auditLog?: any[] | null;
        nowMs?: number;
    }) => {
        changed: number;
    };
    recordTaintStatus: ({ workspaceId, taintState, episodes, nowMs, }?: {
        workspaceId?: string;
        taintState?: any;
        episodes?: any[] | null;
        nowMs?: number;
    }) => {
        changed: number;
    };
    syncFromLiveState: ({ threads, kgEpisodes, standingRules, standingAudit, workspaceId, workspaceTaint, nowMs, }?: {
        threads?: any[] | null;
        kgEpisodes?: any[] | null;
        standingRules?: any[] | null;
        standingAudit?: any[] | null;
        workspaceId?: string;
        workspaceTaint?: any;
        nowMs?: number;
    }) => {
        ok: boolean;
        changed: number;
    };
    removeEntry: (namespace: string, key: string, { nowIso }?: {
        nowIso?: string | undefined;
    }) => boolean;
    getMerkleState: () => {
        ok: boolean;
        rootHash: string;
        version: number;
        entryCount: any;
        namespaceRoots: Record<string, string>;
        updatedAtMs: number;
    };
    getProof: (namespace: string, key: string) => {
        ok: boolean;
        error: string;
        rootHash: string;
        namespace?: undefined;
        key?: undefined;
        version?: undefined;
        entryHash?: undefined;
        payload?: undefined;
        siblings?: undefined;
        namespaceRoot?: undefined;
        namespaceRoots?: undefined;
    } | {
        error?: undefined;
        ok: boolean;
        namespace: string;
        key: string;
        version: any;
        entryHash: any;
        payload: any;
        siblings: {
            position: 'left' | 'right';
            hash: string;
        }[];
        namespaceRoot: string;
        namespaceRoots: Record<string, string>;
        rootHash: string;
    };
    getDeltaSince: (sinceVersion?: number, { namespaces, limit, includeProofs }?: {
        namespaces?: string[] | null;
        limit?: number;
        includeProofs?: boolean;
    }) => {
        ok: boolean;
        sinceVersion: number;
        latestVersion: number;
        rootHash: string;
        namespaceRoots: Record<string, string>;
        entries: any;
    };
    applyRemoteDelta: (entries?: any[], { verifyProofs, expectedRemoteRoot }?: {
        verifyProofs?: boolean;
        expectedRemoteRoot?: string;
    }) => {
        rootHash: string;
        version: number;
        entryCount: any;
        namespaceRoots: Record<string, string>;
        updatedAtMs: number;
        ok: boolean;
        appliedCount: number;
        rejected: any[];
    };
    diffAgainstRemote: (remoteSummary?: any) => {
        inSync: boolean;
        localRoot: string;
        remoteRoot: string;
        differingNamespaces: string[];
        localSummary: {
            ok: boolean;
            rootHash: string;
            version: number;
            entryCount: any;
            namespaceRoots: Record<string, string>;
            updatedAtMs: number;
        };
    };
    verifyIntegrityAgainstLive: (liveInputs?: any) => {
        ok: boolean;
        valid: boolean;
        checkedCount: any;
        mismatches: any[];
        rootHash: string;
    };
};
//# sourceMappingURL=cav-skiplist.d.ts.map