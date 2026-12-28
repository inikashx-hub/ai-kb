// SQLite schema DDL, provenance verification, TigerGraph index hydration, and ReMem artifact indexing for the Knowledge Graph store.
import { compareTrustRoles, isPrivilegedTrustRole, normalizeArtifactProvenanceRecord, normalizeTrustRole, verifyArtifactProvenanceSync, } from "../security/security-core.js";
import { decodeBinarySignWords } from "./search/index.js";
import { TigerTemporalGraphIndex } from "./tiger-graph.js";
import { executeSqlBatchTx } from "./kdb-flintkv.js";
import { buildTemporalCausalLinksForEpisodes, buildTimeAwareEpisodeGist, extractAtomicFactsFromEpisode, } from "./remem-episodic.js";
import { KG_EPISODE_VEC_DIM, computeLocalEpisodeEmbedding256, createKgHash, quantizeEpisodeVec256, } from "./kg-extractors.js";
import { logSwallowed } from '../error-log.js';
export function createKgStoreInfra(sql) {
    let schemaReady = false;
    let migrationSucceeded = false;
    let lastMigrationError = null;
    let lastSnapshotSeqError = null;
    let tigerReady = false;
    const tigerIndex = new TigerTemporalGraphIndex();
    const verifyKgEpisodeRowProvenance = (row = {}) => {
        const rawJson = String(row?.provenance_json || '').trim();
        const rawHash = String(row?.provenance_hash || '').trim();
        const selfAuthored = Number(row?.self_authored ?? 1) !== 0;
        const endorsed = Boolean(row?.endorsed_by);
        const trustRole = normalizeTrustRole(String(row?.trust_role || 'self_authored'), 'self_authored');
        if (!rawHash && (!rawJson || rawJson === '{}')) {
            const authorRole = String(row?.author_role || '').trim().toLowerCase();
            if (authorRole === 'external_untrusted' && !endorsed) {
                return {
                    ok: false,
                    tampered: false,
                    privilegeEscalationDetected: false,
                    legacy: true,
                    reason: `Legacy external_untrusted episode "${row.episode_id}" requires explicit endorsement before trust.`,
                };
            }
            if (selfAuthored && !endorsed && isPrivilegedTrustRole(trustRole)) {
                return {
                    ok: false,
                    tampered: false,
                    privilegeEscalationDetected: true,
                    legacy: true,
                    reason: `Legacy self-authored episode "${row.episode_id}" illegally holds privileged role "${trustRole}".`,
                };
            }
            return { ok: true, tampered: false, privilegeEscalationDetected: false, legacy: true, reason: '' };
        }
        let parsed = null;
        try {
            parsed = rawJson ? JSON.parse(rawJson) : null;
        }
        catch {
            parsed = null;
        }
        const norm = normalizeArtifactProvenanceRecord(parsed);
        if (!norm) {
            return {
                ok: false,
                tampered: true,
                privilegeEscalationDetected: false,
                legacy: false,
                reason: `Corrupt or missing provenance JSON for episode "${row.episode_id}".`,
            };
        }
        const ver = verifyArtifactProvenanceSync(norm, {
            actualContent: String(row.summary || ''),
            claimedTrustRole: trustRole,
        });
        if (!ver.ok)
            return { ...ver, legacy: false };
        if (rawHash && norm.provenanceHash !== rawHash) {
            return {
                ok: false,
                tampered: true,
                privilegeEscalationDetected: false,
                legacy: false,
                reason: `Episode "${row.episode_id}" provenance_hash mismatch against signed record.`,
            };
        }
        const rowEvHash = String(row?.evidence_hash || '').trim();
        if (rowEvHash && norm.stepEvidenceHash !== rowEvHash) {
            return {
                ok: false,
                tampered: true,
                privilegeEscalationDetected: false,
                legacy: false,
                reason: `Episode "${row.episode_id}" step evidence hash mismatch.`,
            };
        }
        if (trustRole !== norm.trustRole || selfAuthored !== Boolean(norm.selfAuthored)) {
            return {
                ok: false,
                tampered: true,
                privilegeEscalationDetected: compareTrustRoles(trustRole, norm.trustRole) > 0,
                legacy: false,
                reason: `Episode "${row.episode_id}" trust_role column does not match signed provenance record.`,
            };
        }
        return { ...ver, legacy: false };
    };
    const rowToTigerNode = (r) => {
        let entityKeys = [];
        try {
            const parsedKeys = JSON.parse(String(r.entity_keys_json || '[]'));
            entityKeys = Array.isArray(parsedKeys) ? parsedKeys.map(String) : [];
        }
        catch (_err) {
            logSwallowed('kg-store-schema:L123', _err);
        }
        const occurredAtMs = Math.max(0, Number(r.occurred_at_ms) || 0);
        const ver = verifyKgEpisodeRowProvenance(r);
        const effectiveTaint = (!ver.ok || r.taint_status === 'quarantined') ? 'quarantined' : 'approved';
        const effectiveReason = !ver.ok
            ? [r.tainted_reason, ver.reason].filter(Boolean).join('; ').slice(0, 180)
            : String(r.tainted_reason || '');
        return {
            id: String(r.episode_id || ''),
            sourceKind: String(r.source_kind || 'chat'),
            sourceRef: String(r.source_ref || ''),
            title: String(r.title || ''),
            summary: String(r.summary || ''),
            entityKeys,
            salience: Number(r.salience || 0.7),
            taintStatus: effectiveTaint,
            taintedReason: effectiveReason,
            occurredAtMs,
            validFromMs: occurredAtMs,
            validToMs: null,
            authoredByRunId: String(r.authored_by_run_id || ''),
            authoredByStepSeq: Number(r.authored_by_step_seq || 0),
            authorRole: String(r.author_role || 'worker'),
            trustRole: String(r.trust_role || 'standard_memory'),
            maxTrustRole: String(r.max_trust_role || 'standard_memory'),
            selfAuthored: Number(r.self_authored ?? 1) !== 0,
            provenanceHash: String(r.provenance_hash || ''),
            evidenceHash: String(r.evidence_hash || ''),
            provenanceVerified: Boolean(ver.ok),
            vecKind: r.vec_kind === 'dense' ? 'dense' : 'local',
            vecDim: Number(r.vec_dim || KG_EPISODE_VEC_DIM) || KG_EPISODE_VEC_DIM,
            b1Words: r.vec_b1 ? decodeBinarySignWords(String(r.vec_b1)) : null,
            vecI8: String(r.vec_i8 || ''),
            vecScale: Number(r.vec_scale || 0),
        };
    };
    const persistTigerEdgesForSources = (sourceIds = []) => {
        const list = Array.isArray(sourceIds) ? sourceIds : Array.from(sourceIds || []);
        if (!list.length)
            return;
        executeSqlBatchTx(sql, () => {
            for (const srcId of list) {
                sql.run('DELETE FROM kg_tiger_edges WHERE source_id = ?', srcId);
                const node = tigerIndex.nodes.get(srcId);
                if (!node)
                    continue;
                for (const nb of node.neighbors) {
                    sql.run(`INSERT OR REPLACE INTO kg_tiger_edges (
              source_id, target_id, sim, target_time_ms, valid_from_ms, valid_to_ms, is_temporal_bridge
            ) VALUES (?, ?, ?, ?, ?, ?, ?)`, srcId, nb.targetId, nb.sim, nb.targetTimeMs, nb.validFromMs, nb.validToMs ?? null, nb.isTemporalBridge ? 1 : 0);
                }
            }
        });
    };
    const getSnapshotSeq = () => {
        try {
            const seq = Number(sql.get('SELECT commit_seq FROM kg_tx_meta WHERE id = 1')?.commit_seq || 0);
            lastSnapshotSeqError = null;
            return seq;
        }
        catch (_err) {
            lastSnapshotSeqError = _err instanceof Error ? _err.message : String(_err);
            logSwallowed('kg-store-schema:L189', _err);
            return 0;
        }
    };
    const bumpSnapshotSeq = (tsMs = Date.now()) => {
        try {
            sql.run('INSERT OR IGNORE INTO kg_tx_meta (id, commit_seq, updated_at_ms) VALUES (1, 0, ?)', Number(tsMs) || Date.now());
            sql.run('UPDATE kg_tx_meta SET commit_seq = commit_seq + 1, updated_at_ms = ? WHERE id = 1', Number(tsMs) || Date.now());
            const seq = Number(sql.get('SELECT commit_seq FROM kg_tx_meta WHERE id = 1')?.commit_seq || 0);
            lastSnapshotSeqError = null;
            return seq;
        }
        catch (_err) {
            lastSnapshotSeqError = _err instanceof Error ? _err.message : String(_err);
            logSwallowed('kg-store-schema:L199', _err);
            return 0;
        }
    };
    const runKgMutationTx = (fn) => {
        try {
            return executeSqlBatchTx(sql, fn);
        }
        catch (err) {
            tigerReady = false;
            tigerIndex.clear();
            throw err;
        }
    };
    const ensureSchema = () => {
        if (schemaReady)
            return;
        sql.exec(`
      CREATE TABLE IF NOT EXISTS source_state_snapshots (
        source_key TEXT PRIMARY KEY,
        source_kind TEXT NOT NULL,
        content_digest TEXT NOT NULL,
        state_json TEXT NOT NULL DEFAULT '{}',
        last_seen_ms INTEGER NOT NULL,
        last_diff_ms INTEGER NOT NULL DEFAULT 0
      );
      CREATE TABLE IF NOT EXISTS kg_entities (
        entity_key TEXT PRIMARY KEY,
        entity_type TEXT NOT NULL,
        label TEXT NOT NULL,
        summary TEXT NOT NULL DEFAULT '',
        source_kind TEXT NOT NULL DEFAULT 'chat',
        salience REAL NOT NULL DEFAULT 0.65,
        mention_count INTEGER NOT NULL DEFAULT 1,
        meta_json TEXT NOT NULL DEFAULT '{}',
        last_seen_ms INTEGER NOT NULL,
        valid_from_ms INTEGER NOT NULL DEFAULT 0,
        valid_to_ms INTEGER DEFAULT NULL
      );
      CREATE TABLE IF NOT EXISTS kg_edges (
        edge_id TEXT PRIMARY KEY,
        from_key TEXT NOT NULL,
        to_key TEXT NOT NULL,
        relation TEXT NOT NULL,
        weight REAL NOT NULL DEFAULT 1.0,
        source_kind TEXT NOT NULL DEFAULT 'chat',
        last_seen_ms INTEGER NOT NULL,
        valid_from_ms INTEGER NOT NULL DEFAULT 0,
        valid_to_ms INTEGER DEFAULT NULL
      );
      CREATE TABLE IF NOT EXISTS kg_entity_versions (
        version_id TEXT PRIMARY KEY,
        entity_key TEXT NOT NULL,
        entity_type TEXT NOT NULL,
        label TEXT NOT NULL,
        summary TEXT NOT NULL DEFAULT '',
        source_kind TEXT NOT NULL DEFAULT 'chat',
        salience REAL NOT NULL DEFAULT 0.65,
        mention_count INTEGER NOT NULL DEFAULT 1,
        meta_json TEXT NOT NULL DEFAULT '{}',
        valid_from_ms INTEGER NOT NULL,
        valid_to_ms INTEGER DEFAULT NULL
      );
      CREATE TABLE IF NOT EXISTS kg_edge_versions (
        version_id TEXT PRIMARY KEY,
        edge_id TEXT NOT NULL,
        from_key TEXT NOT NULL,
        to_key TEXT NOT NULL,
        relation TEXT NOT NULL,
        weight REAL NOT NULL DEFAULT 1.0,
        source_kind TEXT NOT NULL DEFAULT 'chat',
        valid_from_ms INTEGER NOT NULL,
        valid_to_ms INTEGER DEFAULT NULL
      );
      CREATE TABLE IF NOT EXISTS kg_episodes (
        episode_id TEXT PRIMARY KEY,
        content_hash TEXT NOT NULL UNIQUE,
        source_kind TEXT NOT NULL,
        source_ref TEXT NOT NULL DEFAULT '',
        title TEXT NOT NULL DEFAULT '',
        summary TEXT NOT NULL,
        entity_keys_json TEXT NOT NULL DEFAULT '[]',
        salience REAL NOT NULL DEFAULT 0.7,
        taint_status TEXT NOT NULL DEFAULT 'approved',
        tainted_reason TEXT NOT NULL DEFAULT '',
        occurred_at_ms INTEGER NOT NULL,
        event_date_iso TEXT NOT NULL DEFAULT '',
        duration_ms INTEGER NOT NULL DEFAULT 0,
        outcome_tag TEXT NOT NULL DEFAULT 'NEUTRAL',
        metric_value REAL DEFAULT NULL,
        gist_text TEXT NOT NULL DEFAULT '',
        authored_by_run_id TEXT NOT NULL DEFAULT '',
        authored_by_step_seq INTEGER NOT NULL DEFAULT 0,
        author_role TEXT NOT NULL DEFAULT 'worker',
        trust_role TEXT NOT NULL DEFAULT 'standard_memory',
        max_trust_role TEXT NOT NULL DEFAULT 'standard_memory',
        self_authored INTEGER NOT NULL DEFAULT 1,
        provenance_hash TEXT NOT NULL DEFAULT '',
        evidence_hash TEXT NOT NULL DEFAULT '',
        endorsed_by TEXT NOT NULL DEFAULT '',
        endorsed_at TEXT NOT NULL DEFAULT '',
        provenance_json TEXT NOT NULL DEFAULT '{}',
        vec_b1 TEXT NOT NULL DEFAULT '',
        vec_i8 TEXT NOT NULL DEFAULT '',
        vec_scale REAL NOT NULL DEFAULT 0,
        vec_kind TEXT NOT NULL DEFAULT 'local',
        vec_dim INTEGER NOT NULL DEFAULT 256
      );
      CREATE TABLE IF NOT EXISTS kg_facts (
        fact_id TEXT PRIMARY KEY,
        episode_id TEXT NOT NULL,
        subject_key TEXT NOT NULL,
        subject_label TEXT NOT NULL DEFAULT '',
        predicate TEXT NOT NULL,
        object_key TEXT NOT NULL,
        object_label TEXT NOT NULL DEFAULT '',
        fact_text TEXT NOT NULL,
        occurred_at_ms INTEGER NOT NULL DEFAULT 0,
        valid_from_ms INTEGER NOT NULL DEFAULT 0,
        valid_to_ms INTEGER DEFAULT NULL,
        duration_ms INTEGER NOT NULL DEFAULT 0,
        outcome_tag TEXT NOT NULL DEFAULT 'NEUTRAL',
        metric_value REAL DEFAULT NULL,
        confidence REAL NOT NULL DEFAULT 0.85,
        taint_status TEXT NOT NULL DEFAULT 'approved'
      );
      CREATE TABLE IF NOT EXISTS kg_causal_links (
        link_id TEXT PRIMARY KEY,
        from_episode_id TEXT NOT NULL,
        to_episode_id TEXT NOT NULL,
        relation TEXT NOT NULL,
        weight REAL NOT NULL DEFAULT 1.0,
        delta_ms INTEGER NOT NULL DEFAULT 0,
        delta_days REAL NOT NULL DEFAULT 0,
        shared_entities_json TEXT NOT NULL DEFAULT '[]',
        rationale TEXT NOT NULL DEFAULT '',
        updated_at_ms INTEGER NOT NULL DEFAULT 0
      );
      CREATE TABLE IF NOT EXISTS kg_tiger_edges (
        source_id TEXT NOT NULL,
        target_id TEXT NOT NULL,
        sim REAL NOT NULL,
        target_time_ms INTEGER NOT NULL,
        valid_from_ms INTEGER NOT NULL,
        valid_to_ms INTEGER DEFAULT NULL,
        is_temporal_bridge INTEGER NOT NULL DEFAULT 0,
        PRIMARY KEY (source_id, target_id)
      );
      CREATE TABLE IF NOT EXISTS kg_tx_meta (
        id INTEGER PRIMARY KEY,
        commit_seq INTEGER NOT NULL DEFAULT 0,
        updated_at_ms INTEGER NOT NULL DEFAULT 0
      );
      CREATE INDEX IF NOT EXISTS idx_kg_ent_ver_key_time ON kg_entity_versions(entity_key, valid_from_ms, valid_to_ms);
      CREATE INDEX IF NOT EXISTS idx_kg_edge_ver_id_time ON kg_edge_versions(edge_id, valid_from_ms, valid_to_ms);
      CREATE INDEX IF NOT EXISTS idx_kg_episodes_time_taint ON kg_episodes(taint_status, occurred_at_ms DESC);
      CREATE INDEX IF NOT EXISTS idx_kg_facts_ep ON kg_facts(episode_id);
      CREATE INDEX IF NOT EXISTS idx_kg_facts_subj ON kg_facts(subject_key, occurred_at_ms DESC);
      CREATE INDEX IF NOT EXISTS idx_kg_facts_obj ON kg_facts(object_key, occurred_at_ms DESC);
      CREATE INDEX IF NOT EXISTS idx_kg_causal_from ON kg_causal_links(from_episode_id);
      CREATE INDEX IF NOT EXISTS idx_kg_causal_to ON kg_causal_links(to_episode_id);
      CREATE INDEX IF NOT EXISTS idx_kg_tiger_source ON kg_tiger_edges(source_id);
    `);
        sql.run('INSERT OR IGNORE INTO kg_tx_meta (id, commit_seq, updated_at_ms) VALUES (1, 0, 0)');
        const migrateTable = (table, cols) => {
            let existingCols = [];
            try {
                existingCols = sql.all(`PRAGMA table_info(${table})`).map(c => String(c?.name || '').toLowerCase());
            }
            catch (_err) {
                logSwallowed('kg-store-schema:L368', _err);
            }
            const colSet = new Set(existingCols);
            for (const [col, ddl] of cols) {
                if (!colSet.has(col)) {
                    try {
                        sql.exec(ddl);
                    }
                    catch (_err) {
                        logSwallowed('kg-store-schema:L372', _err);
                    }
                }
            }
        };
        migrateTable('kg_episodes', [
            ['event_date_iso', "ALTER TABLE kg_episodes ADD COLUMN event_date_iso TEXT NOT NULL DEFAULT ''"],
            ['duration_ms', 'ALTER TABLE kg_episodes ADD COLUMN duration_ms INTEGER NOT NULL DEFAULT 0'],
            ['outcome_tag', "ALTER TABLE kg_episodes ADD COLUMN outcome_tag TEXT NOT NULL DEFAULT 'NEUTRAL'"],
            ['metric_value', 'ALTER TABLE kg_episodes ADD COLUMN metric_value REAL DEFAULT NULL'],
            ['gist_text', "ALTER TABLE kg_episodes ADD COLUMN gist_text TEXT NOT NULL DEFAULT ''"],
            ['authored_by_run_id', "ALTER TABLE kg_episodes ADD COLUMN authored_by_run_id TEXT NOT NULL DEFAULT ''"],
            ['authored_by_step_seq', 'ALTER TABLE kg_episodes ADD COLUMN authored_by_step_seq INTEGER NOT NULL DEFAULT 0'],
            ['author_role', "ALTER TABLE kg_episodes ADD COLUMN author_role TEXT NOT NULL DEFAULT 'worker'"],
            ['trust_role', "ALTER TABLE kg_episodes ADD COLUMN trust_role TEXT NOT NULL DEFAULT 'standard_memory'"],
            ['max_trust_role', "ALTER TABLE kg_episodes ADD COLUMN max_trust_role TEXT NOT NULL DEFAULT 'standard_memory'"],
            ['self_authored', 'ALTER TABLE kg_episodes ADD COLUMN self_authored INTEGER NOT NULL DEFAULT 1'],
            ['provenance_hash', "ALTER TABLE kg_episodes ADD COLUMN provenance_hash TEXT NOT NULL DEFAULT ''"],
            ['evidence_hash', "ALTER TABLE kg_episodes ADD COLUMN evidence_hash TEXT NOT NULL DEFAULT ''"],
            ['endorsed_by', "ALTER TABLE kg_episodes ADD COLUMN endorsed_by TEXT NOT NULL DEFAULT ''"],
            ['endorsed_at', "ALTER TABLE kg_episodes ADD COLUMN endorsed_at TEXT NOT NULL DEFAULT ''"],
            ['provenance_json', "ALTER TABLE kg_episodes ADD COLUMN provenance_json TEXT NOT NULL DEFAULT '{}'"],
            ['vec_b1', "ALTER TABLE kg_episodes ADD COLUMN vec_b1 TEXT NOT NULL DEFAULT ''"],
            ['vec_i8', "ALTER TABLE kg_episodes ADD COLUMN vec_i8 TEXT NOT NULL DEFAULT ''"],
            ['vec_scale', 'ALTER TABLE kg_episodes ADD COLUMN vec_scale REAL NOT NULL DEFAULT 0'],
            ['vec_kind', "ALTER TABLE kg_episodes ADD COLUMN vec_kind TEXT NOT NULL DEFAULT 'local'"],
            ['vec_dim', 'ALTER TABLE kg_episodes ADD COLUMN vec_dim INTEGER NOT NULL DEFAULT 256'],
        ]);
        migrateTable('kg_entities', [
            ['valid_from_ms', 'ALTER TABLE kg_entities ADD COLUMN valid_from_ms INTEGER NOT NULL DEFAULT 0'],
            ['valid_to_ms', 'ALTER TABLE kg_entities ADD COLUMN valid_to_ms INTEGER DEFAULT NULL'],
        ]);
        migrateTable('kg_edges', [
            ['valid_from_ms', 'ALTER TABLE kg_edges ADD COLUMN valid_from_ms INTEGER NOT NULL DEFAULT 0'],
            ['valid_to_ms', 'ALTER TABLE kg_edges ADD COLUMN valid_to_ms INTEGER DEFAULT NULL'],
        ]);
        let txSucceeded = false;
        try {
            executeSqlBatchTx(sql, () => {
                sql.run('UPDATE kg_entities SET valid_from_ms = last_seen_ms WHERE valid_from_ms = 0 AND last_seen_ms > 0');
                sql.run('UPDATE kg_edges SET valid_from_ms = last_seen_ms WHERE valid_from_ms = 0 AND last_seen_ms > 0');
                const entVerCount = Number(sql.get('SELECT COUNT(*) AS c FROM kg_entity_versions')?.c || 0);
                if (entVerCount === 0) {
                    const legacyEnts = sql.all('SELECT * FROM kg_entities');
                    for (const e of legacyEnts) {
                        const vf = Number(e.valid_from_ms || e.last_seen_ms || 0);
                        const vid = `ev-${createKgHash(`${e.entity_key}:${vf}`).slice(3)}`;
                        sql.run(`INSERT OR IGNORE INTO kg_entity_versions (
                version_id, entity_key, entity_type, label, summary, source_kind,
                salience, mention_count, meta_json, valid_from_ms, valid_to_ms
              ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`, vid, e.entity_key, e.entity_type, e.label, e.summary || '', e.source_kind || 'chat', Number(e.salience || 0.65), Number(e.mention_count || 1), e.meta_json || '{}', vf, e.valid_to_ms ?? null);
                    }
                }
                const edgeVerCount = Number(sql.get('SELECT COUNT(*) AS c FROM kg_edge_versions')?.c || 0);
                if (edgeVerCount === 0) {
                    const legacyEdges = sql.all('SELECT * FROM kg_edges');
                    for (const ed of legacyEdges) {
                        const vf = Number(ed.valid_from_ms || ed.last_seen_ms || 0);
                        const vid = `edv-${createKgHash(`${ed.edge_id}:${vf}`).slice(3)}`;
                        sql.run(`INSERT OR IGNORE INTO kg_edge_versions (
                version_id, edge_id, from_key, to_key, relation, weight,
                source_kind, valid_from_ms, valid_to_ms
              ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`, vid, ed.edge_id, ed.from_key, ed.to_key, ed.relation, Number(ed.weight || 1.0), ed.source_kind || 'chat', vf, ed.valid_to_ms ?? null);
                    }
                }
                const legacyRows = sql.all("SELECT episode_id, title, summary, entity_keys_json FROM kg_episodes WHERE vec_b1 = '' OR vec_i8 = '' LIMIT 200");
                for (const r of legacyRows) {
                    let eKeys = [];
                    try {
                        eKeys = JSON.parse(String(r.entity_keys_json || '[]'));
                    }
                    catch (_err) {
                        logSwallowed('kg-store-schema:L469', _err);
                    }
                    const qv = quantizeEpisodeVec256(computeLocalEpisodeEmbedding256(`${r.title || ''} ${r.summary || ''} ${eKeys.join(' ')}`));
                    if (qv.vecB1 && qv.vecI8) {
                        sql.run("UPDATE kg_episodes SET vec_b1 = ?, vec_i8 = ?, vec_scale = ?, vec_kind = 'local', vec_dim = ? WHERE episode_id = ?", qv.vecB1, qv.vecI8, qv.vecScale, qv.vecDim, r.episode_id);
                    }
                }
                const gistRows = sql.all("SELECT episode_id, title, summary, occurred_at_ms, duration_ms, outcome_tag, metric_value FROM kg_episodes WHERE gist_text = '' LIMIT 250");
                for (const r of gistRows) {
                    const g = buildTimeAwareEpisodeGist(r);
                    sql.run('UPDATE kg_episodes SET event_date_iso = ?, duration_ms = ?, outcome_tag = ?, metric_value = ?, gist_text = ? WHERE episode_id = ?', g.eventDateIso, g.durationMs, g.outcomeTag, g.metricValue, g.gistText, r.episode_id);
                }
                const factCount = Number(sql.get('SELECT COUNT(*) AS c FROM kg_facts')?.c || 0);
                const epCountForFacts = Number(sql.get('SELECT COUNT(*) AS c FROM kg_episodes')?.c || 0);
                if (factCount === 0 && epCountForFacts > 0) {
                    syncRememIndexingForStoreTx({ maxEpisodes: 250 });
                }
            });
            txSucceeded = true;
            lastMigrationError = null;
        }
        catch (_err) {
            lastMigrationError = _err instanceof Error ? _err.message : String(_err);
            logSwallowed('kg-store-schema:L507', _err);
        }
        migrationSucceeded = txSucceeded;
        schemaReady = txSucceeded;
    };
    function syncEpisodeRememArtifactsTx(row, { entityMap = null, edges = [] } = {}) {
        if (!row || !row.episode_id)
            return 0;
        let entityKeys = [];
        try {
            entityKeys = JSON.parse(String(row.entity_keys_json || '[]'));
        }
        catch (_err) {
            logSwallowed('kg-store-schema:L515', _err);
        }
        const provCheck = verifyKgEpisodeRowProvenance(row);
        const effectiveTaint = (!provCheck.ok || row.taint_status === 'quarantined') ? 'quarantined' : 'approved';
        const gist = buildTimeAwareEpisodeGist(row);
        if (!row.gist_text || row.event_date_iso !== gist.eventDateIso || row.outcome_tag !== gist.outcomeTag) {
            sql.run('UPDATE kg_episodes SET event_date_iso = ?, duration_ms = ?, outcome_tag = ?, metric_value = ?, gist_text = ? WHERE episode_id = ?', gist.eventDateIso, gist.durationMs, gist.outcomeTag, gist.metricValue, gist.gistText, row.episode_id);
        }
        const epObj = {
            id: row.episode_id,
            sourceKind: row.source_kind,
            title: row.title || '',
            summary: row.summary || '',
            entityKeys,
            occurredAtMs: Number(row.occurred_at_ms || 0),
            eventDateIso: gist.eventDateIso,
            durationMs: gist.durationMs,
            outcomeTag: gist.outcomeTag,
            metricValue: gist.metricValue,
            taintStatus: effectiveTaint,
        };
        const entList = entityMap ? entityKeys.map((k) => entityMap.get(k)).filter(Boolean) : [];
        const facts = extractAtomicFactsFromEpisode(epObj, { entities: entList, edges });
        sql.run('DELETE FROM kg_facts WHERE episode_id = ?', row.episode_id);
        for (const f of facts) {
            sql.run(`INSERT OR REPLACE INTO kg_facts (
          fact_id, episode_id, subject_key, subject_label, predicate,
          object_key, object_label, fact_text, occurred_at_ms, valid_from_ms,
          valid_to_ms, duration_ms, outcome_tag, metric_value, confidence, taint_status
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`, f.id, f.episodeId, f.subjectKey, f.subjectLabel, f.predicate, f.objectKey, f.objectLabel, f.factText, f.occurredAtMs, f.validFromMs, f.validToMs ?? null, f.durationMs, f.outcomeTag, f.metricValue, f.confidence, effectiveTaint);
        }
        return facts.length;
    }
    function rebuildCausalLinksTx({ maxEpisodes = 500, nowMs = Date.now() } = {}) {
        const epRows = sql.all(`SELECT episode_id, source_kind, title, summary, entity_keys_json, occurred_at_ms,
              event_date_iso, duration_ms, outcome_tag, metric_value, gist_text,
              taint_status, provenance_hash, provenance_json, trust_role, self_authored, endorsed_by, evidence_hash
       FROM kg_episodes
       ORDER BY occurred_at_ms DESC
       LIMIT ?`, maxEpisodes);
        const eligible = [];
        for (const r of epRows) {
            if (r.taint_status === 'quarantined')
                continue;
            if (!verifyKgEpisodeRowProvenance(r).ok)
                continue;
            let entityKeys = [];
            try {
                entityKeys = JSON.parse(String(r.entity_keys_json || '[]'));
            }
            catch (_err) {
                logSwallowed('kg-store-schema:L590', _err);
            }
            eligible.push({
                id: r.episode_id,
                sourceKind: r.source_kind,
                title: r.title || '',
                summary: r.summary || '',
                entityKeys,
                occurredAtMs: Number(r.occurred_at_ms || 0),
                eventDateIso: r.event_date_iso || '',
                durationMs: Number(r.duration_ms || 0),
                outcomeTag: r.outcome_tag || '',
                metricValue: r.metric_value === null || r.metric_value === undefined ? null : Number(r.metric_value),
                taintStatus: 'approved',
            });
        }
        const links = buildTemporalCausalLinksForEpisodes(eligible);
        sql.run('DELETE FROM kg_causal_links');
        const ts = Number(nowMs) || Date.now();
        for (const lnk of links) {
            sql.run(`INSERT OR REPLACE INTO kg_causal_links (
          link_id, from_episode_id, to_episode_id, relation, weight,
          delta_ms, delta_days, shared_entities_json, rationale, updated_at_ms
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`, lnk.linkId, lnk.fromEpisodeId, lnk.toEpisodeId, lnk.relation, lnk.weight, lnk.deltaMs, lnk.deltaDays, JSON.stringify(lnk.sharedEntities || []), lnk.rationale || '', ts);
        }
        return links.length;
    }
    function syncRememIndexingForStoreTx({ maxEpisodes = 500, nowMs = Date.now() } = {}) {
        const entRows = sql.all('SELECT entity_key, entity_type, label, summary FROM kg_entities');
        const entityMap = new Map(entRows.map(e => [
            String(e.entity_key || ''),
            {
                key: String(e.entity_key || ''),
                type: String(e.entity_type || ''),
                label: String(e.label || ''),
                summary: String(e.summary || ''),
            },
        ]));
        const epRows = sql.all('SELECT * FROM kg_episodes ORDER BY occurred_at_ms DESC LIMIT ?', maxEpisodes);
        const touchedEntityKeySet = new Set();
        for (const r of epRows) {
            try {
                const parsed = JSON.parse(String(r.entity_keys_json || '[]'));
                if (Array.isArray(parsed)) {
                    for (const k of parsed) {
                        const clean = String(k || '').trim();
                        if (clean)
                            touchedEntityKeySet.add(clean);
                    }
                }
            }
            catch (_err) {
                logSwallowed('kg-store-schema:syncRememEntityKeys', _err);
            }
        }
        const touchedEntityKeys = Array.from(touchedEntityKeySet);
        const edges = [];
        const seenEdgePairs = new Set();
        const EDGE_CHUNK = 200;
        for (let i = 0; i < touchedEntityKeys.length; i += EDGE_CHUNK) {
            const chunk = touchedEntityKeys.slice(i, i + EDGE_CHUNK);
            const placeholders = chunk.map(() => '?').join(', ');
            const edgeRows = sql.all(`SELECT from_key, to_key, relation FROM kg_edges WHERE from_key IN (${placeholders}) OR to_key IN (${placeholders})`, ...chunk, ...chunk);
            for (const ed of edgeRows) {
                const fromKey = String(ed.from_key || '');
                const toKey = String(ed.to_key || '');
                const relation = String(ed.relation || '');
                const sig = `${fromKey}|${relation}|${toKey}`;
                if (seenEdgePairs.has(sig))
                    continue;
                seenEdgePairs.add(sig);
                edges.push({ fromKey, toKey, relation });
            }
        }
        let factsIndexed = 0;
        for (const r of epRows) {
            factsIndexed += syncEpisodeRememArtifactsTx(r, { entityMap, edges });
        }
        const causalLinksIndexed = rebuildCausalLinksTx({ maxEpisodes, nowMs });
        return { episodesIndexed: epRows.length, factsIndexed, causalLinksIndexed };
    }
    const indexEpisodicGistsAndFacts = ({ maxEpisodes = 500, nowMs = Date.now() } = {}) => {
        ensureSchema();
        return runKgMutationTx(() => {
            const counts = syncRememIndexingForStoreTx({ maxEpisodes, nowMs });
            const snapshotSeq = bumpSnapshotSeq(nowMs);
            return { ok: true, ...counts, snapshotSeq };
        });
    };
    const ensureTigerIndex = () => {
        ensureSchema();
        if (tigerReady)
            return tigerIndex;
        const epRows = sql.all('SELECT * FROM kg_episodes ORDER BY occurred_at_ms ASC');
        const edgeRows = sql.all('SELECT * FROM kg_tiger_edges');
        const nodes = epRows.map(rowToTigerNode);
        const edges = edgeRows.map(e => ({
            sourceId: String(e.source_id || ''),
            targetId: String(e.target_id || ''),
            sim: Number(e.sim || 0),
            targetTimeMs: Number(e.target_time_ms || 0),
            validFromMs: Number(e.valid_from_ms || 0),
            validToMs: e.valid_to_ms === null || e.valid_to_ms === undefined ? null : Number(e.valid_to_ms),
            isTemporalBridge: Boolean(e.is_temporal_bridge),
        }));
        tigerIndex.hydrate({ nodes, edges });
        if (nodes.length > 1) {
            const wiredSources = new Set(edges.map(e => e.sourceId));
            const missingNodes = nodes.filter(n => !wiredSources.has(n.id));
            if (missingNodes.length > 0 && missingNodes.length === nodes.length) {
                tigerIndex.rebuildAllEdges();
                persistTigerEdgesForSources(nodes.map(n => n.id));
            }
            else if (missingNodes.length > 0) {
                const dirty = new Set();
                for (const n of missingNodes) {
                    const { dirtySourceIds } = tigerIndex.upsertNode(n, { reconnect: true });
                    for (const sid of dirtySourceIds)
                        dirty.add(sid);
                }
                persistTigerEdgesForSources(Array.from(dirty));
            }
        }
        tigerReady = true;
        return tigerIndex;
    };
    return {
        tigerIndex,
        isSchemaReady: () => schemaReady,
        getSchemaHealth: () => ({
            schemaReady,
            migrationSucceeded,
            lastMigrationError,
            lastSnapshotSeqError,
        }),
        isTigerReady: () => tigerReady,
        resetTigerIndex: () => {
            tigerReady = false;
            tigerIndex.clear();
        },
        verifyKgEpisodeRowProvenance,
        rowToTigerNode,
        persistTigerEdgesForSources,
        getSnapshotSeq,
        bumpSnapshotSeq,
        runKgMutationTx,
        ensureSchema,
        syncEpisodeRememArtifactsTx,
        rebuildCausalLinksTx,
        syncRememIndexingForStoreTx,
        indexEpisodicGistsAndFacts,
        ensureTigerIndex,
    };
}
//# sourceMappingURL=kg-store-schema.js.map