import { DEFAULT_OUTBOX_LIMIT, DEFAULT_PREWARM_POLICY, DEFAULT_QUOTA_POLICY, buildApprovalPushPayload, buildVapidAuthHeader, computeNextRoutineRunMs, createPushActionToken, encryptWebPushPayload, generateVapidKeyPair, mergePrewarmCacheEntries, normalizeOutboxItem, normalizePrewarmCacheEntries, normalizeQuotaLog, recordQuotaEventToLog, selectPrewarmedEvidenceForQuery, summarizeQuotaUsage, verifyPushActionToken, } from '../duet-core.js';
import { createKnowledgeGraphStore, } from '../../data/knowledge-graph.js';
import { filterMemoryEntriesWithNemori, } from '../../data/remem-episodic.js';
import { createSqlFeavlDocRevisionStore, } from '../../data/hashrope.js';
import { createSqlAeroSketchStore, } from '../../data/aerosketch.js';
import { createSqlCavSkipListStore, } from '../../data/cav-skiplist.js';
import { makeThreadUid, normalizeMemoryEntries, } from '../../studio/project-helpers.js';
import { HARD_BLOCK_CATEGORIES, appendStandingRuleAuditEntry, evaluateStandingRules, normalizeStandingRule, normalizeStandingRuleAuditLog, summarizeStandingRulesMetrics, validateStandingRuleCandidate, } from '../../security/standing-rules.js';
import { DEFAULT_DOMAIN_PACK_ID, getBuiltInDomainPack, isBuiltInDomainPackId, mergeDomainPacksRegistry, parseDomainPackImport, validateDomainPackCandidate, } from '../../studio/domain-packs.js';
import { WORKSPACE_TOKEN_VAULT_META_KEY, DEFAULT_AUTO_DIGEST_STALE_MS, createEdgeVaultSlice, } from "./edge-vaults.js";
import { createEdgeRoutinesSharesSlice } from "./edge-routines-shares.js";
import { logSwallowed } from '../../error-log.js';
export { WORKSPACE_TOKEN_VAULT_META_KEY, DEFAULT_AUTO_DIGEST_STALE_MS };
export function createEdgeStateCore({ sql, getEnv = () => ({}), fetchImpl = (...args) => globalThis.fetch(...args), waitUntil = null, quotaPolicy = null, emitBroadcast = () => { }, makeUid = makeThreadUid, getSigningSecret = () => '', getSealKey = null, fallbackSealKeys = [], loadExtraVaultEncAsync = null, saveExtraVaultEncAsync = null, readScheduleDigestTimestampMs = null, saveScheduleDigestDoc = null, getWeakRadar = null, onDomainPacksMerged = null, onFollowupChanged = null, onScheduleMutated = null, onNotificationCreated = null, reverseStandingRuleAuditInSnapshot = false, dispatchFollowupTurn = null, hasGeminiKeys = () => false, autoDigestStaleMs = DEFAULT_AUTO_DIGEST_STALE_MS, } = {}) {
    if (!sql || typeof sql.all !== 'function' || typeof sql.get !== 'function' || typeof sql.run !== 'function') {
        throw new Error('createEdgeStateCore requires a valid sql adapter');
    }
    const kgStore = createKnowledgeGraphStore({
        sql,
        makeUid,
        getExistingMemoryText: () => getMeta('projectMemory', ''),
    });
    const docHistory = createSqlFeavlDocRevisionStore({ sql });
    const aeroSketch = createSqlAeroSketchStore({ sql });
    const cavIndex = createSqlCavSkipListStore({ sql });
    const scheduleBg = (promise) => {
        if (typeof waitUntil === 'function' && promise && typeof promise.then === 'function') {
            try {
                waitUntil(promise);
            }
            catch (_err) {
                logSwallowed('edge-state:L134', _err);
            }
        }
    };
    const readEnv = (name) => {
        const env = getEnv() || {};
        return env[name];
    };
    const getMeta = (key, fallback = '') => {
        const row = sql.get('SELECT value FROM workspace_meta WHERE key = ?', key);
        return row ? String(row.value) : fallback;
    };
    const setMeta = (key, value, nowIso = new Date().toISOString()) => {
        sql.run('INSERT INTO workspace_meta (key, value, updated_at) VALUES (?, ?, ?) ON CONFLICT(key) DO UPDATE SET value=excluded.value, updated_at=excluded.updated_at', key, String(value ?? ''), nowIso);
    };
    const getRevision = () => Number(getMeta('revision', '0')) || 0;
    const bumpRevision = (nowIso = new Date().toISOString()) => {
        const runBump = () => {
            const next = getRevision() + 1;
            setMeta('revision', String(next), nowIso);
            setMeta('updatedAt', nowIso, nowIso);
            return next;
        };
        return typeof sql.transaction === 'function' ? sql.transaction(runBump) : runBump();
    };
    let lastUserActivityMemMs = 0;
    let lastUserActivityPersistMs = 0;
    const getLastUserActivityMs = () => {
        if (lastUserActivityMemMs > 0)
            return lastUserActivityMemMs;
        const stored = Number(getMeta('lastUserActivityMs', '0')) || 0;
        if (stored > 0)
            lastUserActivityMemMs = stored;
        return lastUserActivityMemMs;
    };
    const recordUserActivity = (nowMs = Date.now(), _source = 'interactive') => {
        const raw = Number(nowMs);
        const ts = Number.isFinite(raw) ? Math.max(0, Math.trunc(raw)) : Date.now();
        if (ts > lastUserActivityMemMs) {
            lastUserActivityMemMs = ts;
        }
        if (ts - lastUserActivityPersistMs >= 5_000) {
            lastUserActivityPersistMs = ts;
            try {
                setMeta('lastUserActivityMs', String(lastUserActivityMemMs), new Date(ts).toISOString());
            }
            catch (_err) {
                logSwallowed('edge-state:L185', _err);
            }
        }
        return lastUserActivityMemMs;
    };
    const getPrewarmBriefRecord = () => {
        try {
            const raw = getMeta('prewarmedMorningBriefJson', '');
            if (!raw)
                return null;
            const parsed = JSON.parse(raw);
            return parsed && typeof parsed === 'object' ? parsed : null;
        }
        catch (_err) {
            logSwallowed('edge-state:L196', _err);
            return null;
        }
    };
    const getPrewarmedMorningBrief = (focusSlot = 'all', { maxAgeMs = DEFAULT_PREWARM_POLICY.briefCacheTtlMs, nowMs = Date.now(), packId = '' } = {}) => {
        const rec = getPrewarmBriefRecord();
        if (!rec?.brief || !Number.isFinite(Number(rec.warmedAtMs)) || Number(rec.warmedAtMs) <= 0)
            return null;
        const safeNow = Number.isFinite(Number(nowMs)) ? Number(nowMs) : Date.now();
        const cleanFocus = String(focusSlot || 'all').trim().toLowerCase() || 'all';
        const recFocus = String(rec.focusSlot || 'all').trim().toLowerCase() || 'all';
        if (recFocus !== 'all' && recFocus !== cleanFocus)
            return null;
        if (cleanFocus !== 'all' && recFocus !== cleanFocus)
            return null;
        const reqPack = String(packId || '').trim().toLowerCase() || DEFAULT_DOMAIN_PACK_ID;
        const recPack = String(rec.packId || '').trim().toLowerCase() || DEFAULT_DOMAIN_PACK_ID;
        if (recPack !== reqPack)
            return null;
        const ageMs = Math.max(0, safeNow - Number(rec.warmedAtMs));
        if (ageMs > Math.max(1000, Number(maxAgeMs) || DEFAULT_PREWARM_POLICY.briefCacheTtlMs)) {
            return null;
        }
        return {
            brief: rec.brief,
            warmedAtMs: Number(rec.warmedAtMs),
            ageMs,
            prewarmed: true,
            source: String(rec.source || 'idle_prewarm'),
            packId: String(rec.packId || ''),
            focusSlot: recFocus,
            verified: rec.verified !== false,
        };
    };
    const savePrewarmedMorningBrief = ({ brief, focusSlot = 'all', packId = '', warmedAtMs = Date.now(), source = 'idle_prewarm', } = {}) => {
        if (!brief || typeof brief !== 'object')
            return null;
        const rawTs = Number(warmedAtMs);
        const ts = Number.isFinite(rawTs) && rawTs > 0 ? Math.trunc(rawTs) : Date.now();
        const record = {
            focusSlot: String(focusSlot || 'all').trim().toLowerCase() || 'all',
            packId: String(packId || '').trim(),
            warmedAtMs: ts,
            source: String(source || 'idle_prewarm').slice(0, 48),
            verified: true,
            brief,
        };
        setMeta('prewarmedMorningBriefJson', JSON.stringify(record), new Date(ts).toISOString());
        return record;
    };
    const getPrewarmState = (nowMs = Date.now()) => {
        const safeNow = Number.isFinite(Number(nowMs)) ? Number(nowMs) : Date.now();
        let raw = {};
        try {
            raw = JSON.parse(getMeta('prewarmEvidenceStateJson', '{}') || '{}') || {};
        }
        catch (_err) {
            logSwallowed('edge-state:getPrewarmState', _err);
            raw = {};
        }
        const entries = normalizePrewarmCacheEntries(Array.isArray(raw.entries) ? raw.entries : [], safeNow, DEFAULT_PREWARM_POLICY.maxCacheEntries, DEFAULT_PREWARM_POLICY.evidenceTtlMs);
        const hits = Math.max(0, Number(raw?.stats?.cacheHits ?? raw?.stats?.hits ?? 0) || 0);
        const misses = Math.max(0, Number(raw?.stats?.cacheMisses ?? raw?.stats?.misses ?? 0) || 0);
        return {
            entries,
            entriesByKey: Object.fromEntries(entries.map(e => [e.candidateKey, e])),
            stats: {
                lastRunAtMs: Math.max(0, Number(raw?.stats?.lastRunAtMs || 0) || 0),
                lastDecision: String(raw?.stats?.lastDecision || 'idle'),
                lastReason: String(raw?.stats?.lastReason || ''),
                budgetTier: String(raw?.stats?.budgetTier || 'nominal'),
                warmedCount: Math.max(0, Number(raw?.stats?.warmedCount || 0) || 0),
                lastAcquiredKeys: Array.isArray(raw?.stats?.lastAcquiredKeys) ? raw.stats.lastAcquiredKeys : [],
                hits,
                cacheHits: hits,
                misses,
                cacheMisses: misses,
                briefHits: Math.max(0, Number(raw?.stats?.briefHits || 0) || 0),
                briefMisses: Math.max(0, Number(raw?.stats?.briefMisses || 0) || 0),
                budgetSkipped: Math.max(0, Number(raw?.stats?.budgetSkipped || 0) || 0),
            },
        };
    };
    const savePrewarmState = ({ entries, statsPatch, baseState, skipMerge = false } = {}, nowMs = Date.now()) => {
        const safeNow = Number.isFinite(Number(nowMs)) ? Number(nowMs) : Date.now();
        const cur = baseState ?? getPrewarmState(safeNow);
        const nextEntries = Array.isArray(entries)
            ? (skipMerge
                ? entries
                : mergePrewarmCacheEntries([], entries, safeNow, DEFAULT_PREWARM_POLICY.maxCacheEntries, DEFAULT_PREWARM_POLICY.evidenceTtlMs))
            : cur.entries;
        const nextState = {
            entries: nextEntries,
            stats: {
                ...cur.stats,
                ...(statsPatch || {}),
            },
        };
        setMeta('prewarmEvidenceStateJson', JSON.stringify(nextState), new Date(safeNow).toISOString());
        return nextState;
    };
    const recordPrewarmCacheHit = (matchedKeys = [], kind = 'query', nowMs = Date.now()) => {
        const safeNow = Number.isFinite(Number(nowMs)) ? Number(nowMs) : Date.now();
        const cur = getPrewarmState(safeNow);
        const keySet = new Set((Array.isArray(matchedKeys) ? matchedKeys : []).map(k => String(k || '')).filter(Boolean));
        const s = { ...cur.stats };
        if (kind === 'morning_brief') {
            s.briefHits = Number(s.briefHits || 0) + 1;
            s.hits = Number(s.hits || 0) + 1;
            s.cacheHits = Number(s.cacheHits || 0) + 1;
        }
        else if (kind === 'morning_brief_miss') {
            s.briefMisses = Number(s.briefMisses || 0) + 1;
            s.misses = Number(s.misses || 0) + 1;
            s.cacheMisses = Number(s.cacheMisses || 0) + 1;
        }
        else if (keySet.size > 0) {
            s.hits = Number(s.hits || 0) + 1;
            s.cacheHits = Number(s.cacheHits || 0) + 1;
        }
        else {
            s.misses = Number(s.misses || 0) + 1;
            s.cacheMisses = Number(s.cacheMisses || 0) + 1;
        }
        const updatedEntries = keySet.size > 0
            ? cur.entries.map(e => keySet.has(e.candidateKey)
                ? { ...e, hitCount: Number(e.hitCount || 0) + 1, lastHitAtMs: safeNow }
                : e)
            : cur.entries;
        return savePrewarmState({ entries: updatedEntries, statsPatch: s, baseState: cur, skipMerge: true }, safeNow);
    };
    const invalidatePrewarmCaches = (reason = 'mutation', nowMs = Date.now()) => {
        const safeNow = Number.isFinite(Number(nowMs)) ? Number(nowMs) : Date.now();
        const nowIso = new Date(safeNow).toISOString();
        setMeta('prewarmedMorningBriefJson', '', nowIso);
        try {
            savePrewarmState({
                entries: [],
                statsPatch: {
                    lastDecision: 'invalidated',
                    lastReason: String(reason || 'mutation').slice(0, 80),
                },
            }, safeNow);
        }
        catch (_err) {
            logSwallowed('edge-state:invalidatePrewarmCaches', _err);
        }
    };
    const selectPrewarmedEvidence = ({ queryText = '', topicScope = '', nowMs = Date.now(), maxItems = 3 } = {}) => {
        const st = getPrewarmState(nowMs);
        const briefRec = getPrewarmBriefRecord();
        return selectPrewarmedEvidenceForQuery({
            queryText,
            topicScope,
            cacheEntries: st.entries,
            briefCache: briefRec,
            nowMs,
            maxItems,
        });
    };
    const resolveQuotaPolicy = () => {
        const dynamic = typeof quotaPolicy === 'function' ? quotaPolicy() : quotaPolicy;
        return {
            ...DEFAULT_QUOTA_POLICY,
            ...(dynamic && typeof dynamic === 'object' ? dynamic : {}),
        };
    };
    const getQuotaLog = () => {
        try {
            return normalizeQuotaLog(JSON.parse(getMeta('quotaLogJson', '[]')));
        }
        catch (_err) {
            logSwallowed('edge-state:L362', _err);
            return [];
        }
    };
    const getQuotaSummary = (nowMs = Date.now()) => summarizeQuotaUsage(getQuotaLog(), resolveQuotaPolicy(), nowMs);
    const recordQuotaUsage = (evt = {}, nowMs = Date.now()) => {
        const nextLog = recordQuotaEventToLog(getQuotaLog(), evt, nowMs);
        setMeta('quotaLogJson', JSON.stringify(nextLog), new Date(nowMs).toISOString());
        const summary = summarizeQuotaUsage(nextLog, resolveQuotaPolicy(), nowMs);
        try {
            aeroSketch.record({
                tsMs: nowMs,
                quotaPressure: Number(summary?.peakRatio ?? 0),
                budgetUtil: Number(summary?.pct24hTotal ?? 0),
                source: `quota:${String(evt?.kind || 'interactive')}`,
                topic: String(evt?.role || '').slice(0, 40),
            }, { streamKey: 'global', tsMs: nowMs });
        }
        catch (_err) {
            logSwallowed('edge-state:L385', _err);
        }
        return summary;
    };
    const getMemoryEntries = () => {
        try {
            return normalizeMemoryEntries(JSON.parse(getMeta('memoryEntriesJson', '[]')), 80);
        }
        catch (_err) {
            logSwallowed('edge-state:L392', _err);
            return [];
        }
    };
    const saveMemoryEntries = (entries, nowIso = new Date().toISOString()) => {
        const normalized = normalizeMemoryEntries(entries, 80);
        setMeta('memoryEntriesJson', JSON.stringify(normalized), nowIso);
        return normalized;
    };
    const runMemorySleepConsolidation = ({ nowMs = Date.now(), maxActiveEpisodes = 400, minUtility = 0.22, minNoveltyThreshold = 0.22, } = {}) => {
        const nowIso = new Date(nowMs).toISOString();
        const existingMem = getMeta('projectMemory', '');
        const kgSleep = kgStore.runSleepMaintenance({
            nowMs,
            existingMemory: existingMem,
            maxActiveEpisodes,
            minUtility,
        });
        if (kgSleep?.consolidatedMemory && kgSleep.consolidatedMemory !== existingMem) {
            setMeta('projectMemory', kgSleep.consolidatedMemory, nowIso);
        }
        // Run Nemori prediction-error dedupe + ProactMem utility forgetting across stored memory entries
        const curEntries = getMemoryEntries();
        const entryFilter = filterMemoryEntriesWithNemori({
            existingEntries: curEntries,
            minNoveltyThreshold,
            maxActiveEntries: 80,
            minUtility: Math.min(0.2, Number(minUtility) || 0.2),
            nowMs,
        });
        if (entryFilter.prunedEntriesCount > 0) {
            saveMemoryEntries(entryFilter.keptEntries, nowIso);
        }
        // Compact old processed/ignored ingested event logs beyond retention window
        let prunedEventsCount = 0;
        let prunedRunEventsCount = 0;
        let prunedRunStepsCount = 0;
        let prunedRunArtifactsCount = 0;
        let prunedDocRevisionsCount = 0;
        const runPrune = () => {
            try {
                const cutoffMs = nowMs - 14 * 86_400_000;
                const keepEvRows = sql.all('SELECT id FROM ingested_events WHERE id IS NOT NULL ORDER BY ingested_at_ms DESC LIMIT 200');
                const keepEvIds = keepEvRows
                    .map((r) => String(r?.id || ''))
                    .filter(Boolean);
                const evDel = keepEvIds.length > 0
                    ? sql.run(`DELETE FROM ingested_events
               WHERE ingested_at_ms < ?
                 AND decision IN ('ignore', 'outbox_only', 'completed', 'abstained', 'silent')
                 AND (id IS NULL OR id NOT IN (${keepEvIds.map(() => '?').join(',')}))`, cutoffMs, ...keepEvIds)
                    : sql.run(`DELETE FROM ingested_events
               WHERE ingested_at_ms < ?
                 AND decision IN ('ignore', 'outbox_only', 'completed', 'abstained', 'silent')`, cutoffMs);
                prunedEventsCount = Number(evDel?.changes || 0);
            }
            catch (_err) {
                logSwallowed('edge-state:sleep:events', _err);
            }
            try {
                const runCutoffMs = nowMs - 30 * 86_400_000;
                const keepRows = sql.all('SELECT run_id FROM agent_runs WHERE run_id IS NOT NULL ORDER BY updated_at_ms DESC LIMIT 60');
                const keepIds = new Set(keepRows.map((r) => String(r?.run_id || '')).filter(Boolean));
                const candidateRows = sql.all(`SELECT run_id FROM agent_runs
           WHERE status NOT IN ('running','queued','waiting_approval','paused_resumable','paused_browser_takeover')
             AND updated_at_ms > 0 AND updated_at_ms < ?`, runCutoffMs);
                const staleIds = candidateRows
                    .map((r) => String(r?.run_id || ''))
                    .filter(id => id && !keepIds.has(id));
                const CHUNK = 200;
                for (let i = 0; i < staleIds.length; i += CHUNK) {
                    const batch = staleIds.slice(i, i + CHUNK);
                    const ph = batch.map(() => '?').join(',');
                    prunedRunEventsCount += Number(sql.run(`DELETE FROM agent_run_events WHERE run_id IN (${ph})`, ...batch)?.changes || 0);
                    prunedRunStepsCount += Number(sql.run(`DELETE FROM agent_run_steps WHERE run_id IN (${ph})`, ...batch)?.changes || 0);
                    prunedRunArtifactsCount += Number(sql.run(`DELETE FROM run_artifacts WHERE run_id IN (${ph})`, ...batch)?.changes || 0);
                    sql.run(`DELETE FROM agent_runs WHERE run_id IN (${ph})`, ...batch);
                }
            }
            catch (_err) {
                logSwallowed('edge-state:L472:runs', _err);
            }
            try {
                const revDel = sql.run(`DELETE FROM workspace_doc_revisions
           WHERE rowid IN (
             SELECT rid FROM (
               SELECT rowid AS rid,
                      ROW_NUMBER() OVER (PARTITION BY doc_key ORDER BY version DESC, rowid DESC) AS rn
               FROM workspace_doc_revisions
             )
             WHERE rn > 20
           )`);
                prunedDocRevisionsCount = Number(revDel?.changes || 0);
            }
            catch (_err) {
                logSwallowed('edge-state:L472:revs', _err);
            }
        };
        if (typeof sql.transaction === 'function') {
            try {
                sql.transaction(runPrune);
            }
            catch (_err) {
                logSwallowed('edge-state:runMemorySleepConsolidation:tx', _err);
            }
        }
        else {
            runPrune();
        }
        const finalProjectMemory = getMeta('projectMemory', '');
        return {
            ok: true,
            projectMemory: finalProjectMemory,
            projectMemoryLength: finalProjectMemory.length,
            forgottenEpisodesCount: Number(kgSleep?.forgottenCount || 0),
            retainedEpisodesCount: Number(kgSleep?.retainedCount || 0),
            prunedMemoryEntriesCount: entryFilter.prunedEntriesCount,
            nemoriSkippedEntriesCount: entryFilter.nemoriSkippedCount,
            forgottenMemoryEntriesCount: entryFilter.forgottenEntriesCount,
            prunedIngestedEventsCount: prunedEventsCount,
            prunedRunEventsCount,
            prunedRunStepsCount,
            prunedRunArtifactsCount,
            prunedDocRevisionsCount,
            lightMem: kgSleep?.lightMem || null,
            snapshotSeq: kgSleep?.snapshotSeq || kgStore.getSnapshotSeq(),
        };
    };
    let cachedStandingRulesRaw = null;
    let cachedStandingRules = [];
    const listStandingRules = () => {
        try {
            const raw = getMeta('standingRulesJson', '[]');
            if (raw === cachedStandingRulesRaw)
                return cachedStandingRules;
            const parsed = JSON.parse(raw);
            if (!Array.isArray(parsed)) {
                cachedStandingRulesRaw = raw;
                cachedStandingRules = [];
                return cachedStandingRules;
            }
            const clean = parsed
                .map(r => normalizeStandingRule(r))
                .filter(r => validateStandingRuleCandidate(r).ok)
                .slice(0, 80);
            cachedStandingRulesRaw = raw;
            cachedStandingRules = clean;
            return clean;
        }
        catch (_err) {
            logSwallowed('edge-state:listStandingRules', _err);
            return [];
        }
    };
    const saveStandingRules = (rules = [], nowIso = new Date().toISOString()) => {
        const nowMs = Date.now();
        const clean = (Array.isArray(rules) ? rules : [])
            .filter(r => r && typeof r === 'object')
            .map(r => normalizeStandingRule(r, nowMs))
            .filter(r => validateStandingRuleCandidate(r).ok)
            .slice(0, 80);
        const serialized = JSON.stringify(clean);
        setMeta('standingRulesJson', serialized, nowIso);
        cachedStandingRulesRaw = serialized;
        cachedStandingRules = clean;
        try {
            cavIndex.recordStandingRulesAndAudit({ rules: clean, nowMs });
        }
        catch (_err) {
            logSwallowed('edge-state:saveStandingRules', _err);
        }
        return clean;
    };
    const getStandingRuleAuditLog = () => {
        try {
            return normalizeStandingRuleAuditLog(JSON.parse(getMeta('standingRuleAuditJson', '[]')));
        }
        catch (_err) {
            logSwallowed('edge-state:getStandingRuleAuditLog', _err);
            return [];
        }
    };
    const getStandingRulesSnapshot = (nowMs = Date.now(), rulesOverride) => {
        const rules = rulesOverride ?? listStandingRules();
        const auditLog = getStandingRuleAuditLog();
        return {
            rules,
            auditLog: reverseStandingRuleAuditInSnapshot ? auditLog.slice().reverse() : auditLog,
            metrics: summarizeStandingRulesMetrics(rules, auditLog, nowMs),
            hardBlockCategories: HARD_BLOCK_CATEGORIES,
            hardBlockedCategories: HARD_BLOCK_CATEGORIES,
        };
    };
    const upsertStandingRule = (input = {}, meta = {}) => {
        const nowMs = Date.now();
        const nowIso = new Date(nowMs).toISOString();
        const checked = validateStandingRuleCandidate(input, meta);
        if (!checked.ok) {
            return {
                ok: false,
                hardBlocked: Boolean(checked.hardBlocked),
                category: checked.category || '',
                error: checked.error || 'Invalid Standing Rule.',
            };
        }
        const existing = listStandingRules();
        const idx = existing.findIndex(r => r.id === checked.rule.id);
        let next;
        if (idx >= 0) {
            next = [...existing];
            next[idx] = {
                ...existing[idx],
                ...checked.rule,
                hitCount: existing[idx].hitCount || 0,
                lastMatchedAt: existing[idx].lastMatchedAt || '',
                createdAt: existing[idx].createdAt || checked.rule.createdAt,
                updatedAt: nowIso,
            };
        }
        else if (existing.length >= 80) {
            return {
                ok: false,
                status: 409,
                error: 'Standing rules limit (80) reached. Delete an existing rule before adding a new one.',
            };
        }
        else {
            next = [checked.rule, ...existing];
        }
        const saved = saveStandingRules(next, nowIso);
        const rule = saved.find(r => r.id === checked.rule.id) || checked.rule;
        bumpRevision(nowIso);
        emitBroadcast({ type: 'standing_rules_updated' });
        return {
            ok: true,
            rule,
            ...getStandingRulesSnapshot(nowMs, saved),
        };
    };
    const toggleStandingRule = (ruleId = '', patch = {}) => {
        const cleanId = String(ruleId || '').trim();
        const nowMs = Date.now();
        const nowIso = new Date(nowMs).toISOString();
        const existing = listStandingRules();
        const idx = existing.findIndex(r => r.id === cleanId);
        if (idx < 0)
            return { ok: false, status: 404, error: 'Standing rule not found.' };
        const cur = existing[idx];
        const updatedCandidate = {
            ...cur,
            ...(typeof patch.enabled === 'boolean' ? { enabled: patch.enabled } : {}),
            ...(typeof patch.label === 'string' && patch.label.trim() ? { label: patch.label.trim().slice(0, 140) } : {}),
            ...(typeof patch.ttlMode === 'string' ? { ttlMode: patch.ttlMode } : {}),
            updatedAt: nowIso,
        };
        const checked = validateStandingRuleCandidate(updatedCandidate);
        if (!checked.ok) {
            return { ok: false, status: checked.hardBlocked ? 403 : 400, error: checked.error };
        }
        const next = [...existing];
        next[idx] = {
            ...cur,
            ...checked.rule,
            hitCount: cur.hitCount || 0,
            lastMatchedAt: cur.lastMatchedAt || '',
            createdAt: cur.createdAt,
            updatedAt: nowIso,
        };
        const saved = saveStandingRules(next, nowIso);
        bumpRevision(nowIso);
        emitBroadcast({ type: 'standing_rules_updated' });
        return {
            ok: true,
            rule: next[idx],
            ...getStandingRulesSnapshot(nowMs, saved),
        };
    };
    const deleteStandingRule = (ruleId = '') => {
        const cleanId = String(ruleId || '').trim();
        const nowMs = Date.now();
        const nowIso = new Date(nowMs).toISOString();
        const existing = listStandingRules();
        const next = existing.filter(r => r.id !== cleanId);
        if (next.length === existing.length) {
            return { ok: false, status: 404, error: 'Standing rule not found.' };
        }
        const saved = saveStandingRules(next, nowIso);
        bumpRevision(nowIso);
        emitBroadcast({ type: 'standing_rules_updated' });
        return {
            ok: true,
            deleted: true,
            ...getStandingRulesSnapshot(nowMs, saved),
        };
    };
    const recordStandingRuleDecision = (entry = {}, nowMs = Date.now()) => {
        const nowIso = new Date(nowMs).toISOString();
        const prevRulesRaw = cachedStandingRulesRaw;
        const prevRules = cachedStandingRules;
        let updatedRules = null;
        const runRecord = () => {
            if (entry.decision === 'auto_approved' && entry.ruleId) {
                const rules = listStandingRules();
                const idx = rules.findIndex(r => r.id === entry.ruleId);
                if (idx >= 0) {
                    const nextRules = [...rules];
                    nextRules[idx] = {
                        ...rules[idx],
                        hitCount: (Number(rules[idx].hitCount) || 0) + 1,
                        lastMatchedAt: nowIso,
                        updatedAt: nowIso,
                    };
                    updatedRules = saveStandingRules(nextRules, nowIso);
                }
            }
            const nextAudit = appendStandingRuleAuditEntry(getStandingRuleAuditLog(), entry, nowMs);
            setMeta('standingRuleAuditJson', JSON.stringify(nextAudit), nowIso);
            bumpRevision(nowIso);
            return nextAudit;
        };
        let nextAudit;
        try {
            nextAudit = typeof sql.transaction === 'function' ? sql.transaction(runRecord) : runRecord();
        }
        catch (err) {
            // Restore cached standing rules if the transaction rolled back after saveStandingRules ran
            if (updatedRules !== null) {
                cachedStandingRulesRaw = prevRulesRaw;
                cachedStandingRules = prevRules;
            }
            throw err;
        }
        try {
            cavIndex.recordStandingRulesAndAudit({
                ...(updatedRules ? { rules: updatedRules } : {}),
                auditLog: nextAudit,
                nowMs,
            });
        }
        catch (_err) {
            logSwallowed('edge-state:recordStandingRuleDecision', _err);
        }
        emitBroadcast({ type: 'standing_rules_updated' });
        return nextAudit;
    };
    const evaluateStandingRuleForTool = ({ toolName = '', args = {}, connectorId = '', workspaceSlot = '', taintedReasons = [], meta = {}, nowMs = Date.now(), } = {}) => {
        return evaluateStandingRules({
            toolName,
            args,
            connectorId,
            workspaceSlot,
            taintedReasons,
            rules: listStandingRules(),
            meta,
            nowMs,
        });
    };
    const getDomainPacksState = () => {
        const rows = sql.all('SELECT id, is_builtin_override, data_json, updated_at FROM domain_packs ORDER BY updated_at ASC');
        const stored = [];
        let sbiOverridden = false;
        for (const r of rows) {
            try {
                const parsed = JSON.parse(r.data_json);
                if (parsed && typeof parsed === 'object') {
                    if (r.id === DEFAULT_DOMAIN_PACK_ID)
                        sbiOverridden = true;
                    stored.push({ ...parsed, id: r.id, updatedAt: r.updated_at });
                }
            }
            catch (_err) {
                logSwallowed('edge-state:L668', _err);
            }
        }
        const activePackId = getMeta('activeDomainPackId', DEFAULT_DOMAIN_PACK_ID) || DEFAULT_DOMAIN_PACK_ID;
        const merged = mergeDomainPacksRegistry(stored, activePackId);
        if (typeof onDomainPacksMerged === 'function') {
            return onDomainPacksMerged(merged, { sbiOverridden, stored, activePackId }) || merged;
        }
        return merged;
    };
    const getActiveDomainPack = (requestedId = '') => {
        const state = getDomainPacksState();
        const target = String(requestedId || '').trim().toLowerCase();
        if (target) {
            return state.packs.find((p) => p.id === target) || state.activePack;
        }
        return state.activePack || getBuiltInDomainPack(DEFAULT_DOMAIN_PACK_ID);
    };
    const setActiveDomainPackId = (packId = '') => {
        const state = getDomainPacksState();
        const target = String(packId || '').trim().toLowerCase();
        const found = state.packs.find((p) => p.id === target);
        if (!found) {
            return { ok: false, status: 404, error: `Domain Pack "${packId}" not found.` };
        }
        const nowIso = new Date().toISOString();
        setMeta('activeDomainPackId', found.id, nowIso);
        bumpRevision(nowIso);
        const nextState = { ...state, activePackId: found.id, activePack: found };
        emitBroadcast({ type: 'domain_packs_updated', activePackId: nextState.activePackId });
        return { ok: true, ...nextState };
    };
    const upsertDomainPack = (rawPack = {}, targetId = '') => {
        const src = rawPack && typeof rawPack === 'object' ? { ...rawPack } : {};
        if (targetId && !src.id)
            src.id = targetId;
        const checked = validateDomainPackCandidate(src);
        if (!checked.ok) {
            return { ok: false, status: 400, errors: checked.errors, error: checked.errors.join(' ') };
        }
        const pack = checked.pack;
        const nowIso = new Date().toISOString();
        const isBuiltIn = isBuiltInDomainPackId(pack.id);
        const toStore = {
            ...pack,
            isBuiltIn,
            hasOverride: isBuiltIn,
            updatedAt: nowIso,
        };
        sql.run('INSERT INTO domain_packs (id, is_builtin_override, data_json, updated_at) VALUES (?, ?, ?, ?) ON CONFLICT(id) DO UPDATE SET is_builtin_override=excluded.is_builtin_override, data_json=excluded.data_json, updated_at=excluded.updated_at', pack.id, isBuiltIn ? 1 : 0, JSON.stringify(toStore), nowIso);
        if (src.activate === true) {
            setMeta('activeDomainPackId', pack.id, nowIso);
        }
        bumpRevision(nowIso);
        const nextState = getDomainPacksState();
        emitBroadcast({ type: 'domain_packs_updated', activePackId: nextState.activePackId });
        return {
            ok: true,
            pack: nextState.packs.find((p) => p.id === pack.id) || toStore,
            ...nextState,
        };
    };
    const deleteOrResetDomainPack = (packId = '') => {
        const cleanId = String(packId || '').trim().toLowerCase();
        if (!cleanId) {
            return { ok: false, status: 400, error: 'Pack ID is required.' };
        }
        const isBuiltIn = isBuiltInDomainPackId(cleanId);
        const existingRow = sql.get('SELECT id FROM domain_packs WHERE id = ?', cleanId);
        sql.run('DELETE FROM domain_packs WHERE id = ?', cleanId);
        if (!isBuiltIn && !existingRow) {
            return { ok: false, status: 404, error: `Domain Pack "${cleanId}" not found.` };
        }
        const nowIso = new Date().toISOString();
        if (!isBuiltIn && getMeta('activeDomainPackId', DEFAULT_DOMAIN_PACK_ID) === cleanId) {
            setMeta('activeDomainPackId', DEFAULT_DOMAIN_PACK_ID, nowIso);
        }
        bumpRevision(nowIso);
        const nextState = getDomainPacksState();
        emitBroadcast({ type: 'domain_packs_updated', activePackId: nextState.activePackId });
        return {
            ok: true,
            action: isBuiltIn ? 'reset_builtin' : 'deleted_custom',
            ...nextState,
        };
    };
    const importDomainPack = (rawText = '', { activate = false } = {}) => {
        const parsed = parseDomainPackImport(rawText);
        if (!parsed.ok) {
            return { ok: false, status: 400, errors: parsed.errors, error: parsed.errors.join(' ') };
        }
        return upsertDomainPack({ ...parsed.pack, activate });
    };
    const issuePushActionToken = async ({ jobId = '', approvalId = '', runId = '', threadId = '', ttlMs = undefined, } = {}) => {
        return createPushActionToken({ jobId, approvalId, runId, threadId }, await Promise.resolve(getSigningSecret()), ttlMs);
    };
    const verifyAndConsumePushActionToken = async (token, { expectedJobId = '', expectedApprovalId = '' } = {}) => {
        const ver = await verifyPushActionToken(token, await Promise.resolve(getSigningSecret()), { expectedJobId, expectedApprovalId });
        if (!ver.ok)
            return ver;
        const nowMs = Date.now();
        const jti = String(ver.payload?.jti || '').trim();
        if (!jti) {
            return { ok: false, reason: 'missing_jti' };
        }
        const runConsume = () => {
            sql.run('DELETE FROM consumed_push_tokens WHERE expires_at_ms < ?', nowMs);
            const res = sql.run('INSERT OR IGNORE INTO consumed_push_tokens (jti, expires_at_ms) VALUES (?, ?)', jti, Number(ver.payload.exp || nowMs + 900_000));
            return Number(res?.changes || 0) > 0;
        };
        const consumed = typeof sql.transaction === 'function'
            ? sql.transaction(runConsume)
            : runConsume();
        if (!consumed) {
            return { ok: false, reason: 'already_used' };
        }
        return ver;
    };
    let vapidKeyGenPromise = null;
    const getOrCreateVapidKeys = async () => {
        const pubEnv = String(readEnv('VAPID_PUBLIC_KEY') || '').trim();
        const privEnv = String(readEnv('VAPID_PRIVATE_KEY') || '').trim();
        const subject = String(readEnv('VAPID_SUBJECT') || 'mailto:study@localhost').trim();
        if (pubEnv && privEnv)
            return { publicKey: pubEnv, privateKey: privEnv, subject };
        const pub = getMeta('vapidPublicKey', '');
        const priv = getMeta('vapidPrivateKey', '');
        if (pub && priv)
            return { publicKey: pub, privateKey: priv, subject };
        if (!vapidKeyGenPromise) {
            vapidKeyGenPromise = (async () => {
                const curPub = getMeta('vapidPublicKey', '');
                const curPriv = getMeta('vapidPrivateKey', '');
                if (curPub && curPriv)
                    return { publicKey: curPub, privateKey: curPriv, subject };
                const kp = await generateVapidKeyPair();
                setMeta('vapidPublicKey', kp.publicKey);
                setMeta('vapidPrivateKey', kp.privateKey);
                return { publicKey: kp.publicKey, privateKey: kp.privateKey, subject };
            })().finally(() => {
                vapidKeyGenPromise = null;
            });
        }
        return vapidKeyGenPromise;
    };
    const getPushSubscriptionCount = () => {
        try {
            const row = sql.get('SELECT COUNT(*) AS cnt FROM push_subscriptions');
            return Math.max(0, Number(row?.cnt || 0));
        }
        catch (_err) {
            logSwallowed('edge-state:L831', _err);
            return 0;
        }
    };
    const dispatchWebPush = async (payloadObj, { timeoutMs = 8_000 } = {}) => {
        const subs = sql.all('SELECT endpoint, p256dh, auth FROM push_subscriptions ORDER BY updated_at DESC, created_at DESC LIMIT 25');
        if (!subs.length)
            return { sent: 0, removed: 0 };
        const vapid = await getOrCreateVapidKeys();
        const fetcher = typeof readEnv('__FETCH_PUSH') === 'function' ? readEnv('__FETCH_PUSH') : fetchImpl;
        const safeTimeoutMs = Math.max(500, Math.min(30_000, Number(timeoutMs) || 8_000));
        let sent = 0;
        let removed = 0;
        const CONCURRENCY = 5;
        for (let i = 0; i < subs.length; i += CONCURRENCY) {
            const batch = subs.slice(i, i + CONCURRENCY);
            await Promise.allSettled(batch.map(async (sub) => {
                const controller = typeof AbortController === 'function' ? new AbortController() : null;
                const timer = controller ? setTimeout(() => controller.abort(), safeTimeoutMs) : null;
                try {
                    const authHdr = await buildVapidAuthHeader({
                        endpoint: sub.endpoint,
                        subject: vapid.subject,
                        publicKey: vapid.publicKey,
                        privateKey: vapid.privateKey,
                    });
                    const bodyBytes = await encryptWebPushPayload(sub, payloadObj);
                    const resp = await fetcher(sub.endpoint, {
                        method: 'POST',
                        headers: {
                            Authorization: authHdr,
                            'Content-Encoding': 'aes128gcm',
                            'Content-Type': 'application/octet-stream',
                            TTL: '3600',
                        },
                        body: bodyBytes,
                        ...(controller ? { signal: controller.signal } : {}),
                    });
                    if (resp.status === 404 || resp.status === 410) {
                        sql.run('DELETE FROM push_subscriptions WHERE endpoint = ?', sub.endpoint);
                        removed += 1;
                    }
                    else if (resp.ok) {
                        sent += 1;
                    }
                }
                catch (_err) {
                    logSwallowed('edge-state:L868', _err);
                }
                finally {
                    if (timer !== null)
                        clearTimeout(timer);
                }
            }));
        }
        return { sent, removed };
    };
    const PUSH_NOTIFICATION_KINDS = new Set([
        'worker_ready',
        'worker_waiting',
        'preference_choice',
        'cron_brief',
        'routine',
        'reminder',
        'browser_takeover',
        'workspace_auth_expired',
        'workspace_token_expiring',
        'proactive_event',
    ]);
    const addNotification = ({ kind = 'info', threadId = '', title = '', body = '', url = '', extraPush = null }) => {
        const id = makeUid('notif');
        const createdAt = new Date().toISOString();
        sql.run('INSERT INTO notifications (id, kind, thread_id, title, body, created_at, read) VALUES (?, ?, ?, ?, ?, ?, 0)', id, String(kind).slice(0, 40), String(threadId).slice(0, 80), String(title).slice(0, 140), String(body).slice(0, 400), createdAt);
        sql.run('DELETE FROM notifications WHERE id IN (SELECT id FROM notifications ORDER BY created_at DESC LIMIT -1 OFFSET 50)');
        const notif = { id, kind, threadId, title, body, createdAt, read: false };
        emitBroadcast({ type: 'notification', notification: notif });
        if (PUSH_NOTIFICATION_KINDS.has(kind)) {
            const targetUrl = url ||
                (kind === 'worker_waiting' || kind === 'preference_choice'
                    ? '/?mode=home'
                    : (kind === 'workspace_auth_expired' || kind === 'workspace_token_expiring')
                        ? '/?mode=home&openWorkspaceAuth=1'
                        : threadId
                            ? `/?mode=home&thread=${encodeURIComponent(threadId)}`
                            : '/?mode=home');
            const pushPromise = (async () => {
                if ((kind === 'worker_waiting' || kind === 'preference_choice') && extraPush && typeof extraPush === 'object' && extraPush.jobId) {
                    const actionToken = extraPush.actionToken || await issuePushActionToken({
                        jobId: extraPush.jobId,
                        approvalId: extraPush.approvalId || extraPush.pendingToolAction?.approvalId || '',
                        runId: extraPush.runId || '',
                        threadId: notif.threadId,
                    });
                    const pushPayload = buildApprovalPushPayload({
                        title: notif.title,
                        body: notif.body,
                        jobId: extraPush.jobId,
                        approvalId: extraPush.approvalId || extraPush.pendingToolAction?.approvalId || '',
                        runId: extraPush.runId || '',
                        threadId: notif.threadId,
                        toolName: extraPush.toolName || '',
                        summary: extraPush.summary || '',
                        pendingToolAction: extraPush.pendingToolAction || null,
                        approval: extraPush.approval || null,
                        actionToken,
                        resolveUrl: extraPush.resolveUrl || '',
                        defaultUrl: url || '',
                    });
                    return dispatchWebPush(pushPayload);
                }
                return dispatchWebPush({
                    title: notif.title,
                    body: notif.body,
                    kind: notif.kind,
                    threadId: notif.threadId,
                    url: targetUrl,
                    ...(extraPush && typeof extraPush === 'object' ? extraPush : {}),
                });
            })().catch((_err) => {
                logSwallowed('edge-state:addNotification:push', _err);
            });
            scheduleBg(pushPromise);
        }
        if (typeof onNotificationCreated === 'function') {
            try {
                onNotificationCreated(notif);
            }
            catch (_err) {
                logSwallowed('edge-state:L952', _err);
            }
        }
        return notif;
    };
    const listOutboxItems = ({ status = 'active', limit = DEFAULT_OUTBOX_LIMIT } = {}) => {
        const safeLimit = Math.max(1, Math.min(500, Math.trunc(Number(limit) || DEFAULT_OUTBOX_LIMIT)));
        let rows;
        if (status === 'unread' || status === 'read' || status === 'dismissed') {
            rows = sql.all('SELECT * FROM outbox_items WHERE status = ? ORDER BY created_at DESC LIMIT ?', status, safeLimit);
        }
        else if (status === 'all') {
            rows = sql.all('SELECT * FROM outbox_items ORDER BY created_at DESC LIMIT ?', safeLimit);
        }
        else {
            rows = sql.all("SELECT * FROM outbox_items WHERE status != 'dismissed' ORDER BY created_at DESC LIMIT ?", safeLimit);
        }
        return rows.map(r => {
            let artifacts = [];
            try {
                artifacts = JSON.parse(r.artifacts_json || '[]');
            }
            catch (_err) {
                logSwallowed('edge-state:L968', _err);
            }
            return {
                id: r.id,
                kind: r.kind,
                title: r.title,
                summary: r.summary,
                threadId: r.thread_id,
                jobId: r.job_id,
                routineId: r.routine_id,
                contentPreview: r.content_preview,
                artifacts,
                status: r.status,
                priority: r.priority,
                createdAt: r.created_at,
                readAt: r.read_at,
            };
        });
    };
    const addOutboxItem = (rawItem = {}) => {
        const nowIso = new Date().toISOString();
        const norm = normalizeOutboxItem(rawItem, nowIso);
        sql.run(`INSERT INTO outbox_items (id, kind, title, summary, thread_id, job_id, routine_id, content_preview, artifacts_json, status, priority, created_at, read_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
       ON CONFLICT(id) DO UPDATE SET title=excluded.title, summary=excluded.summary, content_preview=excluded.content_preview, artifacts_json=excluded.artifacts_json, status=excluded.status, priority=excluded.priority`, norm.id, norm.kind, norm.title, norm.summary, norm.threadId, norm.jobId, norm.routineId, norm.contentPreview, JSON.stringify(norm.artifacts || []), norm.status, norm.priority, norm.createdAt, norm.readAt);
        sql.run('DELETE FROM outbox_items WHERE id IN (SELECT id FROM outbox_items ORDER BY created_at DESC LIMIT -1 OFFSET 100)');
        bumpRevision(nowIso);
        emitBroadcast({ type: 'outbox_updated', item: norm });
        return norm;
    };
    const markOutboxItemRead = (id) => {
        const nowIso = new Date().toISOString();
        sql.run("UPDATE outbox_items SET status = 'read', read_at = ? WHERE id = ?", nowIso, id);
        bumpRevision(nowIso);
        emitBroadcast({ type: 'outbox_updated', id, status: 'read' });
        return { ok: true, id, status: 'read', readAt: nowIso };
    };
    const dismissOutboxItem = (id) => {
        const nowIso = new Date().toISOString();
        sql.run("UPDATE outbox_items SET status = 'dismissed' WHERE id = ?", id);
        bumpRevision(nowIso);
        emitBroadcast({ type: 'outbox_updated', id, status: 'dismissed' });
        return { ok: true, id, status: 'dismissed' };
    };
    const clearOutbox = () => {
        const nowIso = new Date().toISOString();
        sql.run("UPDATE outbox_items SET status = 'dismissed' WHERE status != 'dismissed'");
        bumpRevision(nowIso);
        emitBroadcast({ type: 'outbox_updated', cleared: true });
        return { ok: true, cleared: true };
    };
    const triggerBrowserTakeoverAlert = async ({ sessionId = '', runId = '', jobId = '', threadId = '', title = 'Take Control Required', reason = 'login_or_2fa_required', summary = 'An unattended browser run paused at a login or 2FA challenge.', url = '', } = {}) => {
        const cleanSession = String(sessionId || '').trim().slice(0, 80);
        const cleanRun = String(runId || '').trim().slice(0, 80);
        const deepLink = `/?takeoverSession=${encodeURIComponent(cleanSession)}&runId=${encodeURIComponent(cleanRun)}`;
        const redactInlineSecrets = (raw, maxLen) => String(raw || '')
            .replace(/(?:password|passwd|secret|token|api[_-]?key|otp)\s*[:=]\s*(?:"[^"]*"|'[^']*'|[^&\s]+)/gi, (m) => {
            const key = m.split(/[:=]/)[0].trim();
            return `${key}=[REDACTED]`;
        })
            .replace(/\bBearer\s+\S+/gi, 'Bearer [REDACTED]')
            .slice(0, maxLen);
        const safeSummary = redactInlineSecrets(summary, 260);
        const safeUrl = redactInlineSecrets(url, 320);
        const safeArtifactUrl = redactInlineSecrets(url, 500);
        const outboxItem = addOutboxItem({
            kind: 'browser_takeover',
            title: String(title || 'Take Control Required').slice(0, 140),
            summary: safeSummary,
            threadId: String(threadId || '').slice(0, 80),
            jobId: String(jobId || '').slice(0, 80),
            sessionId: cleanSession,
            runId: cleanRun,
            url: safeUrl,
            contentPreview: `Takeover session parked (${reason}). Open ${deepLink} to sign in with Privacy Mode active.`,
            artifacts: [
                {
                    id: cleanSession || cleanRun,
                    title: 'Privacy Mode Takeover Session',
                    type: 'browser_takeover',
                    kind: 'browser_takeover',
                    sessionId: cleanSession,
                    runId: cleanRun,
                    url: safeArtifactUrl,
                    reason: String(reason || 'login_or_2fa_required').slice(0, 80),
                    deepLink,
                },
            ],
            status: 'unread',
            priority: 'urgent',
        });
        const notif = addNotification({
            kind: 'browser_takeover',
            threadId: String(threadId || '').slice(0, 80),
            title: String(title || 'Take Control Required').slice(0, 140),
            body: safeSummary,
            url: deepLink,
            extraPush: {
                sessionId: cleanSession,
                runId: cleanRun,
                deepLink,
            },
        });
        emitBroadcast({
            type: 'browser_takeover_paused',
            sessionId: cleanSession,
            runId: cleanRun,
            jobId: String(jobId || ''),
            threadId: String(threadId || ''),
            reason,
            url: deepLink,
            outboxItem,
        });
        return { ok: true, deepLink, outboxItem, notification: notif };
    };
    const vaultSlice = createEdgeVaultSlice({
        sql,
        fetchImpl,
        emitBroadcast,
        getSigningSecret,
        getSealKey,
        fallbackSealKeys,
        loadExtraVaultEncAsync,
        saveExtraVaultEncAsync,
        readScheduleDigestTimestampMs,
        saveScheduleDigestDoc,
        getWeakRadar,
        autoDigestStaleMs,
        readEnv,
        getMeta,
        setMeta,
        bumpRevision,
        invalidatePrewarmCaches,
        getActiveDomainPack,
        addNotification,
        savePrewarmedMorningBrief,
        kgStore,
        docHistory,
        scheduleBg,
    });
    const routinesSharesSlice = createEdgeRoutinesSharesSlice({
        sql,
        emitBroadcast,
        makeUid,
        onScheduleMutated,
        onFollowupChanged,
        dispatchFollowupTurn,
        hasGeminiKeys,
        getMeta,
        setMeta,
        bumpRevision,
        getActiveDomainPack,
        addNotification,
        addOutboxItem,
        resolveVaultedTokensAsync: vaultSlice.resolveVaultedTokensAsync,
    });
    const { loadWorkspaceVaultAsync, saveWorkspaceVaultAsync, getWorkspaceVaultStatusesSync, getWorkspaceVaultStatusesAsync, emitWorkspaceVaultBroadcast, upsertWorkspaceVaultTokensAsync, markVaultedSlotExpiredAsync, deleteVaultedSlotTokenAsync, resolveVaultedTokensAsync, loadCredentialVaultAsync, listCredentialEntriesSync, listCredentialEntriesAsync, upsertCredentialEntryAsync, deleteCredentialEntryAsync, getCredentialEntryForServerAsync, saveScheduleDigestPayload, refreshScheduleDigestFromVaultAsync, } = vaultSlice;
    const { listRoutines, upsertRoutineRecord, revealRoutineWebhookSecret, rotateRoutineWebhookSecret, ensureRoutineRunsTable, createRoutineRunEntry, settleRoutineRunEntry, listRoutineRuns, getRoutineRunEntry, createShareRecord, getShareRecord, deleteShareRecord, createReminder, listReminders, listFollowups, addFollowup, cancelFollowup, triggerFollowupById, getLocalNodeStatus, pairLocalNode, renewLocalNodeLease, revokeLocalNode, recordLocalNodeHeartbeat, buildRoutineScheduleEnrichment, } = routinesSharesSlice;
    return {
        getMeta,
        setMeta,
        getRevision,
        bumpRevision,
        getQuotaLog,
        getQuotaSummary,
        recordQuotaUsage,
        getMemoryEntries,
        saveMemoryEntries,
        runMemorySleepConsolidation,
        listStandingRules,
        saveStandingRules,
        getStandingRuleAuditLog,
        getStandingRulesSnapshot,
        upsertStandingRule,
        toggleStandingRule,
        deleteStandingRule,
        recordStandingRuleDecision,
        evaluateStandingRuleForTool,
        getDomainPacksState,
        getActiveDomainPack,
        setActiveDomainPackId,
        upsertDomainPack,
        deleteOrResetDomainPack,
        importDomainPack,
        issuePushActionToken,
        verifyAndConsumePushActionToken,
        getOrCreateVapidKeys,
        getPushSubscriptionCount,
        dispatchWebPush,
        addNotification,
        triggerBrowserTakeoverAlert,
        loadWorkspaceVaultAsync,
        saveWorkspaceVaultAsync,
        getWorkspaceVaultStatusesSync,
        getWorkspaceVaultStatusesAsync,
        emitWorkspaceVaultBroadcast,
        upsertWorkspaceVaultTokensAsync,
        markVaultedSlotExpiredAsync,
        deleteVaultedSlotTokenAsync,
        resolveVaultedTokensAsync,
        loadCredentialVaultAsync,
        listCredentialEntriesSync,
        listCredentialEntriesAsync,
        upsertCredentialEntryAsync,
        deleteCredentialEntryAsync,
        getCredentialEntryForServerAsync,
        saveScheduleDigestPayload,
        refreshScheduleDigestFromVaultAsync,
        listOutboxItems,
        addOutboxItem,
        markOutboxItemRead,
        dismissOutboxItem,
        clearOutbox,
        listRoutines,
        upsertRoutineRecord,
        revealRoutineWebhookSecret,
        rotateRoutineWebhookSecret,
        ensureRoutineRunsTable,
        createRoutineRunEntry,
        settleRoutineRunEntry,
        listRoutineRuns,
        getRoutineRunEntry,
        kgStore,
        docHistory,
        aeroSketch,
        cavIndex,
        createShareRecord,
        getShareRecord,
        deleteShareRecord,
        createReminder,
        listReminders,
        listFollowups,
        addFollowup,
        cancelFollowup,
        triggerFollowupById,
        getLocalNodeStatus,
        pairLocalNode,
        renewLocalNodeLease,
        revokeLocalNode,
        recordLocalNodeHeartbeat,
        buildRoutineScheduleEnrichment,
        computeNextRoutineRunMs,
        getLastUserActivityMs,
        recordUserActivity,
        getPrewarmBriefRecord,
        getPrewarmedMorningBrief,
        savePrewarmedMorningBrief,
        getPrewarmState,
        savePrewarmState,
        recordPrewarmCacheHit,
        invalidatePrewarmCaches,
        selectPrewarmedEvidence,
    };
}
//# sourceMappingURL=edge-state.js.map