import { type CommitDistilledMemory, type SubtaskEpisode } from './episodic-commit-memory.js';
import { type AcePlaybookState } from './ace-playbook.js';
export interface StratumCoChangeEdge {
    a: string;
    b: string;
    weight: number;
    lastCommit?: string;
}
export interface StratumL1Note {
    id: string;
    category: string;
    title: string;
    content: string;
    command?: string;
    files: string[];
    pinnedCommit: string;
    source: string;
    verifiedBy: string;
    stale: boolean;
    staleReason?: string;
    staleAt?: string;
    hitCount: number;
    createdAt: string;
    updatedAt: string;
}
export interface StratumL2Entry {
    id: string;
    sessionId: string;
    branch: string;
    title: string;
    commitHash: string;
    rootCause?: string;
    changedFiles: string[];
    hypotheses: string[];
    rejectedPatches: string[];
    verificationSummary: string;
    passed: boolean;
    tainted: boolean;
    createdAt: string;
}
export interface StratumStore {
    version: number;
    repoKey: string;
    workspaceId: string;
    l0: {
        headCommit: string;
        lastIndexedCommit: string;
        indexedCommits: number;
        coChangeEdges: StratumCoChangeEdge[];
        symbolSummary: {
            files: number;
            symbols: number;
            edges: number;
            hubFiles: string[];
        };
        updatedAt: string;
    };
    l1Notes: StratumL1Note[];
    l2Ledger: StratumL2Entry[];
    subtaskEpisodes?: SubtaskEpisode[];
    commitMemories?: CommitDistilledMemory[];
    acePlaybook?: AcePlaybookState;
    rejectedPromotions: Array<{
        title: string;
        reason: string;
        source: string;
        at: string;
    }>;
    updatedAt: string;
}
export declare function createEmptyStratumStore(opts?: {
    repoKey?: string;
    workspaceId?: string;
}): StratumStore;
export declare function normalizeStratumStore(raw: unknown, opts?: {
    repoKey?: string;
    workspaceId?: string;
}): StratumStore;
export declare function computeGitCoChangeEdges(logRaw: string, existingEdges?: StratumCoChangeEdge[], opts?: {
    stopAtCommit?: string;
    maxEdges?: number;
}): {
    edges: StratumCoChangeEdge[];
    commitsParsed: number;
    newestCommitHash: string;
};
export declare function summarizeSymbolGraphForStratum(graph: unknown): {
    files: number;
    symbols: number;
    edges: number;
    hubFiles: string[];
};
export declare function markStaleL1Notes(notes?: StratumL1Note[], changedByCommit?: Record<string, string[]>, headCommit?: string, nowIso?: string): {
    notes: StratumL1Note[];
    newlyStaleIds: string[];
    staleCount: number;
};
export declare function evaluateStratumL1ProvenanceGate(input?: {
    title?: string;
    content?: string;
    command?: string;
    source?: string;
    verifiedBy?: string;
    tainted?: boolean;
    taintedReasons?: string[];
    racState?: unknown;
    sessionId?: string;
    workspaceId?: string;
}): {
    allowed: boolean;
    reason: string;
    riskFlags: string[];
    rule: string;
    racDigest: string;
};
export declare function upsertStratumL1Note(store: StratumStore, noteInput?: Partial<StratumL1Note>, gate?: {
    allowed: boolean;
    reason?: string;
}): {
    ok: boolean;
    action: string;
    rejection: {
        title: string;
        reason: string;
        source: string;
        at: string;
    };
    note: null;
} | {
    ok: boolean;
    action: string;
    rejection: {
        reason: string;
    };
    note: null;
} | {
    rejection?: undefined;
    ok: boolean;
    action: string;
    note: StratumL1Note;
};
export declare function reverifyStaleStratumL1Notes(store: StratumStore, changedFiles?: string[], headCommit?: string, gate?: {
    allowed: boolean;
}): {
    reverifiedIds: string[];
    skippedUntrusted: boolean;
};
export declare function recordStratumL1Hits(store: StratumStore, ids?: string[]): number;
export declare function appendStratumL2LedgerEntry(store: StratumStore, entry?: Partial<StratumL2Entry>): StratumL2Entry;
export declare function selectRelevantStratumContext(store: StratumStore, opts?: {
    query?: string;
    activeFiles?: string[];
    includeStale?: boolean;
    includeEpisodic?: boolean;
    includeCommitDistilled?: boolean;
    includePlaybook?: boolean;
    maxL0Hubs?: number;
    maxL0Edges?: number;
    maxL1Notes?: number;
    maxL2Entries?: number;
    maxEpisodes?: number;
    maxCommitMemories?: number;
    maxPlaybookBullets?: number;
    maxChars?: number;
}): {
    l0HubFiles: string[];
    l0CoChangeEdges: StratumCoChangeEdge[];
    l1Notes: StratumL1Note[];
    l2Entries: StratumL2Entry[];
    subtaskEpisodes: SubtaskEpisode[];
    commitMemories: CommitDistilledMemory[];
    acePlaybookBullets: import("./ace-playbook.js").PlaybookBullet[];
    staleL1Count: number;
    promptContext: string;
};
export declare function buildShipStratumPayload(input?: Record<string, unknown>): {
    l1Candidates: Partial<StratumL1Note>[];
    l2Entry: Partial<StratumL2Entry>;
};
//# sourceMappingURL=stratum-memory.d.ts.map