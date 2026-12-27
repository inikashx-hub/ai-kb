/**
 * Authenticated Versioned Merkle State Index.
 * Pure runtime-agnostic deterministic binary Merkle state sync & tamper-evidence
 * using shared synchronous SHA-256 primitives from security/primitives.
 * Note: retains `createSqlCavSkipListStore` and `cav_merkle_entries` for backward
 * compatibility with existing Worker/DO contracts.
 */
import { canonicalCavJson, sha256HexSync } from '../security/primitives.js';
export { canonicalCavJson, sha256HexSync };
export interface CavSqlRow {
    [key: string]: unknown;
}
export interface CavSqlAdapter {
    exec?: (sql: string) => unknown;
    all: (sql: string, ...params: unknown[]) => CavSqlRow[];
    get: (sql: string, ...params: unknown[]) => CavSqlRow | undefined | null;
    run: (sql: string, ...params: unknown[]) => unknown;
}
export interface CavEntry {
    namespace: string;
    key: string;
    version: number;
    entryHash: string;
    payload: unknown;
    updatedAtMs: number;
    deleted: boolean;
}
export interface CavMerkleSibling {
    position: 'left' | 'right';
    hash: string;
}
export interface CavMerkleSummary {
    rootHash?: string;
    namespaceRoots?: Record<string, string>;
}
export interface CavMerkleProof {
    namespace?: string;
    key?: string;
    entryHash?: string;
    payload?: unknown;
    siblings?: CavMerkleSibling[];
    namespaceRoot?: string;
    namespaceRoots?: Record<string, string>;
    rootHash?: string;
}
export interface CavDeltaEntry {
    namespace: string;
    key: string;
    version?: number;
    entryHash?: string;
    payload?: unknown;
    updatedAtMs?: number;
    deleted?: boolean;
    proof?: CavMerkleProof;
}
export interface CavThreadInput {
    id?: unknown;
    role?: unknown;
    status?: unknown;
    pinned?: unknown;
    title?: unknown;
    nodes?: unknown[];
    nodeCount?: unknown;
    updatedAt?: unknown;
}
export interface CavEpisodeInput {
    episode_id?: unknown;
    episodeId?: unknown;
    id?: unknown;
    taint_status?: unknown;
    taintStatus?: unknown;
    tainted_reason?: unknown;
    taintedReason?: unknown;
    source_kind?: unknown;
    sourceKind?: unknown;
    occurred_at_ms?: unknown;
    occurredAtMs?: unknown;
}
export interface CavWorkspaceTaintInput {
    workspaceTainted?: unknown;
    files?: Record<string, unknown>;
    taintReasons?: unknown[];
}
export interface CavRuleInput {
    id?: unknown;
}
export interface CavAuditInput {
    id?: unknown;
    ruleId?: unknown;
    tsMs?: unknown;
    createdAt?: unknown;
}
export interface CavSyncInputs {
    threads?: CavThreadInput[] | null;
    kgEpisodes?: CavEpisodeInput[] | null;
    standingRules?: CavRuleInput[] | null;
    standingAudit?: CavAuditInput[] | null;
    workspaceId?: string;
    workspaceTaint?: CavWorkspaceTaintInput | null;
    nowMs?: number;
}
export interface CavIntegrityMismatch {
    namespace: string;
    key: string;
    reason: 'missing_in_cav' | 'hash_mismatch';
    expectedHash: string;
    actualHash: string;
}
export declare function diffCavMerkleSummaries(localSummary?: CavMerkleSummary, remoteSummary?: CavMerkleSummary): {
    inSync: boolean;
    localRoot: string;
    remoteRoot: string;
    differingNamespaces: string[];
};
export declare function verifyCavMembershipProof(proof?: CavMerkleProof, expectedRootHash?: string): {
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
    computedNamespaceRoot: string;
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
    namespace: string;
    key: string;
    rootHash: string;
};
export declare function createSqlCavSkipListStore({ sql }: {
    sql: CavSqlAdapter;
}): {
    ensureSchema: () => void;
    resetMemoryCache: () => void;
    recordStandingRulesAndAudit: ({ rules, auditLog, nowMs, }?: {
        rules?: CavRuleInput[] | null;
        auditLog?: CavAuditInput[] | null;
        nowMs?: number;
    }) => {
        changed: number;
    };
    recordTaintStatus: ({ workspaceId, taintState, episodes, nowMs, }?: {
        workspaceId?: string;
        taintState?: CavWorkspaceTaintInput | null;
        episodes?: CavEpisodeInput[] | null;
        nowMs?: number;
    }) => {
        changed: number;
    };
    syncFromLiveState: ({ threads, kgEpisodes, standingRules, standingAudit, workspaceId, workspaceTaint, nowMs, }?: CavSyncInputs) => {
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
        entryCount: number;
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
        version: number;
        entryHash: string;
        payload: unknown;
        siblings: CavMerkleSibling[];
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
        entries: CavDeltaEntry[];
    };
    applyRemoteDelta: (entries?: CavDeltaEntry[], { verifyProofs, expectedRemoteRoot }?: {
        verifyProofs?: boolean;
        expectedRemoteRoot?: string;
    }) => {
        rootHash: string;
        version: number;
        entryCount: number;
        namespaceRoots: Record<string, string>;
        updatedAtMs: number;
        ok: boolean;
        appliedCount: number;
        rejected: {
            namespace?: string;
            key: string;
            reason: string;
        }[];
    };
    diffAgainstRemote: (remoteSummary?: CavMerkleSummary) => {
        inSync: boolean;
        localRoot: string;
        remoteRoot: string;
        differingNamespaces: string[];
        localSummary: {
            ok: boolean;
            rootHash: string;
            version: number;
            entryCount: number;
            namespaceRoots: Record<string, string>;
            updatedAtMs: number;
        };
    };
    verifyIntegrityAgainstLive: (liveInputs?: CavSyncInputs) => {
        ok: boolean;
        valid: boolean;
        checkedCount: number;
        mismatches: CavIntegrityMismatch[];
        rootHash: string;
    };
};
//# sourceMappingURL=cav-skiplist.d.ts.map