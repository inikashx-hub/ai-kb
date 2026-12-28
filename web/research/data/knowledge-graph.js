/**
 * Pure runtime-agnostic Entity & Episodic Knowledge Graph + SQLite State-Diffing core.
 * Zero Node/DOM globals — runs identically on Express (node:sqlite), Cloudflare Durable Objects,
 * browser previews, and unit test suites.
 */
import { makeThreadUid } from "../studio/project-helpers.js";
import { bindMemoryProvenanceSync, endorseLibOsArtifact, normalizeArtifactProvenanceRecord, normalizeTrustRole, } from "../security/security-core.js";
import { RABITQ_ROT_SEED, binarySignCosEstimate, decodeBinarySignWords, decodeInt8B64, dotFloat, packBinarySignWords, } from "./search/index.js";
import { TIGER_GRAPH_ACTIVATE_THRESHOLD, detectTemporalComparisonCue, intervalOverlapsWindow, resolveTemporalQuerySpec, } from "./tiger-graph.js";
import { executeSqlReadSnapshot } from "./kdb-flintkv.js";
import { createSnapshotIterator } from "./transient-seq.js";
import { analyzeRememQuery, buildTimeAwareEpisodeGist, consolidateLightMemSleepCycle, evaluateNemoriPredictionError, planProactMemForgetting, runRememAgenticRetriever, traverseRememGraphSync, } from "./remem-episodic.js";
import { REMEM_CAUSAL_RELATIONS, REMEM_TIMELINE_TOOL_DECLARATION, REMEM_TOOL_NAME, KG_EPISODE_VEC_DIM, KG_ENTITY_TYPES, KG_SOURCE_KINDS, createKgHash, computeStableJsonDigest, encodeInt8B64, computeLocalEpisodeEmbedding256, quantizeEpisodeVec256, makeEntityKey, normalizeKgEntity, normalizeKgEdge, normalizeKgEpisode, extractGraphUpdatesFromChatTurn, extractGraphUpdatesFromWorkspaceDoc, extractGraphUpdatesFromIngestedEvent, extractGraphUpdatesFromBrowserSession, extractGraphUpdatesFromTrackerState, cleanText, normalizeUnit256, } from "./kg-extractors.js";
import { createKgStoreInfra } from "./kg-store-schema.js";
import { logSwallowed } from "../error-log.js";
function getSqlChanges(res) {
    return res && typeof res === 'object' && 'changes' in res ? Number(res.changes || 0) : 0;
}
export { REMEM_CAUSAL_RELATIONS, REMEM_TIMELINE_TOOL_DECLARATION, REMEM_TOOL_NAME, KG_EPISODE_VEC_DIM, KG_ENTITY_TYPES, KG_SOURCE_KINDS, createKgHash, computeStableJsonDigest, encodeInt8B64, computeLocalEpisodeEmbedding256, quantizeEpisodeVec256, makeEntityKey, normalizeKgEntity, normalizeKgEdge, normalizeKgEpisode, extractGraphUpdatesFromChatTurn, extractGraphUpdatesFromWorkspaceDoc, extractGraphUpdatesFromIngestedEvent, extractGraphUpdatesFromBrowserSession, extractGraphUpdatesFromTrackerState, };
export function createKnowledgeGraphStore({ sql, makeUid = makeThreadUid, getExistingMemoryText = null, }) {
    if (!sql || typeof sql.all !== "function" || typeof sql.get !== "function" || typeof sql.run !== "function") {
        throw new Error("createKnowledgeGraphStore requires a valid sql adapter");
    }
    const { tigerIndex, isTigerReady, resetTigerIndex, verifyKgEpisodeRowProvenance, rowToTigerNode, persistTigerEdgesForSources, getSnapshotSeq, bumpSnapshotSeq, runKgMutationTx, ensureSchema, syncEpisodeRememArtifactsTx, rebuildCausalLinksTx, syncRememIndexingForStoreTx, indexEpisodicGistsAndFacts, ensureTigerIndex, } = createKgStoreInfra(sql);
    const computeAndRecordSourceDiff = ({ sourceKind = 'workspace_doc', sourceKey = '', stateObj = {}, nowMs = Date.now(), } = {}) => {
        ensureSchema();
        const cleanKey = String(sourceKey || '').trim().slice(0, 160);
        if (!cleanKey)
            return { changed: false, isNew: false, changedFields: [], prevDigest: '', nextDigest: '' };
        const nextDigest = computeStableJsonDigest(stateObj);
        const prev = sql.get('SELECT content_digest, state_json FROM source_state_snapshots WHERE source_key = ?', cleanKey);
        const isNew = !prev;
        const prevDigest = String(prev?.content_digest || '');
        const changed = isNew || prevDigest !== nextDigest;
        const changedFields = [];
        if (changed) {
            let prevState = {};
            try {
                prevState = prev?.state_json ? JSON.parse(String(prev.state_json)) : {};
            }
            catch (_err) {
                logSwallowed('knowledge-graph:prevState', _err);
            }
            if (stateObj && typeof stateObj === 'object' && !Array.isArray(stateObj)) {
                const allKeys = new Set([...Object.keys(prevState || {}), ...Object.keys(stateObj)]);
                for (const k of allKeys) {
                    if (computeStableJsonDigest(prevState?.[k]) !== computeStableJsonDigest(stateObj[k])) {
                        changedFields.push(k);
                    }
                }
            }
            sql.run(`INSERT INTO source_state_snapshots (source_key, source_kind, content_digest, state_json, last_seen_ms, last_diff_ms)
         VALUES (?, ?, ?, ?, ?, ?)
         ON CONFLICT(source_key) DO UPDATE SET
           source_kind=excluded.source_kind,
           content_digest=excluded.content_digest,
           state_json=excluded.state_json,
           last_seen_ms=excluded.last_seen_ms,
           last_diff_ms=excluded.last_diff_ms`, cleanKey, String(sourceKind || 'workspace_doc').slice(0, 48), nextDigest, JSON.stringify(stateObj || {}).slice(0, 16_000), nowMs, nowMs);
        }
        else {
            sql.run('UPDATE source_state_snapshots SET last_seen_ms = ? WHERE source_key = ?', nowMs, cleanKey);
        }
        return { changed, isNew, changedFields, prevDigest, nextDigest };
    };
    const upsertGraphUpdates = ({ entities = [], edges = [], episodes = [], runId = '', stepSeq = 0, authorRole = '', stepEvidenceHash = '', selfAuthored = undefined, predictCalibrate = true, bypassPredictCalibrate = false, minNoveltyThreshold = 0.28, existingMemoryText = '', nowMs = Date.now(), } = {}) => {
        ensureSchema();
        return runKgMutationTx(() => {
            let entityUpserts = 0;
            let edgeUpserts = 0;
            let episodeUpserts = 0;
            let quarantinedAdded = 0;
            let escalationBlockedCount = 0;
            let predictCalibrateSkippedCount = 0;
            const touchedEpisodeIds = [];
            for (const rawEnt of Array.isArray(entities) ? entities : []) {
                const ent = normalizeKgEntity(rawEnt, nowMs);
                const ts = ent.validFromMs > 0 ? ent.validFromMs : (ent.lastSeenMs || nowMs);
                const existing = sql.get('SELECT mention_count, salience, summary, label, meta_json, valid_from_ms, valid_to_ms, last_seen_ms FROM kg_entities WHERE entity_key = ?', ent.key);
                const nextMentions = existing ? Number(existing.mention_count || 1) + 1 : ent.mentionCount;
                const nextSalience = existing
                    ? Number(Math.min(1.0, Math.max(Number(existing.salience || 0.5), ent.salience) + 0.02).toFixed(3))
                    : ent.salience;
                const nextSummary = ent.summary || String(existing?.summary || '');
                const nextMetaJson = JSON.stringify(existing && (!ent.meta || Object.keys(ent.meta).length === 0)
                    ? (() => { try {
                        return JSON.parse(String(existing.meta_json || '{}'));
                    }
                    catch (_err) {
                        logSwallowed('knowledge-graph:metaJson', _err);
                        return {};
                    } })()
                    : (ent.meta || {}));
                const headValidFrom = existing && Number(existing.valid_from_ms) > 0
                    ? Math.min(Number(existing.valid_from_ms), ts)
                    : ts;
                const headValidTo = ent.validToMs ?? null;
                sql.run(`INSERT INTO kg_entities (
            entity_key, entity_type, label, summary, source_kind, salience,
            mention_count, meta_json, last_seen_ms, valid_from_ms, valid_to_ms
          ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
           ON CONFLICT(entity_key) DO UPDATE SET
             label=excluded.label,
             summary=excluded.summary,
             salience=excluded.salience,
             mention_count=excluded.mention_count,
             meta_json=excluded.meta_json,
             last_seen_ms=MAX(kg_entities.last_seen_ms, excluded.last_seen_ms),
             valid_from_ms=CASE WHEN kg_entities.valid_from_ms > 0 THEN MIN(kg_entities.valid_from_ms, excluded.valid_from_ms) ELSE excluded.valid_from_ms END,
             valid_to_ms=excluded.valid_to_ms`, ent.key, ent.type, ent.label, nextSummary, ent.sourceKind, nextSalience, nextMentions, nextMetaJson, Math.max(Number(existing?.last_seen_ms || 0), ent.lastSeenMs || nowMs), headValidFrom, headValidTo);
                const openVer = sql.get('SELECT * FROM kg_entity_versions WHERE entity_key = ? AND valid_to_ms IS NULL ORDER BY valid_from_ms DESC LIMIT 1', ent.key);
                if (!openVer) {
                    const verId = `ev-${createKgHash(`${ent.key}:${ts}:${nextMentions}`).slice(3)}-${makeUid('v').slice(-4)}`;
                    sql.run(`INSERT INTO kg_entity_versions (
              version_id, entity_key, entity_type, label, summary, source_kind,
              salience, mention_count, meta_json, valid_from_ms, valid_to_ms
            ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`, verId, ent.key, ent.type, ent.label, nextSummary, ent.sourceKind, nextSalience, nextMentions, nextMetaJson, ts, ent.validToMs ?? null);
                }
                else if (ts > Number(openVer.valid_from_ms)) {
                    const stateChanged = nextSummary !== String(openVer.summary || '') ||
                        ent.label !== String(openVer.label || '') ||
                        Math.abs(nextSalience - Number(openVer.salience || 0)) >= 0.005 ||
                        nextMetaJson !== String(openVer.meta_json || '{}') ||
                        ent.validToMs !== null;
                    if (stateChanged) {
                        sql.run('UPDATE kg_entity_versions SET valid_to_ms = ? WHERE version_id = ?', ts, openVer.version_id);
                        const verId = `ev-${createKgHash(`${ent.key}:${ts}:${nextMentions}`).slice(3)}-${makeUid('v').slice(-4)}`;
                        sql.run(`INSERT INTO kg_entity_versions (
                version_id, entity_key, entity_type, label, summary, source_kind,
                salience, mention_count, meta_json, valid_from_ms, valid_to_ms
              ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`, verId, ent.key, ent.type, ent.label, nextSummary, ent.sourceKind, nextSalience, nextMentions, nextMetaJson, ts, ent.validToMs ?? null);
                    }
                    else {
                        sql.run('UPDATE kg_entity_versions SET mention_count = ?, salience = ? WHERE version_id = ?', nextMentions, nextSalience, openVer.version_id);
                    }
                }
                else if (ts === Number(openVer.valid_from_ms)) {
                    sql.run(`UPDATE kg_entity_versions
             SET label = ?, summary = ?, salience = ?, mention_count = ?, meta_json = ?, valid_to_ms = ?
             WHERE version_id = ?`, ent.label, nextSummary, nextSalience, nextMentions, nextMetaJson, ent.validToMs ?? openVer.valid_to_ms ?? null, openVer.version_id);
                }
                else {
                    const histTo = ent.validToMs ?? Number(openVer.valid_from_ms);
                    const verId = `ev-${createKgHash(`${ent.key}:${ts}:hist`).slice(3)}-${makeUid('v').slice(-4)}`;
                    sql.run(`INSERT INTO kg_entity_versions (
              version_id, entity_key, entity_type, label, summary, source_kind,
              salience, mention_count, meta_json, valid_from_ms, valid_to_ms
            ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`, verId, ent.key, ent.type, ent.label, ent.summary || nextSummary, ent.sourceKind, ent.salience, ent.mentionCount, nextMetaJson, ts, histTo);
                }
                entityUpserts += 1;
            }
            for (const rawEdge of Array.isArray(edges) ? edges : []) {
                const edge = normalizeKgEdge(rawEdge, nowMs);
                if (!edge)
                    continue;
                const ts = edge.validFromMs > 0 ? edge.validFromMs : (edge.lastSeenMs || nowMs);
                const existing = sql.get('SELECT weight, valid_from_ms, last_seen_ms FROM kg_edges WHERE edge_id = ?', edge.id);
                const nextWeight = existing ? Number(Math.min(10.0, Number(existing.weight || 1.0) + 0.25).toFixed(3)) : edge.weight;
                const headValidFrom = existing && Number(existing.valid_from_ms) > 0
                    ? Math.min(Number(existing.valid_from_ms), ts)
                    : ts;
                const headValidTo = edge.validToMs ?? null;
                sql.run(`INSERT INTO kg_edges (
            edge_id, from_key, to_key, relation, weight, source_kind,
            last_seen_ms, valid_from_ms, valid_to_ms
          ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
           ON CONFLICT(edge_id) DO UPDATE SET
             weight=excluded.weight,
             last_seen_ms=MAX(kg_edges.last_seen_ms, excluded.last_seen_ms),
             valid_from_ms=CASE WHEN kg_edges.valid_from_ms > 0 THEN MIN(kg_edges.valid_from_ms, excluded.valid_from_ms) ELSE excluded.valid_from_ms END,
             valid_to_ms=excluded.valid_to_ms`, edge.id, edge.fromKey, edge.toKey, edge.relation, nextWeight, edge.sourceKind, Math.max(Number(existing?.last_seen_ms || 0), edge.lastSeenMs || nowMs), headValidFrom, headValidTo);
                const openEdgeVer = sql.get('SELECT * FROM kg_edge_versions WHERE edge_id = ? AND valid_to_ms IS NULL ORDER BY valid_from_ms DESC LIMIT 1', edge.id);
                if (!openEdgeVer) {
                    const vid = `edv-${createKgHash(`${edge.id}:${ts}:${nextWeight}`).slice(3)}-${makeUid('v').slice(-4)}`;
                    sql.run(`INSERT INTO kg_edge_versions (
              version_id, edge_id, from_key, to_key, relation, weight, source_kind, valid_from_ms, valid_to_ms
            ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`, vid, edge.id, edge.fromKey, edge.toKey, edge.relation, nextWeight, edge.sourceKind, ts, edge.validToMs ?? null);
                }
                else if (ts > Number(openEdgeVer.valid_from_ms)) {
                    const edgeChanged = Math.abs(nextWeight - Number(openEdgeVer.weight || 0)) >= 0.01 ||
                        edge.validToMs !== null;
                    if (edgeChanged) {
                        sql.run('UPDATE kg_edge_versions SET valid_to_ms = ? WHERE version_id = ?', ts, openEdgeVer.version_id);
                        const vid = `edv-${createKgHash(`${edge.id}:${ts}:${nextWeight}`).slice(3)}-${makeUid('v').slice(-4)}`;
                        sql.run(`INSERT INTO kg_edge_versions (
                version_id, edge_id, from_key, to_key, relation, weight, source_kind, valid_from_ms, valid_to_ms
              ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`, vid, edge.id, edge.fromKey, edge.toKey, edge.relation, nextWeight, edge.sourceKind, ts, edge.validToMs ?? null);
                    }
                }
                else if (ts === Number(openEdgeVer.valid_from_ms)) {
                    sql.run('UPDATE kg_edge_versions SET weight = ?, valid_to_ms = ? WHERE version_id = ?', nextWeight, edge.validToMs ?? openEdgeVer.valid_to_ms ?? null, openEdgeVer.version_id);
                }
                else {
                    const histTo = edge.validToMs ?? Number(openEdgeVer.valid_from_ms);
                    const vid = `edv-${createKgHash(`${edge.id}:${ts}:hist`).slice(3)}-${makeUid('v').slice(-4)}`;
                    sql.run(`INSERT INTO kg_edge_versions (
              version_id, edge_id, from_key, to_key, relation, weight, source_kind, valid_from_ms, valid_to_ms
            ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`, vid, edge.id, edge.fromKey, edge.toKey, edge.relation, edge.weight, edge.sourceKind, ts, histTo);
                }
                edgeUpserts += 1;
            }
            const resolvedExistingMemoryText = typeof existingMemoryText === 'string' && existingMemoryText.trim()
                ? existingMemoryText
                : typeof getExistingMemoryText === 'function'
                    ? String(getExistingMemoryText() || '')
                    : '';
            const useNemoriFilter = predictCalibrate !== false &&
                !bypassPredictCalibrate &&
                Array.isArray(episodes) &&
                episodes.length > 0;
            const nemoriBaselineEpisodes = useNemoriFilter
                ? sql.all("SELECT episode_id, source_kind, title, summary, gist_text, entity_keys_json, taint_status, outcome_tag, metric_value FROM kg_episodes WHERE taint_status = 'approved' ORDER BY occurred_at_ms DESC LIMIT 40")
                : [];
            for (const rawEp of Array.isArray(episodes) ? episodes : []) {
                const mergedEpInput = rawEp && typeof rawEp === 'object'
                    ? {
                        ...rawEp,
                        ...(runId && !rawEp.runId && !rawEp.authoredByRunId ? { runId } : {}),
                        ...(stepSeq && !rawEp.stepSeq && !rawEp.authoredByStepSeq ? { stepSeq } : {}),
                        ...(authorRole && !rawEp.authorRole ? { authorRole } : {}),
                        ...(stepEvidenceHash && !rawEp.stepEvidenceHash && !rawEp.evidenceHash ? { stepEvidenceHash } : {}),
                        ...(selfAuthored !== undefined && rawEp.selfAuthored === undefined ? { selfAuthored } : {}),
                    }
                    : rawEp;
                const ep = normalizeKgEpisode(mergedEpInput, nowMs);
                if (!ep)
                    continue;
                if (ep.provenanceRecord && 'privilegeEscalationAttempted' in ep.provenanceRecord && ep.provenanceRecord.privilegeEscalationAttempted)
                    escalationBlockedCount += 1;
                const existing = sql.get('SELECT episode_id, taint_status, tainted_reason, max_trust_role, vec_kind, vec_b1 FROM kg_episodes WHERE content_hash = ?', ep.contentHash);
                if (existing) {
                    const upgradeVec = Boolean(ep.vecB1 && ep.vecI8 && (!existing.vec_b1 ||
                        (ep.vecKind === 'dense' && existing.vec_kind !== 'dense')));
                    const nextTaintStatus = (existing.taint_status === 'quarantined' || ep.taintStatus === 'quarantined')
                        ? 'quarantined'
                        : 'approved';
                    const nextTaintedReason = nextTaintStatus === 'quarantined'
                        ? (existing.tainted_reason || ep.taintedReason || 'Quarantined by Agent libOS policy')
                        : '';
                    if (upgradeVec) {
                        sql.run(`UPDATE kg_episodes
               SET occurred_at_ms = ?, salience = MAX(salience, ?), taint_status = ?, tainted_reason = ?,
                   event_date_iso = ?, duration_ms = MAX(duration_ms, ?), outcome_tag = ?, metric_value = COALESCE(?, metric_value), gist_text = ?,
                   vec_b1 = ?, vec_i8 = ?, vec_scale = ?, vec_kind = ?, vec_dim = ?
               WHERE episode_id = ?`, ep.occurredAtMs, ep.salience, nextTaintStatus, nextTaintedReason, ep.eventDateIso, ep.durationMs, ep.outcomeTag, ep.metricValue, ep.gistText, ep.vecB1, ep.vecI8, ep.vecScale, ep.vecKind, ep.vecDim, existing.episode_id);
                    }
                    else {
                        sql.run(`UPDATE kg_episodes
               SET occurred_at_ms = ?, salience = MAX(salience, ?), taint_status = ?, tainted_reason = ?,
                   event_date_iso = ?, duration_ms = MAX(duration_ms, ?), outcome_tag = ?, metric_value = COALESCE(?, metric_value), gist_text = ?
               WHERE episode_id = ?`, ep.occurredAtMs, ep.salience, nextTaintStatus, nextTaintedReason, ep.eventDateIso, ep.durationMs, ep.outcomeTag, ep.metricValue, ep.gistText, existing.episode_id);
                    }
                    touchedEpisodeIds.push(String(existing.episode_id || ''));
                    continue;
                }
                if (useNemoriFilter &&
                    (nemoriBaselineEpisodes.length > 0 || resolvedExistingMemoryText.trim().length > 0) &&
                    rawEp?.pinned !== true &&
                    rawEp?.forcePersist !== true) {
                    const nemoriVerdict = evaluateNemoriPredictionError({
                        candidateEpisode: ep,
                        existingEpisodes: nemoriBaselineEpisodes,
                        existingMemoryText: resolvedExistingMemoryText,
                        minNoveltyThreshold: Number(minNoveltyThreshold) || 0.28,
                    });
                    if (!nemoriVerdict.shouldPersist) {
                        predictCalibrateSkippedCount += 1;
                        continue;
                    }
                }
                const id = ep.id || makeUid('ep');
                if (useNemoriFilter) {
                    nemoriBaselineEpisodes.unshift({
                        episode_id: id,
                        source_kind: ep.sourceKind,
                        title: ep.title,
                        summary: ep.summary,
                        gist_text: ep.gistText,
                        entity_keys_json: JSON.stringify(ep.entityKeys),
                        taint_status: ep.taintStatus,
                        outcome_tag: ep.outcomeTag,
                        metric_value: ep.metricValue,
                    });
                }
                sql.run(`INSERT INTO kg_episodes (
            episode_id, content_hash, source_kind, source_ref, title, summary,
            entity_keys_json, salience, taint_status, tainted_reason, occurred_at_ms,
            event_date_iso, duration_ms, outcome_tag, metric_value, gist_text,
            authored_by_run_id, authored_by_step_seq, author_role, trust_role, max_trust_role,
            self_authored, provenance_hash, evidence_hash, endorsed_by, endorsed_at, provenance_json,
            vec_b1, vec_i8, vec_scale, vec_kind, vec_dim
          ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`, id, ep.contentHash, ep.sourceKind, ep.sourceRef, ep.title, ep.summary, JSON.stringify(ep.entityKeys), ep.salience, ep.taintStatus, ep.taintedReason, ep.occurredAtMs, ep.eventDateIso, ep.durationMs, ep.outcomeTag, ep.metricValue, ep.gistText, ep.authoredByRunId, ep.authoredByStepSeq, ep.authorRole, ep.trustRole, ep.maxTrustRole, ep.selfAuthored ? 1 : 0, ep.provenanceHash, ep.evidenceHash, ep.endorsedBy, ep.endorsedAt, JSON.stringify(ep.provenanceRecord || {}), ep.vecB1, ep.vecI8, ep.vecScale, ep.vecKind, ep.vecDim);
                touchedEpisodeIds.push(id);
                episodeUpserts += 1;
                if (ep.taintStatus === 'quarantined')
                    quarantinedAdded += 1;
            }
            if (touchedEpisodeIds.length) {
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
                const edgeRows = sql.all('SELECT from_key, to_key, relation FROM kg_edges LIMIT 400');
                const rememEdges = edgeRows.map(ed => ({
                    fromKey: String(ed.from_key || ''),
                    toKey: String(ed.to_key || ''),
                    relation: String(ed.relation || ''),
                }));
                const dirtySources = new Set();
                for (const epId of touchedEpisodeIds) {
                    const row = sql.get('SELECT * FROM kg_episodes WHERE episode_id = ?', epId);
                    if (!row)
                        continue;
                    syncEpisodeRememArtifactsTx(row, { entityMap, edges: rememEdges });
                    if (isTigerReady()) {
                        const { dirtySourceIds } = tigerIndex.upsertNode(rowToTigerNode(row), { reconnect: true });
                        for (const sid of dirtySourceIds)
                            dirtySources.add(sid);
                    }
                }
                if (isTigerReady() && dirtySources.size) {
                    persistTigerEdgesForSources(Array.from(dirtySources));
                }
                rebuildCausalLinksTx({ nowMs });
            }
            const snapshotSeq = (entityUpserts > 0 || edgeUpserts > 0 || touchedEpisodeIds.length > 0)
                ? bumpSnapshotSeq(nowMs)
                : getSnapshotSeq();
            return {
                entityUpserts,
                edgeUpserts,
                episodeUpserts,
                quarantinedAdded,
                escalationBlockedCount,
                predictCalibrateSkippedCount,
                snapshotSeq,
            };
        });
    };
    const retireGraphFact = ({ entityKey = '', edgeId = '', validToMs = Date.now() } = {}) => {
        ensureSchema();
        return runKgMutationTx(() => {
            const parsedVt = Number(validToMs);
            const vt = Number.isFinite(parsedVt) ? Math.max(0, parsedVt) : Date.now();
            let retiredEntities = 0;
            let retiredEdges = 0;
            if (entityKey) {
                const cleanKey = String(entityKey).trim();
                const res = sql.run('UPDATE kg_entities SET valid_to_ms = ? WHERE entity_key = ?', vt, cleanKey);
                sql.run('UPDATE kg_entity_versions SET valid_to_ms = ? WHERE entity_key = ? AND valid_to_ms IS NULL AND valid_from_ms <= ?', vt, cleanKey, vt);
                retiredEntities += getSqlChanges(res);
            }
            if (edgeId) {
                const cleanId = String(edgeId).trim();
                const res = sql.run('UPDATE kg_edges SET valid_to_ms = ? WHERE edge_id = ?', vt, cleanId);
                sql.run('UPDATE kg_edge_versions SET valid_to_ms = ? WHERE edge_id = ? AND valid_to_ms IS NULL AND valid_from_ms <= ?', vt, cleanId, vt);
                retiredEdges += getSqlChanges(res);
            }
            const snapshotSeq = (retiredEntities > 0 || retiredEdges > 0)
                ? bumpSnapshotSeq(vt)
                : getSnapshotSeq();
            return { ok: retiredEntities > 0 || retiredEdges > 0, retiredEntities, retiredEdges, validToMs: vt, snapshotSeq };
        });
    };
    const getEntityHistory = ({ entityKey = '', edgeId = '', limit = 30 } = {}) => {
        ensureSchema();
        const maxRows = Math.max(1, Math.min(200, Number(limit) || 30));
        const entityVersions = entityKey
            ? sql.all('SELECT * FROM kg_entity_versions WHERE entity_key = ? ORDER BY valid_from_ms ASC LIMIT ?', String(entityKey).trim(), maxRows).map(v => ({
                versionId: String(v.version_id || ''),
                key: String(v.entity_key || ''),
                type: String(v.entity_type || ''),
                label: String(v.label || ''),
                summary: String(v.summary || ''),
                sourceKind: String(v.source_kind || ''),
                salience: Number(v.salience),
                mentionCount: Number(v.mention_count),
                validFromMs: Number(v.valid_from_ms),
                validToMs: v.valid_to_ms === null || v.valid_to_ms === undefined ? null : Number(v.valid_to_ms),
            }))
            : [];
        const edgeVersions = edgeId
            ? sql.all('SELECT * FROM kg_edge_versions WHERE edge_id = ? ORDER BY valid_from_ms ASC LIMIT ?', String(edgeId).trim(), maxRows).map(v => ({
                versionId: String(v.version_id || ''),
                edgeId: String(v.edge_id || ''),
                fromKey: String(v.from_key || ''),
                toKey: String(v.to_key || ''),
                relation: String(v.relation || ''),
                weight: Number(v.weight),
                sourceKind: String(v.source_kind || ''),
                validFromMs: Number(v.valid_from_ms),
                validToMs: v.valid_to_ms === null || v.valid_to_ms === undefined ? null : Number(v.valid_to_ms),
            }))
            : [];
        return { entityVersions, edgeVersions };
    };
    const updateEpisodeEmbedding = ({ episodeId = '', vec = null, vecKind = 'dense', nowMs = Date.now(), } = {}) => {
        ensureSchema();
        const id = String(episodeId || '').trim();
        if (!id)
            return { ok: false, error: 'episodeId is required' };
        const qv = quantizeEpisodeVec256(vec);
        if (!qv.vecB1 || !qv.vecI8)
            return { ok: false, error: 'Invalid embedding vector' };
        const kind = vecKind === 'local' ? 'local' : 'dense';
        return runKgMutationTx(() => {
            const existing = sql.get('SELECT episode_id FROM kg_episodes WHERE episode_id = ?', id);
            if (!existing)
                return { ok: false, error: 'Episode not found' };
            const ts = Number(nowMs) || Date.now();
            sql.run('UPDATE kg_episodes SET vec_b1 = ?, vec_i8 = ?, vec_scale = ?, vec_kind = ?, vec_dim = ?, occurred_at_ms = MAX(occurred_at_ms, ?) WHERE episode_id = ?', qv.vecB1, qv.vecI8, qv.vecScale, kind, qv.vecDim, ts, id);
            if (isTigerReady()) {
                const updatedRow = sql.get('SELECT * FROM kg_episodes WHERE episode_id = ?', id);
                if (updatedRow) {
                    const { dirtySourceIds } = tigerIndex.upsertNode(rowToTigerNode(updatedRow), { reconnect: true });
                    persistTigerEdgesForSources(dirtySourceIds);
                }
            }
            const snapshotSeq = bumpSnapshotSeq(ts);
            return { ok: true, episodeId: id, vecKind: kind, vecDim: qv.vecDim, snapshotSeq };
        });
    };
    const selectVersionedEntitiesForWindow = (temporalSpec) => {
        if (!temporalSpec?.hasFilter) {
            return sql.all('SELECT * FROM kg_entities ORDER BY salience DESC, last_seen_ms DESC LIMIT 120').map(r => ({
                key: String(r.entity_key || ''),
                type: String(r.entity_type || ''),
                label: String(r.label || ''),
                summary: String(r.summary || ''),
                sourceKind: String(r.source_kind || ''),
                salience: Number(r.salience),
                mentionCount: Number(r.mention_count),
                lastSeenMs: Number(r.last_seen_ms),
                validFromMs: Number(r.valid_from_ms || r.last_seen_ms || 0),
                validToMs: r.valid_to_ms === null || r.valid_to_ms === undefined ? null : Number(r.valid_to_ms),
            }));
        }
        const qs = temporalSpec.startMs || 0;
        const qe = temporalSpec.endMs;
        const rows = qe !== null && qe > 0
            ? sql.all(`SELECT * FROM kg_entity_versions
           WHERE valid_from_ms <= ?
             AND (valid_to_ms IS NULL OR valid_to_ms > ? OR (valid_from_ms = valid_to_ms AND valid_from_ms = ?))
           ORDER BY valid_from_ms DESC`, qe, qs, qs)
            : sql.all(`SELECT * FROM kg_entity_versions
           WHERE (valid_to_ms IS NULL OR valid_to_ms > ? OR (valid_from_ms = valid_to_ms AND valid_from_ms = ?))
           ORDER BY valid_from_ms DESC`, qs, qs);
        const byKey = new Map();
        for (const r of rows) {
            const vf = Number(r.valid_from_ms || 0);
            const vt = r.valid_to_ms === null || r.valid_to_ms === undefined ? null : Number(r.valid_to_ms);
            if (!intervalOverlapsWindow(vf, vt, qs, qe))
                continue;
            const entityKey = String(r.entity_key || '');
            const existing = byKey.get(entityKey);
            if (!existing) {
                byKey.set(entityKey, {
                    key: entityKey,
                    type: String(r.entity_type || ''),
                    label: String(r.label || ''),
                    summary: String(r.summary || ''),
                    sourceKind: String(r.source_kind || ''),
                    salience: Number(r.salience),
                    mentionCount: Number(r.mention_count),
                    lastSeenMs: vf,
                    validFromMs: vf,
                    validToMs: vt,
                    versionCount: 1,
                });
            }
            else {
                existing.versionCount = (existing.versionCount || 1) + 1;
            }
        }
        return Array.from(byKey.values());
    };
    const selectVersionedEdgesForWindow = (temporalSpec) => {
        if (!temporalSpec?.hasFilter) {
            return sql.all('SELECT * FROM kg_edges ORDER BY weight DESC, last_seen_ms DESC LIMIT 120').map(e => ({
                id: String(e.edge_id || ''),
                fromKey: String(e.from_key || ''),
                toKey: String(e.to_key || ''),
                relation: String(e.relation || ''),
                weight: Number(e.weight),
                sourceKind: String(e.source_kind || ''),
                lastSeenMs: Number(e.last_seen_ms),
                validFromMs: Number(e.valid_from_ms || e.last_seen_ms || 0),
                validToMs: e.valid_to_ms === null || e.valid_to_ms === undefined ? null : Number(e.valid_to_ms),
            }));
        }
        const qs = temporalSpec.startMs || 0;
        const qe = temporalSpec.endMs;
        const rows = qe !== null && qe > 0
            ? sql.all(`SELECT * FROM kg_edge_versions
           WHERE valid_from_ms <= ?
             AND (valid_to_ms IS NULL OR valid_to_ms > ? OR (valid_from_ms = valid_to_ms AND valid_from_ms = ?))
           ORDER BY valid_from_ms DESC`, qe, qs, qs)
            : sql.all(`SELECT * FROM kg_edge_versions
           WHERE (valid_to_ms IS NULL OR valid_to_ms > ? OR (valid_from_ms = valid_to_ms AND valid_from_ms = ?))
           ORDER BY valid_from_ms DESC`, qs, qs);
        const byId = new Map();
        for (const e of rows) {
            const vf = Number(e.valid_from_ms || 0);
            const vt = e.valid_to_ms === null || e.valid_to_ms === undefined ? null : Number(e.valid_to_ms);
            if (!intervalOverlapsWindow(vf, vt, qs, qe))
                continue;
            const edgeId = String(e.edge_id || '');
            if (!byId.has(edgeId)) {
                byId.set(edgeId, {
                    id: edgeId,
                    fromKey: String(e.from_key || ''),
                    toKey: String(e.to_key || ''),
                    relation: String(e.relation || ''),
                    weight: Number(e.weight),
                    sourceKind: String(e.source_kind || ''),
                    lastSeenMs: vf,
                    validFromMs: vf,
                    validToMs: vt,
                });
            }
        }
        return Array.from(byId.values());
    };
    const queryRelevantGraphContext = (opts = {}) => {
        const query = String(opts?.query ?? '');
        const topicScope = String(opts?.topicScope ?? '');
        const queryVec = opts?.queryVec;
        const sourceKind = String(opts?.sourceKind ?? 'all');
        const limitEntities = Number(opts?.limitEntities ?? 10);
        const limitEpisodes = Number(opts?.limitEpisodes ?? 10);
        const includeQuarantined = opts?.includeQuarantined === true;
        const b1PruneThreshold = Number(opts?.b1PruneThreshold ?? 0.08);
        const useGraphIndex = (opts?.useGraphIndex ?? 'auto');
        const tigerThreshold = Number(opts?.tigerThreshold ?? TIGER_GRAPH_ACTIVATE_THRESHOLD);
        const detectTemporalQuery = opts?.detectTemporalQuery !== false;
        const nowMs = Number(opts?.nowMs ?? Date.now());
        ensureSchema();
        return executeSqlReadSnapshot(sql, () => {
            const snapshotSeq = getSnapshotSeq();
            const temporalSpec = resolveTemporalQuerySpec(opts, nowMs);
            const queryText = cleanText(`${query} ${topicScope}`, 400);
            const tokens = queryText
                .toLowerCase()
                .split(/[^a-z0-9]+/)
                .filter((t) => t.length >= 2)
                .slice(0, 14);
            const rawEntities = selectVersionedEntitiesForWindow(temporalSpec);
            const scoredEntities = rawEntities
                .filter(e => sourceKind === 'all' || e.sourceKind === sourceKind)
                .map(r => {
                const hay = `${r.label} ${r.summary} ${r.type}`.toLowerCase();
                const hits = tokens.reduce((acc, tok) => acc + (hay.includes(tok) ? 1 : 0), 0);
                const score = Number(r.salience || 0.5) + hits * 0.35 + Math.min(0.25, (Number(r.mentionCount || 1) - 1) * 0.04);
                return {
                    ...r,
                    score,
                };
            })
                .sort((a, b) => (b.score || 0) - (a.score || 0) || b.lastSeenMs - a.lastSeenMs)
                .slice(0, limitEntities);
            const localQVec = queryText ? computeLocalEpisodeEmbedding256(queryText) : null;
            const localQB1 = localQVec ? packBinarySignWords(localQVec, { rotate: true, seed: RABITQ_ROT_SEED }) : null;
            const denseQVec = (queryVec && queryVec.length >= 16) ? normalizeUnit256(queryVec) : null;
            const denseQB1 = denseQVec ? packBinarySignWords(denseQVec, { rotate: true, seed: RABITQ_ROT_SEED }) : null;
            const topEntKeys = new Set(scoredEntities.slice(0, 6).map(e => e.key));
            const totalEpisodesCount = Number(sql.get(includeQuarantined
                ? 'SELECT COUNT(*) AS c FROM kg_episodes'
                : "SELECT COUNT(*) AS c FROM kg_episodes WHERE taint_status = 'approved'")?.c || 0);
            const shouldUseTiger = useGraphIndex === true ||
                (useGraphIndex !== false && totalEpisodesCount > tigerThreshold);
            let scoredEpisodes = [];
            let vectorSearchStats = {};
            if (shouldUseTiger && totalEpisodesCount > 0) {
                const idx = ensureTigerIndex();
                const tigerOut = idx.search({
                    localQVec,
                    localQB1,
                    denseQVec,
                    denseQB1,
                    startMs: temporalSpec.hasFilter ? temporalSpec.startMs : 0,
                    endMs: temporalSpec.hasFilter ? temporalSpec.endMs : null,
                    sourceKind,
                    includeQuarantined,
                    b1PruneThreshold,
                    queryTokens: tokens,
                    topEntKeys,
                    limit: limitEpisodes,
                    nowMs,
                });
                scoredEpisodes = tigerOut.results;
                vectorSearchStats = {
                    active: Boolean(localQVec || denseQVec),
                    denseQuery: Boolean(denseQVec),
                    candidates: tigerOut.stats.rangeCandidates,
                    ...tigerOut.stats,
                };
            }
            else {
                const whereClauses = [];
                const sqlParams = [];
                if (!includeQuarantined) {
                    whereClauses.push("taint_status = 'approved'");
                }
                if (sourceKind !== 'all') {
                    whereClauses.push('source_kind = ?');
                    sqlParams.push(sourceKind);
                }
                if (temporalSpec.hasFilter) {
                    if (temporalSpec.startMs > 0) {
                        whereClauses.push('occurred_at_ms >= ?');
                        sqlParams.push(temporalSpec.startMs);
                    }
                    if (temporalSpec.endMs !== null && temporalSpec.endMs > 0) {
                        whereClauses.push('occurred_at_ms <= ?');
                        sqlParams.push(temporalSpec.endMs);
                    }
                }
                const whereSql = whereClauses.length ? `WHERE ${whereClauses.join(' AND ')}` : '';
                const rawEpisodes = sql.all(`SELECT * FROM kg_episodes ${whereSql} ORDER BY occurred_at_ms DESC LIMIT ?`, ...sqlParams, temporalSpec.hasFilter ? 2000 : 240);
                let tierBRefined = 0;
                let prunedByB1 = 0;
                const refEndMs = (temporalSpec.hasFilter && temporalSpec.endMs) ? temporalSpec.endMs : nowMs;
                scoredEpisodes = rawEpisodes
                    .map((r) => {
                    const provCheck = verifyKgEpisodeRowProvenance(r);
                    if (!provCheck.ok && !includeQuarantined)
                        return null;
                    let entityKeys = [];
                    try {
                        entityKeys = JSON.parse(String(r.entity_keys_json || '[]'));
                    }
                    catch (_err) {
                        logSwallowed('knowledge-graph:queryEntityKeys', _err);
                    }
                    const hay = `${r.title} ${r.summary} ${entityKeys.join(' ')}`.toLowerCase();
                    const hits = tokens.reduce((acc, tok) => acc + (hay.includes(tok) ? 1 : 0), 0);
                    const rowKind = r.vec_kind === 'dense' ? 'dense' : 'local';
                    const epDim = Number(r.vec_dim || KG_EPISODE_VEC_DIM) || KG_EPISODE_VEC_DIM;
                    const activeQVec = rowKind === 'dense' ? denseQVec : localQVec;
                    const activeQB1 = rowKind === 'dense' ? denseQB1 : localQB1;
                    let b1Score = 0;
                    let vecScore = 0;
                    if (activeQVec && activeQB1) {
                        const epB1 = r.vec_b1 ? decodeBinarySignWords(String(r.vec_b1)) : null;
                        if (epB1) {
                            b1Score = binarySignCosEstimate(activeQB1, epB1, epDim);
                        }
                        const passTierA = hits > 0 || !epB1 || b1Score >= b1PruneThreshold;
                        if (passTierA && r.vec_i8 && Number(r.vec_scale) > 0) {
                            const epFloat = decodeInt8B64(String(r.vec_i8), Number(r.vec_scale));
                            vecScore = Math.max(0, dotFloat(activeQVec, epFloat));
                            tierBRefined += 1;
                        }
                        else if (!passTierA) {
                            prunedByB1 += 1;
                        }
                    }
                    const ageDays = Math.max(0, (refEndMs - Number(r.occurred_at_ms || refEndMs)) / 86_400_000);
                    const recencyBoost = 0.08 * Math.exp(-ageDays / 30);
                    const entOverlap = entityKeys.reduce((acc, k) => acc + (topEntKeys.has(k) ? 1 : 0), 0);
                    const score = Number(r.salience || 0.6) +
                        hits * 0.35 +
                        vecScore * 1.15 +
                        Math.min(0.24, entOverlap * 0.12) +
                        recencyBoost;
                    return {
                        id: String(r.episode_id || ''),
                        sourceKind: String(r.source_kind || ''),
                        sourceRef: String(r.source_ref || ''),
                        title: String(r.title || ''),
                        summary: String(r.summary || ''),
                        entityKeys,
                        salience: Number(r.salience),
                        taintStatus: !provCheck.ok ? 'quarantined' : String(r.taint_status || 'approved'),
                        taintedReason: !provCheck.ok
                            ? [r.tainted_reason, provCheck.reason].filter(Boolean).join('; ')
                            : String(r.tainted_reason || ''),
                        occurredAtMs: Number(r.occurred_at_ms),
                        authoredByRunId: String(r.authored_by_run_id || ''),
                        authoredByStepSeq: Number(r.authored_by_step_seq || 0),
                        authorRole: String(r.author_role || 'worker'),
                        trustRole: String(r.trust_role || 'standard_memory'),
                        maxTrustRole: String(r.max_trust_role || 'standard_memory'),
                        selfAuthored: Number(r.self_authored ?? 1) !== 0,
                        provenanceHash: String(r.provenance_hash || ''),
                        evidenceHash: String(r.evidence_hash || ''),
                        provenanceVerified: Boolean(provCheck.ok),
                        vecKind: rowKind,
                        b1Score: Number(b1Score.toFixed(4)),
                        vecScore: Number(vecScore.toFixed(4)),
                        score,
                    };
                })
                    .filter((ep) => Boolean(ep))
                    .sort((a, b) => (b.score || 0) - (a.score || 0) || b.occurredAtMs - a.occurredAtMs)
                    .slice(0, limitEpisodes);
                vectorSearchStats = {
                    active: Boolean(localQVec || denseQVec),
                    denseQuery: Boolean(denseQVec),
                    indexMode: 'linear_scan',
                    totalNodes: totalEpisodesCount,
                    candidates: rawEpisodes.length,
                    tierBRefined,
                    prunedByB1,
                };
            }
            const entKeys = new Set(scoredEntities.map(e => e.key));
            const rawEdges = selectVersionedEdgesForWindow(temporalSpec);
            const relatedEdges = rawEdges
                .filter(e => (entKeys.has(e.fromKey) || entKeys.has(e.toKey)) && (sourceKind === 'all' || e.sourceKind === sourceKind))
                .sort((a, b) => b.weight - a.weight || b.lastSeenMs - a.lastSeenMs)
                .slice(0, 12);
            const lines = [];
            if (temporalSpec.hasFilter) {
                lines.push(temporalSpec.mode === 'point_in_time'
                    ? `[Temporal Snapshot asOf=${new Date(temporalSpec.asOfMs).toISOString().slice(0, 16)}]`
                    : `[Temporal Window ${temporalSpec.startMs ? new Date(temporalSpec.startMs).toISOString().slice(0, 10) : '*'}..${temporalSpec.endMs ? new Date(temporalSpec.endMs).toISOString().slice(0, 10) : 'now'}]`);
            }
            if (scoredEntities.length) {
                lines.push('Entities: ' +
                    scoredEntities
                        .slice(0, 8)
                        .map(e => `[${e.type}] ${e.label}${e.summary ? ` (${e.summary.slice(0, 60)})` : ''}`)
                        .join(' · '));
            }
            if (scoredEpisodes.length) {
                for (const ep of scoredEpisodes.slice(0, 8)) {
                    lines.push(`- [${ep.sourceKind}] ${ep.summary}`);
                }
            }
            let temporalComparison = null;
            if (!temporalSpec.hasFilter && detectTemporalQuery !== false && query) {
                const cue = detectTemporalComparisonCue(query, nowMs);
                if (cue.isComparison) {
                    temporalComparison = compareGraphTimeWindows({
                        baselineWindow: cue.baselineWindow ?? undefined,
                        targetWindow: cue.targetWindow ?? undefined,
                        query,
                        topicScope,
                        sourceKind,
                        limit: Math.min(8, limitEntities),
                        nowMs,
                    });
                    if (temporalComparison?.comparisonSummary) {
                        lines.push(temporalComparison.comparisonSummary);
                    }
                }
            }
            let episodicTimeline = null;
            if (detectTemporalQuery !== false && query && totalEpisodesCount > 0) {
                const rememProfile = analyzeRememQuery(query, {
                    topicScope,
                    direction: typeof opts.direction === 'string' ? opts.direction : undefined,
                    multiHop: opts.multiHop === true,
                });
                if (rememProfile.shouldActivateMultiHop) {
                    episodicTimeline = queryEpisodicTimelineSync({
                        query,
                        topicScope,
                        entityKey: String(opts.entityKey || ''),
                        queryVec,
                        sourceKind,
                        startMs: temporalSpec.hasFilter ? temporalSpec.startMs : 0,
                        endMs: temporalSpec.hasFilter ? temporalSpec.endMs : null,
                        maxHops: Number(opts.maxHops || 4),
                        limitEpisodes: Math.min(12, Math.max(4, Number(limitEpisodes) || 10)),
                        direction: rememProfile.direction,
                        includeQuarantined,
                        nowMs,
                    });
                    if (episodicTimeline?.timeline?.length > 0 && episodicTimeline.contextText) {
                        lines.push(episodicTimeline.contextText);
                    }
                }
            }
            return {
                entities: scoredEntities,
                edges: relatedEdges,
                episodes: scoredEpisodes,
                contextText: lines.join('\n').slice(0, episodicTimeline ? 4200 : 3200),
                temporalSpec,
                snapshotSeq,
                ...(temporalComparison ? { temporalComparison } : {}),
                ...(episodicTimeline ? { episodicTimeline } : {}),
                vectorSearchStats,
            };
        });
    };
    const prepareRememSnapshotInputs = (opts = {}) => {
        const query = String(opts?.query ?? '');
        const topicScope = String(opts?.topicScope ?? '');
        const entityKey = String(opts?.entityKey ?? '');
        const queryVec = opts?.queryVec;
        const sourceKind = String(opts?.sourceKind ?? 'all');
        const maxHops = Number(opts?.maxHops ?? 4);
        const limitEpisodes = Number(opts?.limitEpisodes ?? 12);
        const direction = String(opts?.direction ?? 'both');
        const includeQuarantined = opts?.includeQuarantined === true;
        const nowMs = Number(opts?.nowMs ?? Date.now());
        ensureSchema();
        return executeSqlReadSnapshot(sql, () => {
            const snapshotSeq = getSnapshotSeq();
            const temporalSpec = resolveTemporalQuerySpec(opts, nowMs);
            const epClauses = [];
            const epParams = [];
            if (!includeQuarantined) {
                epClauses.push("taint_status = 'approved'");
            }
            if (sourceKind !== 'all') {
                epClauses.push('source_kind = ?');
                epParams.push(sourceKind);
            }
            if (temporalSpec.hasFilter) {
                if (temporalSpec.startMs > 0) {
                    epClauses.push('occurred_at_ms >= ?');
                    epParams.push(temporalSpec.startMs);
                }
                if (temporalSpec.endMs !== null && temporalSpec.endMs > 0) {
                    epClauses.push('occurred_at_ms <= ?');
                    epParams.push(temporalSpec.endMs);
                }
            }
            const epWhere = epClauses.length ? `WHERE ${epClauses.join(' AND ')}` : '';
            const epCap = 500;
            const rawEpRowsAll = sql.all(`SELECT * FROM kg_episodes ${epWhere} ORDER BY occurred_at_ms DESC LIMIT ${epCap + 1}`, ...epParams);
            const episodesTruncated = rawEpRowsAll.length > epCap;
            const rawEpRows = episodesTruncated ? rawEpRowsAll.slice(0, epCap) : rawEpRowsAll;
            const denseQVec = (queryVec && queryVec.length >= 16) ? normalizeUnit256(queryVec) : null;
            const localQVec = query ? computeLocalEpisodeEmbedding256(`${query} ${topicScope}`) : null;
            const episodes = rawEpRows.map(r => {
                const provCheck = verifyKgEpisodeRowProvenance(r);
                let entityKeys = [];
                try {
                    entityKeys = JSON.parse(String(r.entity_keys_json || '[]'));
                }
                catch (_err) {
                    logSwallowed('knowledge-graph:rememEntityKeys', _err);
                }
                let vecScore = 0;
                const rowKind = r.vec_kind === 'dense' ? 'dense' : 'local';
                const activeQVec = rowKind === 'dense' ? denseQVec : localQVec;
                if (activeQVec && r.vec_i8 && Number(r.vec_scale) > 0) {
                    const epFloat = decodeInt8B64(String(r.vec_i8), Number(r.vec_scale));
                    vecScore = Math.max(0, dotFloat(activeQVec, epFloat));
                }
                return {
                    id: String(r.episode_id || ''),
                    sourceKind: String(r.source_kind || ''),
                    sourceRef: String(r.source_ref || ''),
                    title: String(r.title || ''),
                    summary: String(r.summary || ''),
                    entityKeys,
                    salience: Number(r.salience || 0.7),
                    taintStatus: !provCheck.ok ? 'quarantined' : String(r.taint_status || 'approved'),
                    provenanceVerified: Boolean(provCheck.ok),
                    occurredAtMs: Number(r.occurred_at_ms || 0),
                    eventDateIso: String(r.event_date_iso || ''),
                    durationMs: Number(r.duration_ms || 0),
                    outcomeTag: String(r.outcome_tag || ''),
                    metricValue: r.metric_value === null || r.metric_value === undefined ? null : Number(r.metric_value),
                    gistText: String(r.gist_text || ''),
                    vecScore,
                };
            });
            const entCap = 250;
            const rawEntityRows = sql.all(`SELECT entity_key, entity_type, label, summary, salience FROM kg_entities ORDER BY salience DESC LIMIT ${entCap + 1}`);
            const entitiesTruncated = rawEntityRows.length > entCap;
            const entities = (entitiesTruncated ? rawEntityRows.slice(0, entCap) : rawEntityRows).map(e => ({
                key: String(e.entity_key || ''),
                type: String(e.entity_type || ''),
                label: String(e.label || ''),
                summary: String(e.summary || ''),
                salience: Number(e.salience || 0.65),
            }));
            const factCap = 1200;
            const factRowsAll = sql.all(includeQuarantined
                ? `SELECT * FROM kg_facts ORDER BY occurred_at_ms ASC LIMIT ${factCap + 1}`
                : `SELECT * FROM kg_facts WHERE taint_status = 'approved' ORDER BY occurred_at_ms ASC LIMIT ${factCap + 1}`);
            const factsTruncated = factRowsAll.length > factCap;
            const factRows = factsTruncated ? factRowsAll.slice(0, factCap) : factRowsAll;
            const facts = factRows.map(f => ({
                id: String(f.fact_id || ''),
                episodeId: String(f.episode_id || ''),
                subjectKey: String(f.subject_key || ''),
                subjectLabel: String(f.subject_label || ''),
                predicate: String(f.predicate || ''),
                objectKey: String(f.object_key || ''),
                objectLabel: String(f.object_label || ''),
                factText: String(f.fact_text || ''),
                occurredAtMs: Number(f.occurred_at_ms || 0),
                durationMs: Number(f.duration_ms || 0),
                outcomeTag: String(f.outcome_tag || 'NEUTRAL'),
                metricValue: f.metric_value === null || f.metric_value === undefined ? null : Number(f.metric_value),
                confidence: Number(f.confidence || 0.85),
                taintStatus: String(f.taint_status || 'approved'),
            }));
            const linkCap = 1600;
            const linkRowsAll = sql.all(`SELECT * FROM kg_causal_links ORDER BY delta_ms ASC LIMIT ${linkCap + 1}`);
            const causalLinksTruncated = linkRowsAll.length > linkCap;
            const linkRows = causalLinksTruncated ? linkRowsAll.slice(0, linkCap) : linkRowsAll;
            const causalLinks = linkRows.map(l => {
                let sharedEntities = [];
                try {
                    sharedEntities = JSON.parse(String(l.shared_entities_json || '[]'));
                }
                catch (_err) {
                    logSwallowed('knowledge-graph:rememSharedEntities', _err);
                }
                return {
                    linkId: String(l.link_id || ''),
                    fromEpisodeId: String(l.from_episode_id || ''),
                    toEpisodeId: String(l.to_episode_id || ''),
                    relation: String(l.relation || ''),
                    weight: Number(l.weight || 1.0),
                    deltaMs: Number(l.delta_ms || 0),
                    deltaDays: Number(l.delta_days || 0),
                    sharedEntities,
                    rationale: String(l.rationale || ''),
                };
            });
            return {
                snapshotSeq,
                temporalSpec,
                truncated: {
                    episodes: episodesTruncated,
                    entities: entitiesTruncated,
                    facts: factsTruncated,
                    causalLinks: causalLinksTruncated,
                    any: episodesTruncated || entitiesTruncated || factsTruncated || causalLinksTruncated,
                },
                retrievalOpts: {
                    query,
                    topicScope,
                    entityKey,
                    episodes,
                    entities,
                    facts,
                    causalLinks,
                    startMs: temporalSpec.hasFilter ? temporalSpec.startMs : 0,
                    endMs: temporalSpec.hasFilter ? temporalSpec.endMs : null,
                    maxHops,
                    limitEpisodes,
                    direction,
                    includeQuarantined,
                    nowMs,
                },
            };
        });
    };
    const queryEpisodicTimelineSync = (opts = {}) => {
        const { snapshotSeq, temporalSpec, retrievalOpts } = prepareRememSnapshotInputs(opts);
        const out = traverseRememGraphSync(retrievalOpts);
        return { ...out, snapshotSeq, temporalSpec };
    };
    const queryEpisodicTimeline = async (opts = {}) => {
        const { snapshotSeq, temporalSpec, retrievalOpts } = prepareRememSnapshotInputs(opts);
        const out = await runRememAgenticRetriever({
            ...retrievalOpts,
            agenticStepFn: typeof opts?.agenticStepFn === 'function' ? opts.agenticStepFn : null,
        });
        return { ...out, snapshotSeq, temporalSpec };
    };
    const getEpisodeFactsAndLinks = ({ episodeId = '', includeQuarantined = false, limit = 50, } = {}) => {
        ensureSchema();
        const id = String(episodeId || '').trim();
        if (!id)
            return { ok: false, error: 'episodeId is required' };
        return executeSqlReadSnapshot(sql, () => {
            const row = sql.get('SELECT * FROM kg_episodes WHERE episode_id = ?', id);
            if (!row)
                return { ok: false, error: 'Episode not found' };
            const prov = verifyKgEpisodeRowProvenance(row);
            const isQuarantined = !prov.ok || row.taint_status === 'quarantined';
            if (isQuarantined && !includeQuarantined) {
                return { ok: false, quarantined: true, error: 'Episode is quarantined under SeQureDB/Agent libOS policy' };
            }
            const cap = Math.max(1, Math.min(200, Number(limit) || 50));
            const facts = sql.all('SELECT * FROM kg_facts WHERE episode_id = ? ORDER BY confidence DESC LIMIT ?', id, cap).map(f => ({
                id: String(f.fact_id || ''),
                episodeId: String(f.episode_id || ''),
                subjectKey: String(f.subject_key || ''),
                subjectLabel: String(f.subject_label || ''),
                predicate: String(f.predicate || ''),
                objectKey: String(f.object_key || ''),
                objectLabel: String(f.object_label || ''),
                factText: String(f.fact_text || ''),
                occurredAtMs: Number(f.occurred_at_ms || 0),
                durationMs: Number(f.duration_ms || 0),
                outcomeTag: String(f.outcome_tag || 'NEUTRAL'),
                metricValue: f.metric_value === null || f.metric_value === undefined ? null : Number(f.metric_value),
                confidence: Number(f.confidence || 0.85),
                taintStatus: String(f.taint_status || 'approved'),
            }));
            const outgoingLinks = sql.all('SELECT * FROM kg_causal_links WHERE from_episode_id = ? ORDER BY weight DESC LIMIT ?', id, cap);
            const incomingLinks = sql.all('SELECT * FROM kg_causal_links WHERE to_episode_id = ? ORDER BY weight DESC LIMIT ?', id, cap);
            return {
                ok: true,
                episode: {
                    id: row.episode_id,
                    title: row.title || '',
                    summary: row.summary || '',
                    occurredAtMs: Number(row.occurred_at_ms || 0),
                    eventDateIso: row.event_date_iso || '',
                    durationMs: Number(row.duration_ms || 0),
                    outcomeTag: row.outcome_tag || 'NEUTRAL',
                    metricValue: row.metric_value === null || row.metric_value === undefined ? null : Number(row.metric_value),
                    gistText: row.gist_text || buildTimeAwareEpisodeGist(row).gistText,
                    taintStatus: isQuarantined ? 'quarantined' : 'approved',
                },
                facts,
                outgoingLinks,
                incomingLinks,
            };
        });
    };
    const compareGraphTimeWindows = ({ baselineWindow = {}, targetWindow = {}, query = '', topicScope = '', sourceKind = 'all', entityTypes = null, limit = 10, nowMs = Date.now(), } = {}) => {
        ensureSchema();
        return executeSqlReadSnapshot(sql, () => {
            const snapshotSeq = getSnapshotSeq();
            const baseSpec = resolveTemporalQuerySpec(baselineWindow, nowMs);
            const targetSpec = resolveTemporalQuerySpec(targetWindow, nowMs);
            const allowedTypes = Array.isArray(entityTypes) && entityTypes.length
                ? new Set(entityTypes.map(t => String(t).toLowerCase()))
                : null;
            const collectWindowStats = (spec) => {
                const ctx = queryRelevantGraphContext({
                    ...spec,
                    query,
                    topicScope,
                    sourceKind,
                    limitEntities: 60,
                    limitEpisodes: 80,
                    detectTemporalQuery: false,
                    nowMs,
                });
                const epFilterClauses = ["taint_status = 'approved'"];
                const epParams = [];
                if (sourceKind !== 'all') {
                    epFilterClauses.push('source_kind = ?');
                    epParams.push(sourceKind);
                }
                if (spec.startMs > 0) {
                    epFilterClauses.push('occurred_at_ms >= ?');
                    epParams.push(spec.startMs);
                }
                if (spec.endMs !== null && spec.endMs > 0) {
                    epFilterClauses.push('occurred_at_ms <= ?');
                    epParams.push(spec.endMs);
                }
                const allWindowEps = sql.all(`SELECT episode_id, entity_keys_json, salience, summary, occurred_at_ms FROM kg_episodes WHERE ${epFilterClauses.join(' AND ')}`, ...epParams);
                const map = new Map();
                for (const ent of ctx.entities) {
                    if (allowedTypes && !allowedTypes.has(String(ent.type).toLowerCase()))
                        continue;
                    map.set(ent.key, {
                        key: ent.key,
                        type: ent.type,
                        label: ent.label,
                        summary: ent.summary,
                        salience: Number(ent.salience || 0),
                        versionMentions: Number(ent.mentionCount || 1),
                        episodeCount: 0,
                        scoreSum: 0,
                    });
                }
                for (const ep of allWindowEps) {
                    let eKeys = [];
                    try {
                        eKeys = JSON.parse(String(ep.entity_keys_json || '[]'));
                    }
                    catch (_err) {
                        logSwallowed('knowledge-graph:windowEntityKeys', _err);
                    }
                    for (const k of eKeys) {
                        let rec = map.get(k);
                        if (!rec) {
                            const head = sql.get('SELECT entity_key, entity_type, label, summary, salience FROM kg_entities WHERE entity_key = ?', k);
                            if (!head)
                                continue;
                            if (allowedTypes && !allowedTypes.has(String(head.entity_type).toLowerCase()))
                                continue;
                            rec = {
                                key: String(head.entity_key || ''),
                                type: String(head.entity_type || ''),
                                label: String(head.label || ''),
                                summary: String(head.summary || ''),
                                salience: Number(head.salience || 0.6),
                                versionMentions: 0,
                                episodeCount: 0,
                                scoreSum: 0,
                            };
                            map.set(k, rec);
                        }
                        rec.episodeCount += 1;
                        rec.scoreSum += Number(ep.salience || 0.7);
                    }
                }
                return { ctx, statsMap: map, episodeTotal: allWindowEps.length };
            };
            const base = collectWindowStats(baseSpec);
            const target = collectWindowStats(targetSpec);
            const allKeys = new Set([...base.statsMap.keys(), ...target.statsMap.keys()]);
            const spiked = [];
            const resolved = [];
            const persisted = [];
            for (const key of allKeys) {
                const b = base.statsMap.get(key);
                const t = target.statsMap.get(key);
                const baseActivity = b ? (b.episodeCount > 0 ? b.episodeCount : b.versionMentions) : 0;
                const targetActivity = t ? (t.episodeCount > 0 ? t.episodeCount : t.versionMentions) : 0;
                const baseSalience = b ? b.salience : 0;
                const targetSalience = t ? t.salience : 0;
                const deltaActivity = targetActivity - baseActivity;
                const spikeRatio = Number(((targetActivity + 0.5) / (baseActivity + 0.5)).toFixed(2));
                const meta = (t || b);
                const entry = {
                    key,
                    type: meta.type,
                    label: meta.label,
                    summary: meta.summary,
                    baselineCount: baseActivity,
                    targetCount: targetActivity,
                    deltaCount: deltaActivity,
                    spikeRatio,
                    baselineSalience: Number(baseSalience.toFixed(3)),
                    targetSalience: Number(targetSalience.toFixed(3)),
                };
                if (targetActivity > baseActivity || (targetActivity === baseActivity && targetSalience > baseSalience + 0.05 && targetActivity > 0)) {
                    spiked.push(entry);
                }
                else if (baseActivity > 0 && targetActivity === 0) {
                    resolved.push(entry);
                }
                else if (targetActivity > 0) {
                    persisted.push(entry);
                }
            }
            spiked.sort((a, b) => b.deltaCount - a.deltaCount || b.spikeRatio - a.spikeRatio || b.targetSalience - a.targetSalience);
            resolved.sort((a, b) => b.baselineCount - a.baselineCount || b.baselineSalience - a.baselineSalience);
            persisted.sort((a, b) => b.targetCount - a.targetCount);
            const summaryLines = [];
            if (spiked.length) {
                summaryLines.push(`Temporal Spike (${baseSpec.label || 'baseline'} -> ${targetSpec.label || 'target'}): ` +
                    spiked.slice(0, 5).map((s) => `[${s.type}] ${s.label} (${s.baselineCount} -> ${s.targetCount})`).join(' · '));
            }
            if (resolved.length) {
                summaryLines.push(`Resolved/Inactive in target: ` +
                    resolved.slice(0, 4).map((r) => `[${r.type}] ${r.label} (${r.baselineCount} -> 0)`).join(' · '));
            }
            return {
                snapshotSeq,
                baseline: {
                    temporalSpec: baseSpec,
                    episodeTotal: base.episodeTotal,
                    topEpisodes: base.ctx.episodes.slice(0, limit),
                    entities: base.ctx.entities.slice(0, limit),
                },
                target: {
                    temporalSpec: targetSpec,
                    episodeTotal: target.episodeTotal,
                    topEpisodes: target.ctx.episodes.slice(0, limit),
                    entities: target.ctx.entities.slice(0, limit),
                },
                spiked: spiked.slice(0, limit),
                resolved: resolved.slice(0, limit),
                persisted: persisted.slice(0, limit),
                comparisonSummary: summaryLines.join('\n'),
            };
        });
    };
    const listGraphSnapshot = (opts = {}) => {
        const sourceKind = String(opts?.sourceKind ?? 'all');
        const taintStatus = String(opts?.taintStatus ?? 'all');
        const query = String(opts?.query ?? '');
        const limit = Number(opts?.limit ?? 50);
        const nowMs = Number(opts?.nowMs ?? Date.now());
        ensureSchema();
        return executeSqlReadSnapshot(sql, () => {
            const snapshotSeq = getSnapshotSeq();
            const temporalSpec = resolveTemporalQuerySpec(opts, nowMs);
            const q = cleanText(query, 80).toLowerCase();
            const filterText = (str = '') => !q || String(str).toLowerCase().includes(q);
            const escapeLike = (s) => s.replace(/[\\%_]/g, '\\$&');
            const likePat = q ? `%${escapeLike(q)}%` : '';
            const entCap = 200;
            const edgeCap = 200;
            const epCap = 250;
            let allEntities;
            let entitiesTruncated = false;
            if (temporalSpec.hasFilter) {
                const filteredEnts = selectVersionedEntitiesForWindow(temporalSpec)
                    .filter(e => (sourceKind === 'all' || e.sourceKind === sourceKind) && filterText(`${e.label} ${e.summary} ${e.type}`))
                    .sort((a, b) => b.salience - a.salience || b.lastSeenMs - a.lastSeenMs);
                entitiesTruncated = filteredEnts.length > entCap;
                allEntities = filteredEnts.slice(0, entCap);
            }
            else {
                const entClauses = [];
                const entParams = [];
                if (sourceKind !== 'all') {
                    entClauses.push('source_kind = ?');
                    entParams.push(sourceKind);
                }
                if (q) {
                    entClauses.push("(LOWER(label) LIKE ? ESCAPE '\\' OR LOWER(summary) LIKE ? ESCAPE '\\' OR LOWER(entity_type) LIKE ? ESCAPE '\\')");
                    entParams.push(likePat, likePat, likePat);
                }
                const entWhere = entClauses.length ? `WHERE ${entClauses.join(' AND ')}` : '';
                const entRows = sql.all(`SELECT * FROM kg_entities ${entWhere} ORDER BY salience DESC, last_seen_ms DESC LIMIT ${entCap + 1}`, ...entParams);
                entitiesTruncated = entRows.length > entCap;
                allEntities = (entitiesTruncated ? entRows.slice(0, entCap) : entRows).map(e => ({
                    key: String(e.entity_key || ''),
                    type: String(e.entity_type || ''),
                    label: String(e.label || ''),
                    summary: String(e.summary || ''),
                    sourceKind: String(e.source_kind || ''),
                    salience: Number(e.salience),
                    mentionCount: Number(e.mention_count),
                    lastSeenMs: Number(e.last_seen_ms),
                    validFromMs: Number(e.valid_from_ms || e.last_seen_ms || 0),
                    validToMs: e.valid_to_ms === null || e.valid_to_ms === undefined ? null : Number(e.valid_to_ms),
                }));
            }
            let allEdges;
            let edgesTruncated = false;
            if (temporalSpec.hasFilter) {
                const filteredEdges = selectVersionedEdgesForWindow(temporalSpec)
                    .filter(ed => sourceKind === 'all' || ed.sourceKind === sourceKind)
                    .sort((a, b) => b.weight - a.weight || b.lastSeenMs - a.lastSeenMs);
                edgesTruncated = filteredEdges.length > edgeCap;
                allEdges = filteredEdges.slice(0, edgeCap);
            }
            else {
                const edgeClauses = [];
                const edgeParams = [];
                if (sourceKind !== 'all') {
                    edgeClauses.push('source_kind = ?');
                    edgeParams.push(sourceKind);
                }
                const edgeWhere = edgeClauses.length ? `WHERE ${edgeClauses.join(' AND ')}` : '';
                const edgeRows = sql.all(`SELECT * FROM kg_edges ${edgeWhere} ORDER BY weight DESC, last_seen_ms DESC LIMIT ${edgeCap + 1}`, ...edgeParams);
                edgesTruncated = edgeRows.length > edgeCap;
                allEdges = (edgesTruncated ? edgeRows.slice(0, edgeCap) : edgeRows).map(ed => ({
                    id: String(ed.edge_id || ''),
                    fromKey: String(ed.from_key || ''),
                    toKey: String(ed.to_key || ''),
                    relation: String(ed.relation || ''),
                    weight: Number(ed.weight),
                    sourceKind: String(ed.source_kind || ''),
                    lastSeenMs: Number(ed.last_seen_ms),
                    validFromMs: Number(ed.valid_from_ms || ed.last_seen_ms || 0),
                    validToMs: ed.valid_to_ms === null || ed.valid_to_ms === undefined ? null : Number(ed.valid_to_ms),
                }));
            }
            const epClauses = [];
            const epParams = [];
            if (temporalSpec.hasFilter) {
                if (temporalSpec.startMs > 0) {
                    epClauses.push('occurred_at_ms >= ?');
                    epParams.push(temporalSpec.startMs);
                }
                if (temporalSpec.endMs !== null && temporalSpec.endMs > 0) {
                    epClauses.push('occurred_at_ms <= ?');
                    epParams.push(temporalSpec.endMs);
                }
            }
            if (sourceKind !== 'all') {
                epClauses.push('source_kind = ?');
                epParams.push(sourceKind);
            }
            if (taintStatus !== 'all') {
                epClauses.push('taint_status = ?');
                epParams.push(taintStatus);
            }
            if (q) {
                epClauses.push("(LOWER(title) LIKE ? ESCAPE '\\' OR LOWER(summary) LIKE ? ESCAPE '\\' OR LOWER(source_ref) LIKE ? ESCAPE '\\')");
                epParams.push(likePat, likePat, likePat);
            }
            const epWhere = epClauses.length ? `WHERE ${epClauses.join(' AND ')}` : '';
            const epRowsAll = sql.all(`SELECT * FROM kg_episodes ${epWhere} ORDER BY occurred_at_ms DESC LIMIT ${epCap + 1}`, ...epParams);
            const episodesTruncated = epRowsAll.length > epCap;
            const allEpisodes = episodesTruncated ? epRowsAll.slice(0, epCap) : epRowsAll;
            const bySource = {};
            let quarantinedCount = 0;
            let vectorizedCount = 0;
            for (const ep of allEpisodes) {
                const sk = String(ep.source_kind || 'chat');
                bySource[sk] = (bySource[sk] || 0) + 1;
                if (ep.taint_status === 'quarantined')
                    quarantinedCount += 1;
                if (ep.vec_b1 && ep.vec_i8)
                    vectorizedCount += 1;
            }
            const entities = allEntities
                .filter(e => (sourceKind === 'all' || e.sourceKind === sourceKind) && filterText(`${e.label} ${e.summary} ${e.type}`))
                .slice(0, limit);
            const episodes = allEpisodes
                .filter(ep => {
                if (sourceKind !== 'all' && ep.source_kind !== sourceKind)
                    return false;
                if (taintStatus !== 'all' && ep.taint_status !== taintStatus)
                    return false;
                return filterText(`${ep.title} ${ep.summary} ${ep.source_ref}`);
            })
                .slice(0, limit)
                .map(ep => {
                let entityKeys = [];
                try {
                    entityKeys = JSON.parse(String(ep.entity_keys_json || '[]'));
                }
                catch (_err) {
                    logSwallowed('knowledge-graph:snapshotEntityKeys', _err);
                }
                const provCheck = verifyKgEpisodeRowProvenance(ep);
                return {
                    id: String(ep.episode_id || ''),
                    sourceKind: String(ep.source_kind || ''),
                    sourceRef: String(ep.source_ref || ''),
                    title: String(ep.title || ''),
                    summary: String(ep.summary || ''),
                    entityKeys,
                    salience: Number(ep.salience),
                    taintStatus: !provCheck.ok ? 'quarantined' : String(ep.taint_status || 'approved'),
                    taintedReason: !provCheck.ok
                        ? [ep.tainted_reason, provCheck.reason].filter(Boolean).join('; ')
                        : String(ep.tainted_reason || ''),
                    occurredAtMs: Number(ep.occurred_at_ms),
                    authoredByRunId: String(ep.authored_by_run_id || ''),
                    authoredByStepSeq: Number(ep.authored_by_step_seq || 0),
                    authorRole: String(ep.author_role || 'worker'),
                    trustRole: String(ep.trust_role || 'standard_memory'),
                    maxTrustRole: String(ep.max_trust_role || 'standard_memory'),
                    selfAuthored: Number(ep.self_authored ?? 1) !== 0,
                    provenanceHash: String(ep.provenance_hash || ''),
                    evidenceHash: String(ep.evidence_hash || ''),
                    endorsedBy: String(ep.endorsed_by || ''),
                    endorsedAt: String(ep.endorsed_at || ''),
                    provenanceVerified: Boolean(provCheck.ok),
                    vecKind: String(ep.vec_kind || 'local'),
                };
            });
            const edges = allEdges
                .filter(ed => sourceKind === 'all' || ed.sourceKind === sourceKind)
                .slice(0, limit);
            const entityVersionCount = Number(sql.get('SELECT COUNT(*) AS c FROM kg_entity_versions')?.c || 0);
            const edgeVersionCount = Number(sql.get('SELECT COUNT(*) AS c FROM kg_edge_versions')?.c || 0);
            const tigerEdgeCount = Number(sql.get('SELECT COUNT(*) AS c FROM kg_tiger_edges')?.c || 0);
            const factCount = Number(sql.get('SELECT COUNT(*) AS c FROM kg_facts')?.c || 0);
            const causalLinkCount = Number(sql.get('SELECT COUNT(*) AS c FROM kg_causal_links')?.c || 0);
            const truncated = {
                entities: entitiesTruncated,
                edges: edgesTruncated,
                episodes: episodesTruncated,
                any: entitiesTruncated || edgesTruncated || episodesTruncated,
            };
            return {
                snapshotSeq,
                entities,
                edges,
                episodes,
                temporalSpec,
                truncated,
                stats: {
                    entityCount: allEntities.length,
                    edgeCount: allEdges.length,
                    episodeCount: allEpisodes.length,
                    quarantinedCount,
                    vectorizedCount,
                    entityVersionCount,
                    edgeVersionCount,
                    tigerEdgeCount,
                    factCount,
                    causalLinkCount,
                    bySource,
                    truncated: truncated.any,
                },
            };
        });
    };
    const iterateGraphSnapshot = (opts = {}) => {
        const kind = String(opts?.kind ?? 'episodes');
        const sourceKind = String(opts?.sourceKind ?? 'all');
        const taintStatus = String(opts?.taintStatus ?? 'all');
        const query = String(opts?.query ?? '');
        const limit = Number(opts?.limit ?? Infinity);
        const reverse = opts?.reverse === true;
        const nowMs = Number(opts?.nowMs ?? Date.now());
        ensureSchema();
        const snap = listGraphSnapshot({
            ...opts,
            sourceKind,
            taintStatus,
            query,
            limit: Number.isFinite(limit) ? Math.max(1, Math.min(1000, limit)) : 500,
            nowMs,
        });
        const cleanKind = kind.toLowerCase();
        let records = [];
        if (cleanKind === 'entities') {
            records = snap.entities;
        }
        else if (cleanKind === 'edges') {
            records = snap.edges;
        }
        else if (cleanKind === 'all') {
            records = [
                ...snap.entities.map(item => ({ recordKind: 'entity', ...item })),
                ...snap.edges.map(item => ({ recordKind: 'edge', ...item })),
                ...snap.episodes.map(item => ({ recordKind: 'episode', ...item })),
            ];
        }
        else {
            records = snap.episodes;
        }
        const it = createSnapshotIterator(records, { snapshotSeq: snap.snapshotSeq, reverse });
        return {
            ...it,
            kind: cleanKind,
            [Symbol.iterator]() {
                return this;
            },
        };
    };
    const resolveQuarantinedEpisode = ({ episodeId = '', action = 'approve', endorsedBy = '', endorsementId = '', } = {}) => {
        ensureSchema();
        const id = String(episodeId || '').trim();
        if (!id)
            return { ok: false, error: 'episodeId is required' };
        return runKgMutationTx(() => {
            const existing = sql.get('SELECT * FROM kg_episodes WHERE episode_id = ?', id);
            if (!existing)
                return { ok: false, error: 'Episode not found' };
            if (action === 'discard') {
                sql.run('DELETE FROM kg_episodes WHERE episode_id = ?', id);
                sql.run('DELETE FROM kg_facts WHERE episode_id = ?', id);
                sql.run('DELETE FROM kg_causal_links WHERE from_episode_id = ? OR to_episode_id = ?', id, id);
                sql.run('DELETE FROM kg_tiger_edges WHERE source_id = ? OR target_id = ?', id, id);
                if (isTigerReady()) {
                    const dirty = tigerIndex.removeNode(id);
                    if (dirty && typeof dirty !== 'boolean') {
                        persistTigerEdgesForSources(dirty);
                    }
                }
                rebuildCausalLinksTx();
                const snapshotSeq = bumpSnapshotSeq();
                return { ok: true, action: 'discard', episodeId: id, snapshotSeq };
            }
            const preCheck = verifyKgEpisodeRowProvenance(existing);
            if (preCheck.tampered) {
                return {
                    ok: false,
                    tampered: true,
                    error: preCheck.reason || 'Episode content or provenance hash was tampered; refusing endorsement.',
                };
            }
            let baseRecord = null;
            try {
                baseRecord = existing.provenance_json && existing.provenance_json !== '{}'
                    ? normalizeArtifactProvenanceRecord(JSON.parse(String(existing.provenance_json)))
                    : null;
            }
            catch (_err) {
                logSwallowed('knowledge-graph:endorseProvenanceJson', _err);
                baseRecord = null;
            }
            if (!baseRecord) {
                baseRecord = normalizeArtifactProvenanceRecord(bindMemoryProvenanceSync({
                    memoryKind: 'kg_episode',
                    memoryKey: String(existing.episode_id || id),
                    summary: String(existing.summary || ''),
                    runId: String(existing.authored_by_run_id || ''),
                    stepSeq: Number(existing.authored_by_step_seq || 0),
                    authorRole: normalizeTrustRole(String(existing.author_role || 'worker'), 'worker'),
                    selfAuthored: Number(existing.self_authored ?? 1) !== 0,
                    tainted: existing.taint_status === 'quarantined',
                    stepEvidenceHash: String(existing.evidence_hash || ''),
                }));
            }
            const { provenance: endorsedRec } = endorseLibOsArtifact(baseRecord, {
                endorsementId: endorsementId || `kg_endorse_${id}_${Date.now().toString(36)}`,
                endorsedBy: endorsedBy || 'workspace_member',
            });
            if (!endorsedRec) {
                throw new Error(`Failed to endorse provenance for KG episode "${id}".`);
            }
            sql.run(`UPDATE kg_episodes
         SET taint_status = 'approved',
             tainted_reason = '',
             trust_role = ?,
             max_trust_role = ?,
             endorsed_by = ?,
             endorsed_at = ?,
             provenance_hash = ?,
             provenance_json = ?
         WHERE episode_id = ?`, endorsedRec.trustRole, endorsedRec.maxTrustRole, endorsedRec.endorsedBy, endorsedRec.endorsedAt, endorsedRec.provenanceHash, JSON.stringify(endorsedRec), id);
            sql.run("UPDATE kg_facts SET taint_status = 'approved' WHERE episode_id = ?", id);
            const updated = sql.get('SELECT * FROM kg_episodes WHERE episode_id = ?', id);
            if (updated) {
                syncEpisodeRememArtifactsTx(updated);
                if (isTigerReady()) {
                    const { dirtySourceIds } = tigerIndex.upsertNode(rowToTigerNode(updated), { reconnect: true });
                    persistTigerEdgesForSources(dirtySourceIds);
                }
            }
            rebuildCausalLinksTx();
            const snapshotSeq = bumpSnapshotSeq();
            return {
                ok: true,
                action: 'approve',
                episodeId: id,
                taintStatus: 'approved',
                summary: existing.summary,
                sourceKind: existing.source_kind,
                trustRole: endorsedRec.trustRole,
                provenanceHash: endorsedRec.provenanceHash,
                endorsed: true,
                endorsedBy: endorsedRec.endorsedBy,
                endorsedAt: endorsedRec.endorsedAt,
                snapshotSeq,
                episode: {
                    id,
                    episodeId: id,
                    taintStatus: 'approved',
                    trustRole: endorsedRec.trustRole,
                    provenanceHash: endorsedRec.provenanceHash,
                    endorsed: true,
                    endorsedBy: endorsedRec.endorsedBy,
                    endorsedAt: endorsedRec.endorsedAt,
                },
            };
        });
    };
    const projectMemorySummary = ({ existingMemory = '', maxChars = 6000 } = {}) => {
        ensureSchema();
        return executeSqlReadSnapshot(sql, () => {
            const manualLines = String(existingMemory || '')
                .replace(/\r\n/g, '\n')
                .split('\n')
                .map((l) => l.trimEnd())
                .filter((l) => l.trim().length > 0);
            const seen = new Set(manualLines.map((l) => l.replace(/^[-*•]\s*/, '').trim().toLowerCase()));
            const approvedEpisodes = sql.all("SELECT * FROM kg_episodes WHERE taint_status = 'approved' ORDER BY salience DESC, occurred_at_ms DESC LIMIT 40");
            const out = [...manualLines];
            for (const ep of approvedEpisodes) {
                if (!verifyKgEpisodeRowProvenance(ep).ok)
                    continue;
                const line = `[${ep.source_kind}] ${ep.summary}`.replace(/\s+/g, ' ').trim();
                const norm = line.toLowerCase();
                if (!line || seen.has(norm))
                    continue;
                seen.add(norm);
                out.push(`- ${line}`);
                if (out.join('\n').length >= maxChars)
                    break;
            }
            while (out.join('\n').length > maxChars && out.length > 1) {
                out.shift();
            }
            return out.join('\n').slice(0, maxChars);
        });
    };
    const pruneOldRecords = ({ maxSnapshots = 600, maxEpisodes = 500, maxEntities = 400 } = {}) => {
        ensureSchema();
        return runKgMutationTx(() => {
            sql.run('DELETE FROM source_state_snapshots WHERE source_key NOT IN (SELECT source_key FROM source_state_snapshots ORDER BY last_seen_ms DESC LIMIT ?)', maxSnapshots);
            sql.run('DELETE FROM kg_episodes WHERE episode_id NOT IN (SELECT episode_id FROM kg_episodes ORDER BY occurred_at_ms DESC LIMIT ?)', maxEpisodes);
            sql.run('DELETE FROM kg_entities WHERE entity_key NOT IN (SELECT entity_key FROM kg_entities ORDER BY salience DESC, last_seen_ms DESC LIMIT ?)', maxEntities);
            sql.run('DELETE FROM kg_entity_versions WHERE entity_key NOT IN (SELECT entity_key FROM kg_entities)');
            sql.run('DELETE FROM kg_edge_versions WHERE edge_id NOT IN (SELECT edge_id FROM kg_edges)');
            sql.run('DELETE FROM kg_facts WHERE episode_id NOT IN (SELECT episode_id FROM kg_episodes)');
            sql.run('DELETE FROM kg_causal_links WHERE from_episode_id NOT IN (SELECT episode_id FROM kg_episodes) OR to_episode_id NOT IN (SELECT episode_id FROM kg_episodes)');
            sql.run('DELETE FROM kg_tiger_edges WHERE source_id NOT IN (SELECT episode_id FROM kg_episodes) OR target_id NOT IN (SELECT episode_id FROM kg_episodes)');
            if (isTigerReady()) {
                resetTigerIndex();
            }
            const snapshotSeq = bumpSnapshotSeq();
            return { ok: true, snapshotSeq };
        });
    };
    const runSleepMaintenance = ({ nowMs = Date.now(), existingMemory = '', maxActiveEpisodes = 400, maxSnapshots = 600, maxEntities = 400, minUtility = 0.22, halfLifeDays = 21, gracePeriodDays = 7, maxChars = 6000, } = {}) => {
        ensureSchema();
        return runKgMutationTx(() => {
            const allRows = sql.all('SELECT * FROM kg_episodes ORDER BY occurred_at_ms DESC');
            const forgetPlan = planProactMemForgetting({
                episodes: allRows,
                nowMs,
                maxActiveEpisodes,
                minUtility,
                halfLifeDays,
                gracePeriodDays,
            });
            const forgetSet = new Set(forgetPlan.forgetIds);
            for (const fid of forgetPlan.forgetIds) {
                sql.run('DELETE FROM kg_episodes WHERE episode_id = ?', fid);
            }
            if (forgetPlan.forgetIds.length > 0) {
                sql.run('DELETE FROM kg_facts WHERE episode_id NOT IN (SELECT episode_id FROM kg_episodes)');
                sql.run('DELETE FROM kg_causal_links WHERE from_episode_id NOT IN (SELECT episode_id FROM kg_episodes) OR to_episode_id NOT IN (SELECT episode_id FROM kg_episodes)');
                sql.run('DELETE FROM kg_tiger_edges WHERE source_id NOT IN (SELECT episode_id FROM kg_episodes) OR target_id NOT IN (SELECT episode_id FROM kg_episodes)');
                if (isTigerReady()) {
                    resetTigerIndex();
                }
            }
            sql.run('DELETE FROM source_state_snapshots WHERE source_key NOT IN (SELECT source_key FROM source_state_snapshots ORDER BY last_seen_ms DESC LIMIT ?)', Math.max(50, Number(maxSnapshots) || 600));
            sql.run('DELETE FROM kg_entities WHERE entity_key NOT IN (SELECT entity_key FROM kg_entities ORDER BY salience DESC, last_seen_ms DESC LIMIT ?)', Math.max(50, Number(maxEntities) || 400));
            sql.run('DELETE FROM kg_entity_versions WHERE entity_key NOT IN (SELECT entity_key FROM kg_entities)');
            sql.run('DELETE FROM kg_edge_versions WHERE edge_id NOT IN (SELECT edge_id FROM kg_edges)');
            const remainingForLightMem = allRows.filter(ep => {
                if (forgetSet.has(String(ep.episode_id || '')))
                    return false;
                if (String(ep.taint_status || '').toLowerCase() === 'quarantined')
                    return true; // passed into consolidateLightMemSleepCycle so excludedQuarantinedCount tracks it accurately, strictly omitted from text
                return verifyKgEpisodeRowProvenance(ep).ok;
            });
            const lightMem = consolidateLightMemSleepCycle({
                episodes: remainingForLightMem,
                existingMemory,
                nowMs,
                maxChars,
            });
            const snapshotSeq = bumpSnapshotSeq(nowMs);
            return {
                ok: true,
                consolidatedMemory: lightMem.summaryText,
                lightMem,
                forgottenCount: forgetPlan.forgetIds.length,
                retainedCount: forgetPlan.keepIds.length,
                forgetIds: forgetPlan.forgetIds,
                snapshotSeq,
            };
        });
    };
    return {
        ensureSchema,
        ensureTigerIndex,
        getSnapshotSeq,
        computeAndRecordSourceDiff,
        upsertGraphUpdates,
        retireGraphFact,
        getEntityHistory,
        updateEpisodeEmbedding,
        indexEpisodicGistsAndFacts,
        getEpisodeFactsAndLinks,
        queryEpisodicTimelineSync,
        queryEpisodicTimeline,
        queryRelevantGraphContext,
        compareGraphTimeWindows,
        listGraphSnapshot,
        iterateGraphSnapshot,
        resolveQuarantinedEpisode,
        projectMemorySummary,
        pruneOldRecords,
        runSleepMaintenance,
    };
}
//# sourceMappingURL=knowledge-graph.js.map