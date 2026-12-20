/**
 * study-chats.ts
 *
 * Pure-ESM Study Chat Organization, SQLite FTS5 Indexing, & MUVERA/BM25F Hybrid Retrieval Core.
 * Zero Node-only, DOM-only, or Cloudflare-only APIs.
 */
export declare const STUDY_CHAT_VEC_DIM = 256;
export declare const STUDY_CHAT_MAX_CHUNKS_PER_THREAD = 48;
export declare const STUDY_CHAT_CHUNK_MAX_CHARS = 1800;
export declare const STUDY_CHAT_SQL_SCHEMA = "\n  CREATE TABLE IF NOT EXISTS study_chats (\n    thread_id TEXT PRIMARY KEY,\n    title TEXT NOT NULL DEFAULT '',\n    role TEXT NOT NULL DEFAULT 'worker',\n    status TEXT NOT NULL DEFAULT 'idle',\n    subject TEXT NOT NULL DEFAULT '',\n    folder TEXT NOT NULL DEFAULT 'General',\n    tags_json TEXT NOT NULL DEFAULT '[]',\n    pinned INTEGER NOT NULL DEFAULT 0,\n    archived INTEGER NOT NULL DEFAULT 0,\n    notes TEXT NOT NULL DEFAULT '',\n    turn_count INTEGER NOT NULL DEFAULT 0,\n    content_hash TEXT NOT NULL DEFAULT '',\n    updated_at TEXT NOT NULL,\n    data_json TEXT NOT NULL\n  );\n  CREATE INDEX IF NOT EXISTS idx_study_chats_org ON study_chats (archived, pinned, subject, folder, updated_at);\n  CREATE TABLE IF NOT EXISTS study_chat_chunks (\n    chunk_id TEXT PRIMARY KEY,\n    thread_id TEXT NOT NULL,\n    chunk_idx INTEGER NOT NULL DEFAULT 0,\n    title TEXT NOT NULL DEFAULT '',\n    subject TEXT NOT NULL DEFAULT '',\n    folder TEXT NOT NULL DEFAULT 'General',\n    tags_text TEXT NOT NULL DEFAULT '',\n    questions_json TEXT NOT NULL DEFAULT '[]',\n    hooks_json TEXT NOT NULL DEFAULT '[]',\n    summary TEXT NOT NULL DEFAULT '',\n    body_text TEXT NOT NULL DEFAULT '',\n    vec_f32 BLOB,\n    vec_b1 TEXT NOT NULL DEFAULT '',\n    updated_at TEXT NOT NULL\n  );\n  CREATE INDEX IF NOT EXISTS idx_study_chat_chunks_thread ON study_chat_chunks (thread_id, chunk_idx);\n  CREATE TABLE IF NOT EXISTS study_chat_delta_log (\n    seq INTEGER PRIMARY KEY AUTOINCREMENT,\n    epoch INTEGER NOT NULL,\n    thread_id TEXT NOT NULL,\n    chunk_id TEXT NOT NULL DEFAULT '',\n    op TEXT NOT NULL,\n    updated_at TEXT NOT NULL\n  );\n  CREATE INDEX IF NOT EXISTS idx_study_chat_delta_epoch ON study_chat_delta_log (epoch, seq);\n";
export declare const STUDY_CHAT_FTS5_SCHEMA = "\n  CREATE VIRTUAL TABLE IF NOT EXISTS study_chat_fts USING fts5(\n    chunk_id UNINDEXED,\n    thread_id UNINDEXED,\n    subject,\n    folder,\n    tags,\n    title,\n    questions,\n    body_text\n  );\n";
export declare function normalizeChatTags(rawTags: any): string[];
export declare function inferStudyChatOrganization(thread?: any): {
    subject: string;
    folder: string;
    tags: string[];
};
export declare function normalizeChatOrganization(rawOrg?: any, thread?: any): {
    subject: string;
    folder: string;
    tags: string[];
    archived: boolean;
    pinned: boolean;
    notes: string;
};
export declare function extractOrderedThreadNodes(thread?: any): any[];
export declare function computeStudyChatHash(thread?: any, org?: any): string;
export declare function chunkStudyThreadForSearch(thread?: any, opts?: any): any[];
export declare function buildFts5MatchQuery(rawQuery?: string): string;
export declare function encodeFloat32VecBlob(vec: any): Uint8Array | null;
export declare function decodeFloat32VecBlob(blob: any): Float32Array | null;
export declare function computeStudyChatBinarySign(vec256: any, fdeTables?: any): string;
export declare function buildStudyChatSnippet(bodyText?: string, query?: string, maxLen?: number): string;
export declare function searchStudyChatsHybrid({ query, chunks, chunkVecsMap, queryVecs, subject, folder, archivedFilter, pinnedOnly, topK, filterCandidates, filterEnabled, signal, }?: any): Promise<{
    query: string;
    totalScanned: number;
    hasVecs: boolean;
    retrievalLabel: string;
    filterInfo: any;
    hits: any[];
    chunkHits: {
        chunkId: any;
        threadId: any;
        title: any;
        subject: any;
        folder: any;
        tags: any;
        score: number;
        bm25: number;
        chamfer: number;
        llmVerified: boolean;
        matchedQuestions: any;
        snippet: string;
        bodyText: any;
        updatedAt: any;
    }[];
}>;
export declare function createStudyChatSqlStore({ sql, supportsFts5 }?: {
    sql?: any;
    supportsFts5?: boolean;
}): {
    ensureSchema: () => void;
    upsertThreads: (threads?: any[], { nowIso }?: {
        nowIso?: string;
    }) => {
        upserted: number;
        reindexedChunks: number;
        ftsAvailable: boolean;
    };
    organizeChat: (threadId: string, patch?: any, { nowIso }?: {
        nowIso?: string;
    }) => {
        threadId: string;
        title: any;
        org: {
            subject: string;
            folder: string;
            tags: string[];
            archived: boolean;
            pinned: boolean;
            notes: string;
        };
        updatedAt: string;
        thread: any;
    } | null;
    listChats: ({ subject, folder, archivedFilter, pinnedOnly, limit, offset, }?: any) => {
        chats: any[];
        totalMatched: number;
        counts: {
            total: any;
            active: number;
            pinned: number;
            archived: number;
        };
        facets: {
            subjects: string[];
            folders: string[];
            tags: string[];
        };
        ftsAvailable: boolean;
    };
    getChatById: (threadId: string) => {
        threadId: any;
        title: any;
        role: any;
        status: any;
        org: {
            subject: any;
            folder: any;
            tags: string[];
            pinned: boolean;
            archived: boolean;
            notes: any;
        };
        turnCount: number;
        updatedAt: any;
        thread: any;
    } | null;
    deleteChat: (threadId: string) => boolean;
    getCandidateChunksForSearch: ({ query, subject, folder, archivedFilter, pinnedOnly, ftsLimit, fallbackLimit, snapshot, snapshotVersion, }?: any) => {
        chunks: any[];
        chunkVecsMap: Map<string, any>;
        ftsAvailable: boolean;
        mvccEpoch: any;
    };
    getUnembeddedChunks: (limit?: number) => any;
    saveChunkVector: (chunkId: string, vec256: any, fdeTables?: any) => boolean;
    beginSearchSnapshot: (requestedVersion?: number | null) => {
        version: number;
        epoch: number;
        root: number;
        get: (key: string) => any;
        has: (key: string) => boolean;
        entries: () => MapIterator<[string, any]>;
        values: () => MapIterator<any>;
        keys: () => MapIterator<string>;
        readonly size: number;
        release: () => void;
    };
    getDeltaLogSince: (sinceEpoch?: number, limit?: number) => any;
    getMvccStats: () => {
        epoch: number;
        baseSize: number;
        bufferedDeltas: number;
        activeReaders: number;
        deltaCap: number;
        deltaLogCount: number;
    };
    consolidateMvcc: ({ pruneOldEpochs, keepDeltaLogRows }?: {
        pruneOldEpochs?: boolean;
        keepDeltaLogRows?: number;
    }) => {
        consolidated: number;
        epoch: number;
        baseSize: number;
        bufferedDeltas: number;
        deltaLogCount: number;
    };
    getStats: () => {
        totalChats: number;
        totalChunks: number;
        embeddedChunks: number;
        ftsAvailable: boolean;
        mvccEpoch: number;
        mvccBufferedDeltas: number;
    };
};
//# sourceMappingURL=study-chats.d.ts.map