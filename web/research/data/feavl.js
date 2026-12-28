/**
 * FeAVL (Versioned Content-Addressed Document Revision Store) backed by HashRope.
 * Pure runtime-agnostic implementations for both in-memory sandbox histories
 * (`createFeavlDocHistoryStore`) and SQLite/DO persisted histories
 * (`createSqlFeavlDocRevisionStore`).
 */
import { createRopeStore, fromArrayToRope, ropeToArray, } from './hashrope.js';
function splitLines(text = '') {
    const s = String(text ?? '');
    if (!s)
        return [];
    const lines = s.split(/\r?\n/);
    if (lines.length > 0 && lines[lines.length - 1] === '') {
        lines.pop();
    }
    return lines;
}
function computeLineDiff(oldText = '', newText = '', fromLabel = '1', toLabel = '2') {
    const a = splitLines(oldText);
    const b = splitLines(newText);
    const n = a.length;
    const m = b.length;
    // Guard huge files from quadratic DP blowup
    if (n * m > 400_000) {
        let additions = 0;
        let deletions = 0;
        const diffLines = [`--- v${fromLabel}`, `+++ v${toLabel}`];
        const maxLen = Math.max(n, m);
        for (let i = 0; i < maxLen; i += 1) {
            if (i < n && i < m && a[i] === b[i]) {
                diffLines.push(` ${a[i]}`);
            }
            else {
                if (i < n) {
                    deletions += 1;
                    diffLines.push(`-${a[i]}`);
                }
                if (i < m) {
                    additions += 1;
                    diffLines.push(`+${b[i]}`);
                }
            }
        }
        return { additions, deletions, rawDiff: diffLines.join('\n') };
    }
    const dp = Array.from({ length: n + 1 }, () => new Int32Array(m + 1));
    for (let i = n - 1; i >= 0; i -= 1) {
        for (let j = m - 1; j >= 0; j -= 1) {
            if (a[i] === b[j])
                dp[i][j] = dp[i + 1][j + 1] + 1;
            else
                dp[i][j] = dp[i + 1][j] >= dp[i][j + 1] ? dp[i + 1][j] : dp[i][j + 1];
        }
    }
    const diffLines = [`--- v${fromLabel}`, `+++ v${toLabel}`];
    let i = 0;
    let j = 0;
    let additions = 0;
    let deletions = 0;
    while (i < n && j < m) {
        if (a[i] === b[j]) {
            diffLines.push(` ${a[i]}`);
            i += 1;
            j += 1;
        }
        else if (dp[i + 1][j] >= dp[i][j + 1]) {
            diffLines.push(`-${a[i]}`);
            deletions += 1;
            i += 1;
        }
        else {
            diffLines.push(`+${b[j]}`);
            additions += 1;
            j += 1;
        }
    }
    while (i < n) {
        diffLines.push(`-${a[i]}`);
        deletions += 1;
        i += 1;
    }
    while (j < m) {
        diffLines.push(`+${b[j]}`);
        additions += 1;
        j += 1;
    }
    return {
        additions,
        deletions,
        rawDiff: diffLines.join('\n'),
    };
}
function resolveVersionIndex(versions, ref) {
    if (!versions.length)
        return -1;
    const s = String(ref ?? '').trim().toLowerCase();
    if (!s || s === 'latest' || s === 'head')
        return versions.length - 1;
    if (s === 'base' || s === 'first' || s === 'root')
        return 0;
    if (s === 'prev' || s === 'previous')
        return Math.max(0, versions.length - 2);
    if (/^v?\d+$/.test(s)) {
        const num = Number.parseInt(s.replace(/^v/, ''), 10);
        const byVer = versions.findIndex(v => Number(v.version) === num);
        if (byVer >= 0)
            return byVer;
        if (num >= 0 && num < versions.length)
            return num;
    }
    return versions.findIndex(v => v.rootId === ref || v.hash61 === ref);
}
const textEncoder = typeof TextEncoder !== 'undefined' ? new TextEncoder() : null;
const utf8ByteLength = (text) => (textEncoder ? textEncoder.encode(String(text ?? '')).byteLength : String(text ?? '').length);
export function createFeavlDocHistoryStore({ maxVersionsPerDoc = 40 } = {}) {
    const maxKeep = Math.max(2, Math.min(200, Number(maxVersionsPerDoc) || 40));
    const ropeStore = createRopeStore();
    const docs = new Map();
    const hasDoc = (keyPath) => {
        const key = String(keyPath || '').trim();
        const rec = docs.get(key);
        return Boolean(rec && rec.versions.length > 0);
    };
    const commitVersion = (keyPath, content = '', { source = 'write', reason = '', updatedAt = new Date().toISOString(), } = {}) => {
        const key = String(keyPath || '').trim();
        if (!key)
            throw new Error('keyPath is required');
        const text = String(content ?? '');
        const lines = splitLines(text);
        const rootHash = fromArrayToRope(ropeStore, lines);
        const rootId = rootHash || '0000000000000000';
        const hash61 = rootId;
        let doc = docs.get(key);
        if (!doc) {
            doc = { nextVer: 1, versions: [] };
            docs.set(key, doc);
        }
        const latest = doc.versions[doc.versions.length - 1];
        if (latest && latest.hash61 === hash61 && latest.content === text) {
            return {
                ok: true,
                docKey: key,
                keyPath: key,
                version: latest.version,
                rootId: latest.rootId,
                hash61: latest.hash61,
                deduplicated: true,
                updatedAt: latest.updatedAt,
            };
        }
        const version = doc.nextVer;
        doc.nextVer += 1;
        const contentBytes = utf8ByteLength(text);
        const entry = {
            version,
            rootId,
            hash61,
            content: text,
            lineCount: lines.length,
            byteLength: contentBytes,
            contentBytes,
            source: String(source || 'write').slice(0, 64),
            reason: String(reason || '').slice(0, 200),
            updatedAt: String(updatedAt || new Date().toISOString()),
        };
        doc.versions.push(entry);
        if (doc.versions.length > maxKeep) {
            doc.versions.splice(0, doc.versions.length - maxKeep);
        }
        return {
            ok: true,
            docKey: key,
            keyPath: key,
            version: entry.version,
            rootId: entry.rootId,
            hash61: entry.hash61,
            contentBytes: entry.contentBytes,
            deduplicated: false,
            updatedAt: entry.updatedAt,
        };
    };
    const listVersions = (keyPath = '') => {
        const doc = docs.get(String(keyPath || '').trim());
        if (!doc)
            return [];
        return doc.versions.map(v => ({
            version: v.version,
            rootId: v.rootId,
            hash61: v.hash61,
            lineCount: v.lineCount,
            byteLength: v.byteLength,
            contentBytes: v.contentBytes,
            source: v.source,
            reason: v.reason,
            updatedAt: v.updatedAt,
        }));
    };
    const listDocKeys = () => Array.from(docs.keys());
    const getVersionContent = (keyPath = '', ver = 'latest') => {
        const doc = docs.get(String(keyPath || '').trim());
        if (!doc || !doc.versions.length)
            return null;
        const idx = resolveVersionIndex(doc.versions, ver);
        if (idx < 0)
            return null;
        return doc.versions[idx].content;
    };
    const diffVersions = (keyPath = '', fromVer = 'base', toVer = 'latest') => {
        const key = String(keyPath || '').trim();
        const doc = docs.get(key);
        if (!doc || !doc.versions.length) {
            return { ok: false, error: `No version history found for "${key}"` };
        }
        const fromIdx = resolveVersionIndex(doc.versions, fromVer);
        const toIdx = resolveVersionIndex(doc.versions, toVer);
        if (fromIdx < 0 || toIdx < 0) {
            return { ok: false, error: `Requested version not found for "${key}"` };
        }
        const a = doc.versions[fromIdx];
        const b = doc.versions[toIdx];
        const diff = computeLineDiff(a.content, b.content, a.version, b.version);
        return {
            ok: true,
            keyPath: key,
            fromVersion: a.version,
            toVersion: b.version,
            fromHash61: a.hash61,
            toHash61: b.hash61,
            ...diff,
        };
    };
    const getStats = (keyPath = '') => {
        const key = String(keyPath || '').trim();
        if (key) {
            const doc = docs.get(key);
            return {
                docCount: doc ? 1 : 0,
                totalVersions: doc ? doc.versions.length : 0,
                latestVersion: doc?.versions[doc.versions.length - 1]?.version || 0,
                ropeNodes: ropeStore.size,
            };
        }
        let totalVersions = 0;
        for (const d of docs.values())
            totalVersions += d.versions.length;
        return {
            docCount: docs.size,
            totalVersions,
            ropeNodes: ropeStore.size,
        };
    };
    return {
        hasDoc,
        commitVersion,
        listVersions,
        listDocKeys,
        getVersionContent,
        diffVersions,
        getStats,
        getRopeArray: (rootId) => ropeToArray(ropeStore, rootId),
    };
}
function parseGrammarPayload(raw) {
    if (!raw || typeof raw !== 'string')
        return {};
    try {
        const parsed = JSON.parse(raw);
        return parsed && typeof parsed === 'object' ? parsed : {};
    }
    catch {
        return {};
    }
}
export function createSqlFeavlDocRevisionStore({ sql, maxVersionsPerDoc = 40 }) {
    if (!sql || typeof sql.all !== 'function' || typeof sql.get !== 'function' || typeof sql.run !== 'function') {
        throw new Error('createSqlFeavlDocRevisionStore requires a valid sql adapter');
    }
    let schemaReady = false;
    const ropeStore = createRopeStore();
    const maxKeep = Math.max(2, Math.min(200, Number(maxVersionsPerDoc) || 40));
    const ensureSchema = () => {
        if (schemaReady)
            return;
        const ddl = `
      CREATE TABLE IF NOT EXISTS workspace_doc_revisions (
        doc_key TEXT NOT NULL,
        version INTEGER NOT NULL,
        root_id TEXT NOT NULL DEFAULT '',
        hash61 TEXT NOT NULL DEFAULT '',
        content_bytes INTEGER NOT NULL DEFAULT 0,
        source TEXT NOT NULL DEFAULT 'doc_write',
        reason TEXT NOT NULL DEFAULT '',
        grammar_json TEXT NOT NULL DEFAULT '{}',
        updated_at TEXT NOT NULL DEFAULT '',
        PRIMARY KEY (doc_key, version)
      );
      CREATE INDEX IF NOT EXISTS idx_ws_doc_rev_key ON workspace_doc_revisions(doc_key, version DESC);
    `;
        if (typeof sql.exec === 'function') {
            sql.exec(ddl);
        }
        else {
            sql.run(ddl);
        }
        schemaReady = true;
    };
    const resetMemoryCache = () => {
        schemaReady = false;
    };
    const commitDoc = ({ keyPath = '', docKey = '', content = '', source = 'api_doc_commit', reason = '', updatedAt = new Date().toISOString(), updateWorkspaceDocs = false, } = {}) => {
        ensureSchema();
        const key = String(keyPath || docKey || '').trim().replace(/^\/+/, '');
        if (!key)
            throw new Error('keyPath is required');
        const text = String(content ?? '');
        const lines = splitLines(text);
        const rootHash = fromArrayToRope(ropeStore, lines);
        const hash61 = rootHash || '0000000000000000';
        const contentBytes = utf8ByteLength(text);
        const latest = sql.get('SELECT version, root_id, hash61, content_bytes, grammar_json, updated_at FROM workspace_doc_revisions WHERE doc_key = ? ORDER BY version DESC LIMIT 1', key);
        const latestGrammar = parseGrammarPayload(latest?.grammar_json);
        const latestContent = typeof latestGrammar.content === 'string' ? latestGrammar.content : null;
        if (latest && latest.hash61 === hash61 && (latestContent === text || (latestContent === null && Number(latest.content_bytes || 0) === contentBytes))) {
            if (updateWorkspaceDocs) {
                try {
                    sql.run('INSERT INTO workspace_docs (key_path, content, updated_at) VALUES (?, ?, ?) ON CONFLICT(key_path) DO UPDATE SET content=excluded.content, updated_at=excluded.updated_at', key, text, String(updatedAt));
                }
                catch (err) {
                    console.warn('[feavl] workspace_docs mirror sync failed:', err instanceof Error ? err.message : String(err));
                }
            }
            return {
                ok: true,
                docKey: key,
                keyPath: key,
                version: Number(latest.version),
                rootId: String(latest.root_id || hash61),
                hash61: String(latest.hash61),
                contentBytes,
                deduplicated: true,
                updatedAt: String(latest.updated_at || updatedAt),
            };
        }
        const nextVer = (Number(latest?.version || 0)) + 1;
        const nowIso = String(updatedAt || new Date().toISOString());
        const grammarJson = JSON.stringify({
            lineCount: lines.length,
            rootId: hash61,
            content: text,
        });
        sql.run(`INSERT INTO workspace_doc_revisions (
        doc_key, version, root_id, hash61, content_bytes, source, reason, grammar_json, updated_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`, key, nextVer, hash61, hash61, contentBytes, String(source || 'write').slice(0, 64), String(reason || '').slice(0, 200), grammarJson, nowIso);
        if (nextVer > maxKeep) {
            sql.run('DELETE FROM workspace_doc_revisions WHERE doc_key = ? AND version <= ?', key, nextVer - maxKeep);
        }
        if (updateWorkspaceDocs) {
            try {
                sql.run('INSERT INTO workspace_docs (key_path, content, updated_at) VALUES (?, ?, ?) ON CONFLICT(key_path) DO UPDATE SET content=excluded.content, updated_at=excluded.updated_at', key, text, nowIso);
            }
            catch (err) {
                console.warn('[feavl] workspace_docs mirror sync failed:', err instanceof Error ? err.message : String(err));
            }
        }
        return {
            ok: true,
            docKey: key,
            keyPath: key,
            version: nextVer,
            rootId: hash61,
            hash61,
            contentBytes,
            deduplicated: false,
            updatedAt: nowIso,
        };
    };
    const listVersions = (keyPath = '') => {
        ensureSchema();
        const key = String(keyPath || '').trim().replace(/^\/+/, '');
        if (!key)
            return [];
        return sql
            .all('SELECT version, root_id, hash61, content_bytes, source, reason, grammar_json, updated_at FROM workspace_doc_revisions WHERE doc_key = ? ORDER BY version ASC', key)
            .map((r) => {
            const g = parseGrammarPayload(r.grammar_json);
            return {
                version: Number(r.version),
                rootId: String(r.root_id || r.hash61),
                hash61: String(r.hash61),
                source: String(r.source || ''),
                reason: String(r.reason || ''),
                lineCount: Number(g.lineCount || 0),
                byteLength: Number(r.content_bytes || 0),
                contentBytes: Number(r.content_bytes || 0),
                updatedAt: String(r.updated_at || ''),
            };
        });
    };
    const getStats = () => {
        ensureSchema();
        const docRow = sql.get('SELECT COUNT(DISTINCT doc_key) AS docs, COUNT(*) AS vers FROM workspace_doc_revisions');
        return {
            docCount: Number(docRow?.docs || 0),
            totalVersions: Number(docRow?.vers || 0),
        };
    };
    const listHistory = (keyPath = '') => {
        ensureSchema();
        const key = String(keyPath || '').trim().replace(/^\/+/, '');
        if (key) {
            return {
                ok: true,
                keyPath: key,
                versions: listVersions(key),
                stats: getStats(),
            };
        }
        const docKeys = sql
            .all('SELECT doc_key, MAX(version) AS latest_version, MAX(updated_at) AS updated_at FROM workspace_doc_revisions GROUP BY doc_key ORDER BY updated_at DESC LIMIT 100')
            .map((r) => ({
            keyPath: r.doc_key,
            docKey: r.doc_key,
            latestVersion: Number(r.latest_version || 0),
            updatedAt: String(r.updated_at || ''),
        }));
        return {
            ok: true,
            docs: docKeys,
            stats: getStats(),
        };
    };
    const diffVersions = (keyPath = '', fromVer = 'base', toVer = 'latest') => {
        ensureSchema();
        const key = String(keyPath || '').trim().replace(/^\/+/, '');
        const rows = sql.all('SELECT version, root_id, hash61, grammar_json FROM workspace_doc_revisions WHERE doc_key = ? ORDER BY version ASC', key);
        if (!rows.length) {
            return { ok: false, error: `No FeAVL revision history found for "${key}"` };
        }
        const mapped = rows.map((r) => {
            const g = parseGrammarPayload(r.grammar_json);
            return {
                version: Number(r.version),
                hash61: String(r.hash61),
                rootId: String(r.root_id || r.hash61),
                content: String(g.content || ''),
            };
        });
        const fromIdx = resolveVersionIndex(mapped, fromVer);
        const toIdx = resolveVersionIndex(mapped, toVer);
        if (fromIdx < 0 || toIdx < 0) {
            return { ok: false, error: `Requested FeAVL versions not found for "${key}"` };
        }
        const a = mapped[fromIdx];
        const b = mapped[toIdx];
        const diff = computeLineDiff(a.content, b.content, a.version, b.version);
        return {
            ok: true,
            keyPath: key,
            fromVersion: a.version,
            toVersion: b.version,
            fromHash61: a.hash61,
            toHash61: b.hash61,
            ...diff,
        };
    };
    return {
        ensureSchema,
        resetMemoryCache,
        commitDoc,
        listVersions,
        listHistory,
        diffVersions,
        getStats,
    };
}
//# sourceMappingURL=feavl.js.map