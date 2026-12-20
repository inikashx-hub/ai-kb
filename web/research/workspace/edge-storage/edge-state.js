/**
 * Shared pure-ESM persistence & workspace-state core used by both
 * server-edge (Express + node:sqlite) and Cloudflare Durable Object SQLite.
 */
import { DEFAULT_OUTBOX_LIMIT, DEFAULT_PREWARM_POLICY, DEFAULT_QUOTA_POLICY, LOCAL_NODE_DEFAULT_LEASE_MS, buildApprovalPushPayload, buildVapidAuthHeader, computeNextRoutineRunMs, createLocalNodeLease, createPushActionToken, encryptWebPushPayload, evaluateLocalNodeLease, generateVapidKeyPair, mergePrewarmCacheEntries, normalizeAllowedConnectors, normalizeFollowupItem, normalizeOutboxItem, normalizePrewarmCacheEntries, normalizeQuotaLog, normalizeRoutineEventSource, normalizeRoutineRecord, normalizeRoutineRunRecord, randomTokenBase64Url, recordQuotaEventToLog, resolveRoutineTargetRole, selectPrewarmedEvidenceForQuery, summarizeQuotaUsage, verifyPushActionToken, } from '../duet-core.js';
import { createKnowledgeGraphStore, extractGraphUpdatesFromWorkspaceDoc, } from '../../data/knowledge-graph.js';
import { filterMemoryEntriesWithNemori } from '../../data/remem-episodic.js';
import { createSqlFeavlDocRevisionStore } from '../../data/feavl.js';
import { createSqlAeroSketchStore } from '../../data/aerosketch.js';
import { createSqlCavSkipListStore } from '../../data/cav-skiplist.js';
import { makeThreadUid, normalizeMemoryEntries } from '../../studio/project-helpers.js';
import { HARD_BLOCK_CATEGORIES, appendStandingRuleAuditEntry, evaluateStandingRules, normalizeStandingRule, normalizeStandingRuleAuditLog, summarizeStandingRulesMetrics, validateStandingRuleCandidate, } from '../../security/standing-rules.js';
import { DEFAULT_DOMAIN_PACK_ID, getBuiltInDomainPack, isBuiltInDomainPackId, mergeDomainPacksRegistry, parseDomainPackImport, validateDomainPackCandidate, } from '../../studio/domain-packs.js';
import { decryptSecretPayloadAsync, encryptSecretPayloadAsync, isEncryptedSecretEnvelope, } from '../../security/security-core.js';
import { buildScheduleDigest, executeMorningBriefSync, } from '../workspace-core.js';
import { createEmptyWorkspaceVault, markVaultSlotExpired, markVaultSlotExpiringNotified, normalizeWorkspaceVaultStore, refreshGoogleOAuthAccessToken, removeVaultSlotRecord, resolveActiveVaultTokensForPack, summarizeVaultSlotStatuses, upsertVaultSlotRecords, } from '../workspace-vault.js';
import { CREDENTIAL_VAULT_META_KEY, createEmptyCredentialVault, deleteCredentialEntryFromVault, isOriginAllowedForCredential, listRedactedCredentialEntries, normalizeCredentialVaultStore, upsertCredentialEntryInVault, } from '../../security/credential-vault.js';
export const WORKSPACE_TOKEN_VAULT_META_KEY = 'workspaceTokenVaultEnc';
export const DEFAULT_AUTO_DIGEST_STALE_MS = 15 * 60_000;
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
            catch { }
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
        const next = getRevision() + 1;
        setMeta('revision', String(next), nowIso);
        setMeta('updatedAt', nowIso, nowIso);
        return next;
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
        const ts = Math.max(0, Math.trunc(Number(nowMs) || Date.now()));
        if (ts > lastUserActivityMemMs) {
            lastUserActivityMemMs = ts;
        }
        if (ts - lastUserActivityPersistMs >= 5_000) {
            lastUserActivityPersistMs = ts;
            try {
                setMeta('lastUserActivityMs', String(lastUserActivityMemMs), new Date(ts).toISOString());
            }
            catch { }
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
        catch {
            return null;
        }
    };
    const getPrewarmedMorningBrief = (focusSlot = 'all', { maxAgeMs = DEFAULT_PREWARM_POLICY.briefCacheTtlMs, nowMs = Date.now(), packId = '' } = {}) => {
        const rec = getPrewarmBriefRecord();
        if (!rec?.brief || !Number(rec.warmedAtMs))
            return null;
        const cleanFocus = String(focusSlot || 'all').trim().toLowerCase() || 'all';
        const recFocus = String(rec.focusSlot || 'all').trim().toLowerCase() || 'all';
        if (recFocus !== 'all' && recFocus !== cleanFocus)
            return null;
        if (cleanFocus !== 'all' && recFocus !== cleanFocus)
            return null;
        if (packId && rec.packId && String(rec.packId) !== String(packId))
            return null;
        const ageMs = Math.max(0, Number(nowMs) - Number(rec.warmedAtMs));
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
        const ts = Math.trunc(Number(warmedAtMs) || Date.now());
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
        let raw = {};
        try {
            raw = JSON.parse(getMeta('prewarmEvidenceStateJson', '{}') || '{}') || {};
        }
        catch {
            raw = {};
        }
        const entries = normalizePrewarmCacheEntries(Array.isArray(raw.entries) ? raw.entries : [], nowMs, DEFAULT_PREWARM_POLICY.maxCacheEntries, DEFAULT_PREWARM_POLICY.evidenceTtlMs);
        const hits = Number(raw?.stats?.cacheHits ?? raw?.stats?.hits ?? 0);
        const misses = Number(raw?.stats?.cacheMisses ?? raw?.stats?.misses ?? 0);
        return {
            entries,
            entriesByKey: Object.fromEntries(entries.map(e => [e.candidateKey, e])),
            stats: {
                lastRunAtMs: Number(raw?.stats?.lastRunAtMs || 0),
                lastDecision: String(raw?.stats?.lastDecision || 'idle'),
                lastReason: String(raw?.stats?.lastReason || ''),
                budgetTier: String(raw?.stats?.budgetTier || 'nominal'),
                warmedCount: Number(raw?.stats?.warmedCount || 0),
                lastAcquiredKeys: Array.isArray(raw?.stats?.lastAcquiredKeys) ? raw.stats.lastAcquiredKeys : [],
                hits,
                cacheHits: hits,
                misses,
                cacheMisses: misses,
                briefHits: Number(raw?.stats?.briefHits || 0),
                briefMisses: Number(raw?.stats?.briefMisses || 0),
                budgetSkipped: Number(raw?.stats?.budgetSkipped || 0),
            },
        };
    };
    const savePrewarmState = ({ entries, statsPatch } = {}, nowMs = Date.now()) => {
        const cur = getPrewarmState(nowMs);
        const nextEntries = Array.isArray(entries)
            ? mergePrewarmCacheEntries([], entries, nowMs, DEFAULT_PREWARM_POLICY.maxCacheEntries, DEFAULT_PREWARM_POLICY.evidenceTtlMs)
            : cur.entries;
        const nextState = {
            entries: nextEntries,
            stats: {
                ...cur.stats,
                ...(statsPatch || {}),
            },
        };
        setMeta('prewarmEvidenceStateJson', JSON.stringify(nextState), new Date(nowMs).toISOString());
        return nextState;
    };
    const recordPrewarmCacheHit = (matchedKeys = [], kind = 'query', nowMs = Date.now()) => {
        const cur = getPrewarmState(nowMs);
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
                ? { ...e, hitCount: Number(e.hitCount || 0) + 1, lastHitAtMs: nowMs }
                : e)
            : cur.entries;
        return savePrewarmState({ entries: updatedEntries, statsPatch: s }, nowMs);
    };
    const invalidatePrewarmCaches = (_reason = 'mutation', nowMs = Date.now()) => {
        const nowIso = new Date(nowMs).toISOString();
        setMeta('prewarmedMorningBriefJson', '', nowIso);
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
        catch {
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
        catch { }
        return summary;
    };
    const getMemoryEntries = () => {
        try {
            return normalizeMemoryEntries(JSON.parse(getMeta('memoryEntriesJson', '[]')), 80);
        }
        catch {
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
        try {
            const cutoffMs = nowMs - 14 * 86_400_000;
            const evDel = sql.run(`DELETE FROM ingested_events
         WHERE created_at_ms < ?
           AND decision IN ('ignore', 'outbox_only', 'completed', 'abstained', 'silent')
           AND id NOT IN (SELECT id FROM ingested_events ORDER BY created_at_ms DESC LIMIT 200)`, cutoffMs);
            prunedEventsCount = Number(evDel?.changes || 0);
        }
        catch { }
        return {
            ok: true,
            projectMemory: getMeta('projectMemory', ''),
            projectMemoryLength: getMeta('projectMemory', '').length,
            forgottenEpisodesCount: Number(kgSleep?.forgottenCount || 0),
            retainedEpisodesCount: Number(kgSleep?.retainedCount || 0),
            prunedMemoryEntriesCount: entryFilter.prunedEntriesCount,
            nemoriSkippedEntriesCount: entryFilter.nemoriSkippedCount,
            forgottenMemoryEntriesCount: entryFilter.forgottenEntriesCount,
            prunedIngestedEventsCount: prunedEventsCount,
            lightMem: kgSleep?.lightMem || null,
            snapshotSeq: kgSleep?.snapshotSeq || kgStore.getSnapshotSeq(),
        };
    };
    const listStandingRules = () => {
        try {
            const parsed = JSON.parse(getMeta('standingRulesJson', '[]'));
            if (!Array.isArray(parsed))
                return [];
            return parsed
                .map(r => normalizeStandingRule(r))
                .filter(r => validateStandingRuleCandidate(r).ok)
                .slice(0, 80);
        }
        catch {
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
        setMeta('standingRulesJson', JSON.stringify(clean), nowIso);
        try {
            cavIndex.recordStandingRulesAndAudit({ rules: clean, nowMs });
        }
        catch { }
        return clean;
    };
    const getStandingRuleAuditLog = () => {
        try {
            return normalizeStandingRuleAuditLog(JSON.parse(getMeta('standingRuleAuditJson', '[]')));
        }
        catch {
            return [];
        }
    };
    const getStandingRulesSnapshot = (nowMs = Date.now()) => {
        const rules = listStandingRules();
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
        else {
            next = [checked.rule, ...existing].slice(0, 80);
        }
        const saved = saveStandingRules(next, nowIso);
        const rule = saved.find(r => r.id === checked.rule.id) || checked.rule;
        bumpRevision(nowIso);
        emitBroadcast({ type: 'standing_rules_updated' });
        return {
            ok: true,
            rule,
            ...getStandingRulesSnapshot(nowMs),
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
        saveStandingRules(next, nowIso);
        bumpRevision(nowIso);
        emitBroadcast({ type: 'standing_rules_updated' });
        return {
            ok: true,
            rule: next[idx],
            ...getStandingRulesSnapshot(nowMs),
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
        saveStandingRules(next, nowIso);
        bumpRevision(nowIso);
        emitBroadcast({ type: 'standing_rules_updated' });
        return {
            ok: true,
            deleted: true,
            ...getStandingRulesSnapshot(nowMs),
        };
    };
    const recordStandingRuleDecision = (entry = {}, nowMs = Date.now()) => {
        const nowIso = new Date(nowMs).toISOString();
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
                saveStandingRules(nextRules, nowIso);
            }
        }
        const nextAudit = appendStandingRuleAuditEntry(getStandingRuleAuditLog(), entry, nowMs);
        setMeta('standingRuleAuditJson', JSON.stringify(nextAudit), nowIso);
        try {
            cavIndex.recordStandingRulesAndAudit({ auditLog: nextAudit, nowMs });
        }
        catch { }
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
            catch { }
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
        const nextState = getDomainPacksState();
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
        sql.run('DELETE FROM consumed_push_tokens WHERE expires_at_ms < ?', nowMs);
        const jti = String(ver.payload.jti || '').trim();
        const existing = sql.get('SELECT jti FROM consumed_push_tokens WHERE jti = ?', jti);
        if (existing) {
            return { ok: false, reason: 'already_used' };
        }
        sql.run('INSERT OR IGNORE INTO consumed_push_tokens (jti, expires_at_ms) VALUES (?, ?)', jti, Number(ver.payload.exp || nowMs + 900_000));
        return ver;
    };
    const getOrCreateVapidKeys = async () => {
        const pubEnv = String(readEnv('VAPID_PUBLIC_KEY') || '').trim();
        const privEnv = String(readEnv('VAPID_PRIVATE_KEY') || '').trim();
        const subject = String(readEnv('VAPID_SUBJECT') || 'mailto:study@localhost').trim();
        if (pubEnv && privEnv)
            return { publicKey: pubEnv, privateKey: privEnv, subject };
        let pub = getMeta('vapidPublicKey', '');
        let priv = getMeta('vapidPrivateKey', '');
        if (!pub || !priv) {
            const kp = await generateVapidKeyPair();
            pub = kp.publicKey;
            priv = kp.privateKey;
            setMeta('vapidPublicKey', pub);
            setMeta('vapidPrivateKey', priv);
        }
        return { publicKey: pub, privateKey: priv, subject };
    };
    const dispatchWebPush = async (payloadObj) => {
        const subs = sql.all('SELECT endpoint, p256dh, auth FROM push_subscriptions LIMIT 25');
        if (!subs.length)
            return { sent: 0, removed: 0 };
        const vapid = await getOrCreateVapidKeys();
        const fetcher = typeof readEnv('__FETCH_PUSH') === 'function' ? readEnv('__FETCH_PUSH') : fetchImpl;
        let sent = 0;
        let removed = 0;
        for (const sub of subs) {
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
                });
                if (resp.status === 404 || resp.status === 410) {
                    sql.run('DELETE FROM push_subscriptions WHERE endpoint = ?', sub.endpoint);
                    removed += 1;
                }
                else if (resp.ok) {
                    sent += 1;
                }
            }
            catch { }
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
        sql.run('DELETE FROM notifications WHERE id NOT IN (SELECT id FROM notifications ORDER BY created_at DESC LIMIT 50)');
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
            })().catch(() => { });
            scheduleBg(pushPromise);
        }
        if (typeof onNotificationCreated === 'function') {
            try {
                onNotificationCreated(notif);
            }
            catch { }
        }
        return notif;
    };
    const listOutboxItems = ({ status = 'active', limit = DEFAULT_OUTBOX_LIMIT } = {}) => {
        let rows;
        if (status === 'unread' || status === 'read' || status === 'dismissed') {
            rows = sql.all('SELECT * FROM outbox_items WHERE status = ? ORDER BY created_at DESC LIMIT ?', status, limit);
        }
        else if (status === 'all') {
            rows = sql.all('SELECT * FROM outbox_items ORDER BY created_at DESC LIMIT ?', limit);
        }
        else {
            rows = sql.all("SELECT * FROM outbox_items WHERE status != 'dismissed' ORDER BY created_at DESC LIMIT ?", limit);
        }
        return rows.map(r => {
            let artifacts = [];
            try {
                artifacts = JSON.parse(r.artifacts_json || '[]');
            }
            catch { }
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
        sql.run('DELETE FROM outbox_items WHERE id NOT IN (SELECT id FROM outbox_items ORDER BY created_at DESC LIMIT 100)');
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
        const safeSummary = String(summary || '').replace(/password\s*[:=]\s*\S+/gi, 'password=[REDACTED]').slice(0, 260);
        const outboxItem = addOutboxItem({
            kind: 'browser_takeover',
            title: String(title || 'Take Control Required').slice(0, 140),
            summary: safeSummary,
            threadId: String(threadId || '').slice(0, 80),
            jobId: String(jobId || '').slice(0, 80),
            sessionId: cleanSession,
            runId: cleanRun,
            url: String(url || '').slice(0, 320),
            contentPreview: `Takeover session parked (${reason}). Open ${deepLink} to sign in with Privacy Mode active.`,
            artifacts: [
                {
                    id: cleanSession || cleanRun,
                    title: 'Privacy Mode Takeover Session',
                    type: 'browser_takeover',
                    kind: 'browser_takeover',
                    sessionId: cleanSession,
                    runId: cleanRun,
                    url: String(url || '').slice(0, 500),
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
    let cachedWorkspaceVault = createEmptyWorkspaceVault();
    let workspaceVaultLoaded = false;
    let workspaceVaultLoadPromise = null;
    let lastAutoDigestAttemptMs = 0;
    let autoDigestRefreshPromise = null;
    const resolveVaultSealKey = async () => {
        if (typeof getSealKey === 'function') {
            return await Promise.resolve(getSealKey());
        }
        const envSecret = String(readEnv('MCP_ENCRYPTION_SECRET') ||
            readEnv('WORKSPACE_AUTH_SECRET') ||
            readEnv('SESSION_SIGNING_SECRET') ||
            '').trim();
        if (envSecret)
            return envSecret;
        const raw = await Promise.resolve(getSigningSecret());
        return typeof raw === 'string' ? raw : String(raw || '');
    };
    const loadWorkspaceVaultAsync = async (force = false) => {
        if (workspaceVaultLoaded && !force)
            return cachedWorkspaceVault;
        if (workspaceVaultLoadPromise && !force)
            return workspaceVaultLoadPromise;
        workspaceVaultLoadPromise = (async () => {
            let sealed = getMeta(WORKSPACE_TOKEN_VAULT_META_KEY, '');
            if (!sealed && typeof loadExtraVaultEncAsync === 'function') {
                const extra = await loadExtraVaultEncAsync().catch(() => '');
                if (extra && isEncryptedSecretEnvelope(extra)) {
                    sealed = extra;
                    setMeta(WORKSPACE_TOKEN_VAULT_META_KEY, sealed);
                }
            }
            if (sealed && isEncryptedSecretEnvelope(sealed)) {
                const extraKeys = typeof fallbackSealKeys === 'function'
                    ? await Promise.resolve(fallbackSealKeys())
                    : Array.isArray(fallbackSealKeys)
                        ? fallbackSealKeys
                        : [];
                const candidates = [await resolveVaultSealKey(), ...extraKeys].filter(Boolean);
                let decoded = null;
                for (const k of candidates) {
                    try {
                        decoded = await decryptSecretPayloadAsync(sealed, k);
                        break;
                    }
                    catch { }
                }
                cachedWorkspaceVault = decoded ? normalizeWorkspaceVaultStore(decoded) : createEmptyWorkspaceVault();
            }
            else {
                cachedWorkspaceVault = createEmptyWorkspaceVault();
            }
            workspaceVaultLoaded = true;
            return cachedWorkspaceVault;
        })().finally(() => {
            workspaceVaultLoadPromise = null;
        });
        return workspaceVaultLoadPromise;
    };
    const saveWorkspaceVaultAsync = async (nextVault, nowIso = new Date().toISOString()) => {
        const normalized = normalizeWorkspaceVaultStore(nextVault);
        cachedWorkspaceVault = normalized;
        workspaceVaultLoaded = true;
        const sealed = await encryptSecretPayloadAsync(normalized, await resolveVaultSealKey());
        setMeta(WORKSPACE_TOKEN_VAULT_META_KEY, sealed, nowIso);
        if (typeof saveExtraVaultEncAsync === 'function') {
            const p = Promise.resolve(saveExtraVaultEncAsync(sealed, nowIso)).catch(() => { });
            scheduleBg(p);
        }
        return normalized;
    };
    const getWorkspaceVaultStatusesSync = ({ packId = '', slotDefs = null, nowMs = Date.now() } = {}) => {
        const pack = getActiveDomainPack(packId);
        return summarizeVaultSlotStatuses(cachedWorkspaceVault, {
            packId: pack.id,
            slotDefs: slotDefs || pack.workspaceSlots,
            nowMs,
        });
    };
    const getWorkspaceVaultStatusesAsync = async ({ packId = '', slotDefs = null, nowMs = Date.now() } = {}) => {
        await loadWorkspaceVaultAsync();
        return getWorkspaceVaultStatusesSync({ packId, slotDefs, nowMs });
    };
    const emitWorkspaceVaultBroadcast = (packId = '') => {
        const pack = getActiveDomainPack(packId);
        const statuses = getWorkspaceVaultStatusesSync({ packId: pack.id, slotDefs: pack.workspaceSlots });
        emitBroadcast({
            type: 'workspace_vault_updated',
            packId: pack.id,
            statuses,
        });
        return statuses;
    };
    const upsertWorkspaceVaultTokensAsync = async (entries = [], { packId = '', slotDefs = null, nowMs = Date.now() } = {}) => {
        const vault = await loadWorkspaceVaultAsync();
        const pack = getActiveDomainPack(packId);
        const up = upsertVaultSlotRecords(vault, entries, {
            packId: pack.id,
            slotDefs: slotDefs || pack.workspaceSlots,
            nowMs,
        });
        if (up.updatedSlots.length > 0) {
            const nowIso = new Date(nowMs).toISOString();
            await saveWorkspaceVaultAsync(up.vault, nowIso);
            invalidatePrewarmCaches('vault_tokens_upserted', nowMs);
            bumpRevision(nowIso);
            const statuses = emitWorkspaceVaultBroadcast(pack.id);
            return { ok: true, updatedSlots: up.updatedSlots, packId: pack.id, statuses };
        }
        return {
            ok: false,
            updatedSlots: [],
            packId: pack.id,
            statuses: getWorkspaceVaultStatusesSync({ packId: pack.id, slotDefs: pack.workspaceSlots, nowMs }),
        };
    };
    const markVaultedSlotExpiredAsync = async ({ packId = '', slot = '', reason = 'Google Workspace access token expired', nowMs = Date.now(), } = {}) => {
        const vault = await loadWorkspaceVaultAsync();
        const pack = getActiveDomainPack(packId);
        const res = markVaultSlotExpired(vault, {
            packId: pack.id,
            slot,
            reason,
            nowMs,
        });
        if (res.changed) {
            const nowIso = new Date(nowMs).toISOString();
            await saveWorkspaceVaultAsync(res.vault, nowIso);
            invalidatePrewarmCaches('vault_slot_expired', nowMs);
            bumpRevision(nowIso);
            emitWorkspaceVaultBroadcast(pack.id);
        }
        if (res.shouldNotify) {
            const slotCfg = (pack.workspaceSlots || []).find((s) => s.id === String(slot || '').trim().toLowerCase());
            const slotLabel = slotCfg?.label || slot;
            const acctHint = res.record?.email ? ` (${res.record.email})` : '';
            addNotification({
                kind: 'workspace_auth_expired',
                title: `Reconnect Google Workspace · ${slotLabel}`,
                body: `${slotLabel}${acctHint} access token expired during background sync. Click Sign In → Reconnect to restore live Calendar/Gmail/Tasks access.`,
                url: '/?mode=home&openWorkspaceAuth=1',
            });
        }
        return {
            ok: true,
            changed: res.changed,
            notified: res.shouldNotify,
            statuses: getWorkspaceVaultStatusesSync({ packId: pack.id, slotDefs: pack.workspaceSlots, nowMs }),
        };
    };
    const deleteVaultedSlotTokenAsync = async ({ packId = '', slot = '', nowMs = Date.now() } = {}) => {
        const vault = await loadWorkspaceVaultAsync();
        const pack = getActiveDomainPack(packId);
        const rem = removeVaultSlotRecord(vault, { packId: pack.id, slot, nowMs });
        if (rem.removed) {
            const nowIso = new Date(nowMs).toISOString();
            await saveWorkspaceVaultAsync(rem.vault, nowIso);
            invalidatePrewarmCaches('vault_slot_deleted', nowMs);
            bumpRevision(nowIso);
        }
        const statuses = emitWorkspaceVaultBroadcast(pack.id);
        return { ok: true, removed: rem.removed, packId: pack.id, statuses };
    };
    const inflightTokenRefreshes = new Map();
    const resolveVaultedTokensAsync = async ({ packId = '', slotDefs = null, nowMs = Date.now(), refreshGoogleTokenFn = null, } = {}) => {
        let vault = await loadWorkspaceVaultAsync();
        const pack = getActiveDomainPack(packId);
        const resolved = resolveActiveVaultTokensForPack(vault, {
            packId: pack.id,
            slotDefs: slotDefs || pack.workspaceSlots,
            nowMs,
        });
        let vaultDirty = false;
        const tokensOut = { ...resolved.tokens };
        const refreshedSlotIds = new Set();
        const googleClientId = String(readEnv('GOOGLE_CLIENT_ID') || '').trim();
        const googleClientSecret = String(readEnv('GOOGLE_CLIENT_SECRET') || '').trim();
        const doRefreshFn = typeof refreshGoogleTokenFn === 'function'
            ? refreshGoogleTokenFn
            : (googleClientId && googleClientSecret
                ? ({ refreshToken }) => refreshGoogleOAuthAccessToken({
                    refreshToken,
                    clientId: googleClientId,
                    clientSecret: googleClientSecret,
                    fetchImpl,
                    nowMs,
                })
                : null);
        if (doRefreshFn && Array.isArray(resolved.refreshCandidates) && resolved.refreshCandidates.length > 0) {
            for (const cand of resolved.refreshCandidates) {
                const flightKey = `${pack.id}:${cand.slot}`;
                let reqPromise = inflightTokenRefreshes.get(flightKey);
                if (!reqPromise) {
                    reqPromise = Promise.resolve(doRefreshFn({
                        packId: pack.id,
                        slot: cand.slot,
                        refreshToken: cand.refreshToken,
                        nowMs,
                    })).finally(() => {
                        inflightTokenRefreshes.delete(flightKey);
                    });
                    inflightTokenRefreshes.set(flightKey, reqPromise);
                }
                const refRes = await reqPromise.catch((err) => ({ ok: false, revoked: false, error: String(err?.message || 'Refresh failed') }));
                if (refRes?.ok && refRes.accessToken) {
                    const up = upsertVaultSlotRecords(vault, [
                        {
                            packId: pack.id,
                            slot: cand.slot,
                            accessToken: refRes.accessToken,
                            refreshToken: refRes.refreshToken || cand.refreshToken,
                            expiresAtMs: refRes.expiresAtMs,
                            lastRefreshedAtMs: refRes.lastRefreshedAtMs || nowMs,
                            source: 'google_oauth_offline',
                            authMode: 'google_offline',
                        },
                    ], { packId: pack.id, slotDefs: slotDefs || pack.workspaceSlots, nowMs });
                    if (up.updatedSlots.length > 0) {
                        vault = up.vault;
                        vaultDirty = true;
                        tokensOut[cand.slot] = refRes.accessToken;
                        refreshedSlotIds.add(cand.slot);
                    }
                }
                else if (refRes?.revoked) {
                    const m = markVaultSlotExpired(vault, {
                        packId: pack.id,
                        slot: cand.slot,
                        reason: refRes.error || 'Google refresh token was revoked (invalid_grant)',
                        revoked: true,
                        nowMs,
                    });
                    if (m.changed) {
                        vault = m.vault;
                        vaultDirty = true;
                    }
                    delete tokensOut[cand.slot];
                    if (m.shouldNotify) {
                        const acctHint = cand.email ? ` (${cand.email})` : '';
                        addNotification({
                            kind: 'workspace_auth_expired',
                            title: `Reconnect Google Workspace · ${cand.label || cand.slot}`,
                            body: `${cand.label || cand.slot}${acctHint} offline refresh grant was revoked or expired. Reconnect in Google Workspace Accounts.`,
                            url: '/?mode=home&openWorkspaceAuth=1',
                        });
                    }
                }
                else if (refRes?.error && vault.packs[pack.id]?.[cand.slot]) {
                    vault.packs[pack.id][cand.slot].refreshError = String(refRes.error).slice(0, 200);
                    vaultDirty = true;
                }
            }
        }
        for (const exp of resolved.expiredSlots) {
            if (refreshedSlotIds.has(exp.slot))
                continue;
            const m = markVaultSlotExpired(vault, {
                packId: pack.id,
                slot: exp.slot,
                reason: 'Google OAuth 1h token expired',
                nowMs,
            });
            if (m.changed) {
                vault = m.vault;
                vaultDirty = true;
            }
            if (m.shouldNotify) {
                const acctHint = exp.email ? ` (${exp.email})` : '';
                addNotification({
                    kind: 'workspace_auth_expired',
                    title: `Reconnect Google Workspace · ${exp.label || exp.slot}`,
                    body: `${exp.label || exp.slot}${acctHint} OAuth token expired. Reconnect in Google Workspace Accounts to resume unattended sync.`,
                    url: '/?mode=home&openWorkspaceAuth=1',
                });
            }
        }
        for (const soon of resolved.expiringSoonSlots) {
            if (refreshedSlotIds.has(soon.slot))
                continue;
            const sRes = markVaultSlotExpiringNotified(vault, {
                packId: pack.id,
                slot: soon.slot,
                nowMs,
            });
            if (sRes.changed) {
                vault = sRes.vault;
                vaultDirty = true;
            }
            if (sRes.shouldNotify) {
                const minsLeft = Math.max(1, Math.ceil((Number(soon.ttlRemainingMs) || 0) / 60_000));
                addNotification({
                    kind: 'workspace_token_expiring',
                    title: `Google Token Expiring Soon · ${soon.label || soon.slot}`,
                    body: `${soon.label || soon.slot} expires in ~${minsLeft}m. Reconnect soon to keep background routines uninterrupted.`,
                    url: '/?mode=home&openWorkspaceAuth=1',
                });
            }
        }
        if (vaultDirty) {
            await saveWorkspaceVaultAsync(vault, new Date(nowMs).toISOString());
            emitWorkspaceVaultBroadcast(pack.id);
        }
        return tokensOut;
    };
    let cachedCredentialVault = createEmptyCredentialVault();
    let credentialVaultLoaded = false;
    let credentialVaultLoadPromise = null;
    const loadCredentialVaultAsync = async (force = false) => {
        if (credentialVaultLoaded && !force)
            return cachedCredentialVault;
        if (credentialVaultLoadPromise && !force)
            return credentialVaultLoadPromise;
        credentialVaultLoadPromise = (async () => {
            const sealed = getMeta(CREDENTIAL_VAULT_META_KEY, '');
            if (sealed && isEncryptedSecretEnvelope(sealed)) {
                const extraKeys = typeof fallbackSealKeys === 'function'
                    ? await Promise.resolve(fallbackSealKeys())
                    : Array.isArray(fallbackSealKeys)
                        ? fallbackSealKeys
                        : [];
                const candidates = [await resolveVaultSealKey(), ...extraKeys].filter(Boolean);
                let decoded = null;
                for (const k of candidates) {
                    try {
                        decoded = await decryptSecretPayloadAsync(sealed, k);
                        break;
                    }
                    catch { }
                }
                cachedCredentialVault = decoded ? normalizeCredentialVaultStore(decoded) : createEmptyCredentialVault();
            }
            else {
                cachedCredentialVault = createEmptyCredentialVault();
            }
            credentialVaultLoaded = true;
            return cachedCredentialVault;
        })().finally(() => {
            credentialVaultLoadPromise = null;
        });
        return credentialVaultLoadPromise;
    };
    const saveCredentialVaultAsync = async (nextVault, nowIso = new Date().toISOString()) => {
        const normalized = normalizeCredentialVaultStore(nextVault);
        cachedCredentialVault = normalized;
        credentialVaultLoaded = true;
        const sealed = await encryptSecretPayloadAsync(normalized, await resolveVaultSealKey());
        setMeta(CREDENTIAL_VAULT_META_KEY, sealed, nowIso);
        bumpRevision(nowIso);
        return normalized;
    };
    const listCredentialEntriesSync = ({ targetUrl = '' } = {}) => {
        return listRedactedCredentialEntries(cachedCredentialVault, { targetUrl });
    };
    const listCredentialEntriesAsync = async ({ targetUrl = '' } = {}) => {
        const vault = await loadCredentialVaultAsync();
        return listRedactedCredentialEntries(vault, { targetUrl });
    };
    const upsertCredentialEntryAsync = async (input = {}, { nowMs = Date.now() } = {}) => {
        const vault = await loadCredentialVaultAsync();
        const res = upsertCredentialEntryInVault(vault, input, { nowMs });
        if (!res.ok) {
            return { ok: false, error: res.error };
        }
        await saveCredentialVaultAsync(res.vault, new Date(nowMs).toISOString());
        const entries = listRedactedCredentialEntries(res.vault);
        emitBroadcast({ type: 'credential_vault_updated', entries });
        return { ok: true, entry: res.redacted, entries };
    };
    const deleteCredentialEntryAsync = async (entryId = '', { nowMs = Date.now() } = {}) => {
        const vault = await loadCredentialVaultAsync();
        const res = deleteCredentialEntryFromVault(vault, entryId, { nowMs });
        if (res.removed) {
            await saveCredentialVaultAsync(res.vault, new Date(nowMs).toISOString());
        }
        const entries = listRedactedCredentialEntries(res.vault);
        if (res.removed) {
            emitBroadcast({ type: 'credential_vault_updated', entries });
        }
        return { ok: true, removed: res.removed, entries };
    };
    const getCredentialEntryForServerAsync = async ({ entryId = '', targetUrl = '' } = {}) => {
        const vault = await loadCredentialVaultAsync();
        const cleanId = String(entryId || '').trim();
        const candidates = cleanId
            ? vault.entries.filter((e) => e.id === cleanId)
            : vault.entries.filter((e) => !targetUrl || isOriginAllowedForCredential(targetUrl, e.allowedOrigins));
        const entry = candidates[0] || null;
        if (!entry) {
            return { ok: false, error: cleanId ? 'Credential entry not found.' : 'No credential entry matches the target origin.' };
        }
        if (targetUrl && !isOriginAllowedForCredential(targetUrl, entry.allowedOrigins)) {
            return { ok: false, error: `Origin mismatch: "${targetUrl}" is not inside credential "${entry.label}" allowedOrigins.` };
        }
        return { ok: true, entry };
    };
    const saveScheduleDigestPayload = (raw = {}, nowIso = new Date().toISOString()) => {
        const safeDigest = {
            version: Number(raw?.version || 1),
            updatedAt: nowIso,
            slots: raw?.slots && typeof raw.slots === 'object'
                ? Object.fromEntries(Object.entries(raw.slots).map(([k, v]) => [
                    String(k).slice(0, 24),
                    { label: String(v?.label || k).slice(0, 40), email: String(v?.email || '').slice(0, 120), connected: Boolean(v?.connected) },
                ]))
                : {},
            upcomingEvents: Array.isArray(raw?.upcomingEvents) ? raw.upcomingEvents.slice(0, 12) : [],
            dueTasks: Array.isArray(raw?.dueTasks) ? raw.dueTasks.slice(0, 12) : [],
            examAlerts: Array.isArray(raw?.examAlerts) ? raw.examAlerts.slice(0, 10) : [],
            weakTopics: Array.isArray(raw?.weakTopics) ? raw.weakTopics.slice(0, 8) : [],
        };
        const serialized = JSON.stringify(safeDigest);
        if (typeof saveScheduleDigestDoc === 'function') {
            scheduleBg(saveScheduleDigestDoc(serialized, nowIso, safeDigest));
        }
        else {
            sql.run('INSERT INTO workspace_docs (key_path, content, updated_at) VALUES (?, ?, ?) ON CONFLICT(key_path) DO UPDATE SET content=excluded.content, updated_at=excluded.updated_at', 'workspace/schedule_digest.json', serialized, nowIso);
        }
        try {
            docHistory.commitDoc({
                keyPath: 'workspace/schedule_digest.json',
                content: serialized,
                source: 'schedule_digest',
                reason: 'Morning brief / workspace schedule digest sync',
                updatedAt: nowIso,
                updateWorkspaceDocs: false,
            });
        }
        catch { }
        try {
            const nowMs = Date.parse(nowIso) || Date.now();
            const diff = kgStore.computeAndRecordSourceDiff({
                sourceKind: 'workspace_doc',
                sourceKey: 'workspace/schedule_digest.json',
                stateObj: {
                    upcomingEvents: safeDigest.upcomingEvents,
                    dueTasks: safeDigest.dueTasks,
                    examAlerts: safeDigest.examAlerts,
                    weakTopics: safeDigest.weakTopics,
                },
                nowMs,
            });
            if (diff.changed) {
                const updates = extractGraphUpdatesFromWorkspaceDoc({
                    keyPath: 'workspace/schedule_digest.json',
                    digest: safeDigest,
                    nowMs,
                });
                kgStore.upsertGraphUpdates({ ...updates, nowMs });
            }
        }
        catch { }
        emitBroadcast({ type: 'schedule_digest_updated', updatedAt: nowIso });
        return safeDigest;
    };
    const refreshScheduleDigestFromVaultAsync = async ({ force = false, packId = '' } = {}) => {
        if (autoDigestRefreshPromise)
            return autoDigestRefreshPromise;
        autoDigestRefreshPromise = (async () => {
            const nowMs = Date.now();
            if (!force && nowMs - lastAutoDigestAttemptMs < 3 * 60_000) {
                return { ok: true, skipped: 'throttle' };
            }
            const pack = getActiveDomainPack(packId);
            const tokensMap = await resolveVaultedTokensAsync({
                packId: pack.id,
                slotDefs: pack.workspaceSlots,
                nowMs,
            });
            if (Object.keys(tokensMap).length === 0) {
                return { ok: true, skipped: 'no_tokens' };
            }
            if (!force) {
                let updatedMs = 0;
                if (typeof readScheduleDigestTimestampMs === 'function') {
                    updatedMs = Number(await Promise.resolve(readScheduleDigestTimestampMs())) || 0;
                }
                else {
                    const existingRow = sql.get('SELECT updated_at FROM workspace_docs WHERE key_path = ?', 'workspace/schedule_digest.json');
                    updatedMs = existingRow?.updated_at ? Date.parse(existingRow.updated_at) : 0;
                }
                if (Number.isFinite(updatedMs) && updatedMs > 0 && nowMs - updatedMs < autoDigestStaleMs) {
                    return { ok: true, skipped: 'fresh' };
                }
            }
            lastAutoDigestAttemptMs = nowMs;
            let weakTopics = [];
            let recentMistakes = [];
            if (typeof getWeakRadar === 'function') {
                try {
                    const radar = await getWeakRadar();
                    weakTopics = radar?.topTopics || [];
                    recentMistakes = radar?.mistakes || [];
                }
                catch { }
            }
            const statuses = getWorkspaceVaultStatusesSync({ packId: pack.id, slotDefs: pack.workspaceSlots, nowMs });
            const connectedSlotProfiles = Object.fromEntries(statuses.map(s => [s.slot, { email: s.email, displayName: s.displayName, connected: s.connected }]));
            const brief = await executeMorningBriefSync({
                tokensMap,
                focusSlot: 'all',
                weakTopics,
                recentMistakes,
                connectedSlotProfiles,
                slotDefs: pack.workspaceSlots,
                pack,
                fetchFn: fetchImpl,
            });
            if (Array.isArray(brief?.authExpiredSlots) && brief.authExpiredSlots.length > 0) {
                for (const expSlot of brief.authExpiredSlots) {
                    await markVaultedSlotExpiredAsync({
                        packId: pack.id,
                        slot: expSlot,
                        reason: brief?.slotSummaries?.[expSlot]?.error || 'Google Workspace access token expired (401)',
                        nowMs,
                    });
                }
            }
            const nowIso = new Date(nowMs).toISOString();
            const digest = buildScheduleDigest({
                slotStates: brief?.slotSummaries || connectedSlotProfiles,
                morningBrief: brief,
                slotDefs: pack.workspaceSlots,
                pack,
                nowIso,
            });
            const saved = await saveScheduleDigestPayload(digest, nowIso);
            savePrewarmedMorningBrief({
                brief,
                focusSlot: 'all',
                packId: pack.id,
                warmedAtMs: nowMs,
                source: 'digest_sync',
            });
            return { ok: true, refreshed: true, updatedAt: saved.updatedAt, brief, digest: saved };
        })().finally(() => {
            autoDigestRefreshPromise = null;
        });
        return autoDigestRefreshPromise;
    };
    let routineEventColEnsured = false;
    const ensureRoutineEventCol = () => {
        if (routineEventColEnsured)
            return;
        routineEventColEnsured = true;
        try {
            const cols = sql.all('PRAGMA table_info(routines)');
            if (Array.isArray(cols) && !cols.some(c => c?.name === 'event_source_json')) {
                sql.exec("ALTER TABLE routines ADD COLUMN event_source_json TEXT NOT NULL DEFAULT '{}'");
            }
        }
        catch { }
    };
    let sharesTableEnsured = false;
    const ensureSharesTable = () => {
        if (sharesTableEnsured)
            return;
        sharesTableEnsured = true;
        try {
            sql.exec("CREATE TABLE IF NOT EXISTS shares (token TEXT PRIMARY KEY, title TEXT NOT NULL, role TEXT NOT NULL DEFAULT 'worker', data_json TEXT NOT NULL, created_at TEXT NOT NULL)");
        }
        catch { }
    };
    const listRoutines = () => {
        ensureRoutineEventCol();
        return sql
            .all('SELECT * FROM routines ORDER BY updated_at DESC')
            .map(r => {
            let allowedConnectors = [];
            try {
                allowedConnectors = JSON.parse(r.allowed_connectors_json || '[]');
            }
            catch { }
            let rawEventSource = {};
            try {
                rawEventSource = JSON.parse(r.event_source_json || '{}');
            }
            catch { }
            const normEventSource = normalizeRoutineEventSource(rawEventSource);
            const normConnectors = normalizeAllowedConnectors(allowedConnectors);
            const codeLoopEnabled = ['github', 'ci', 'regression'].includes(normEventSource.provider)
                || normConnectors.includes('coding')
                || normConnectors.includes('coding:*');
            return {
                id: r.id,
                title: r.title,
                enabled: Boolean(r.enabled),
                scheduleKind: r.schedule_kind,
                scheduleValue: r.schedule_value,
                timezoneOffsetMin: Number(r.timezone_offset_min ?? 330),
                goalPrompt: r.goal_prompt,
                topicScope: r.topic_scope,
                targetRole: r.target_role,
                allowedConnectors: normConnectors,
                notifyMode: r.notify_mode,
                eventSource: normEventSource,
                codeLoopConfig: {
                    enabled: codeLoopEnabled,
                    maxLoopDays: Math.max(1, Math.min(30, Math.trunc(Number(normEventSource.maxLoopDays) || 30))),
                    autoOpenDraftPr: normEventSource.draftPr !== false,
                    requireVerification: normEventSource.requireVerification !== false,
                    baseBranch: String(normEventSource.baseBranch || ''),
                    maxIterations: Math.max(1, Math.min(30, Math.trunc(Number(normEventSource.maxIterations) || 8))),
                },
                hasWebhookSecret: Boolean(r.webhook_secret),
                lastRunAt: r.last_run_at,
                nextRunMs: Number(r.next_run_ms || 0),
                lastJobId: r.last_job_id,
                lastStatus: r.last_status,
                updatedAt: r.updated_at,
            };
        });
    };
    const upsertRoutineRecord = (input) => {
        ensureRoutineEventCol();
        const nowMs = Date.now();
        const norm = normalizeRoutineRecord(input, nowMs);
        if (!norm.webhookSecret) {
            const existing = sql.get('SELECT webhook_secret FROM routines WHERE id = ?', norm.id);
            norm.webhookSecret = existing?.webhook_secret || randomTokenBase64Url(16);
        }
        sql.run(`INSERT INTO routines (id, title, enabled, schedule_kind, schedule_value, timezone_offset_min, goal_prompt, topic_scope, target_role, allowed_connectors_json, notify_mode, event_source_json, webhook_secret, last_run_at, next_run_ms, last_job_id, last_status, updated_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
       ON CONFLICT(id) DO UPDATE SET title=excluded.title, enabled=excluded.enabled, schedule_kind=excluded.schedule_kind, schedule_value=excluded.schedule_value, timezone_offset_min=excluded.timezone_offset_min, goal_prompt=excluded.goal_prompt, topic_scope=excluded.topic_scope, target_role=excluded.target_role, allowed_connectors_json=excluded.allowed_connectors_json, notify_mode=excluded.notify_mode, event_source_json=excluded.event_source_json, webhook_secret=excluded.webhook_secret, next_run_ms=excluded.next_run_ms, updated_at=excluded.updated_at`, norm.id, norm.title, norm.enabled ? 1 : 0, norm.scheduleKind, norm.scheduleValue, norm.timezoneOffsetMin, norm.goalPrompt, norm.topicScope, norm.targetRole, JSON.stringify(norm.allowedConnectors), norm.notifyMode, JSON.stringify(norm.eventSource || {}), norm.webhookSecret, norm.lastRunAt, norm.nextRunMs, norm.lastJobId, norm.lastStatus, norm.updatedAt);
        const saved = listRoutines().find(r => r.id === norm.id);
        if (typeof onScheduleMutated === 'function') {
            try {
                onScheduleMutated({ kind: 'routine', id: norm.id, nextRunMs: norm.nextRunMs });
            }
            catch { }
        }
        return { ...saved, webhookSecret: norm.webhookSecret };
    };
    const revealRoutineWebhookSecret = (routineId) => {
        const cleanId = String(routineId || '').trim();
        const row = sql.get('SELECT id, webhook_secret FROM routines WHERE id = ?', cleanId);
        if (!row)
            return null;
        let secret = String(row.webhook_secret || '').trim();
        if (!secret) {
            secret = randomTokenBase64Url(16);
            sql.run('UPDATE routines SET webhook_secret = ?, updated_at = ? WHERE id = ?', secret, new Date().toISOString(), cleanId);
        }
        return { id: row.id, webhookSecret: secret };
    };
    const rotateRoutineWebhookSecret = (routineId) => {
        const cleanId = String(routineId || '').trim();
        const row = sql.get('SELECT id FROM routines WHERE id = ?', cleanId);
        if (!row)
            return null;
        const nextSecret = randomTokenBase64Url(18);
        const nowIso = new Date().toISOString();
        sql.run('UPDATE routines SET webhook_secret = ?, updated_at = ? WHERE id = ?', nextSecret, nowIso, cleanId);
        bumpRevision(nowIso);
        return { id: row.id, webhookSecret: nextSecret, updatedAt: nowIso };
    };
    let routineRunsTableEnsured = false;
    const ensureRoutineRunsTable = () => {
        if (routineRunsTableEnsured)
            return;
        routineRunsTableEnsured = true;
        try {
            sql.exec(`
        CREATE TABLE IF NOT EXISTS routine_runs (
          run_id TEXT PRIMARY KEY,
          routine_id TEXT NOT NULL,
          thread_id TEXT NOT NULL,
          target_role TEXT NOT NULL DEFAULT 'worker',
          job_id TEXT NOT NULL DEFAULT '',
          trigger_source TEXT NOT NULL DEFAULT 'schedule',
          status TEXT NOT NULL DEFAULT 'running',
          started_at TEXT NOT NULL,
          started_at_ms INTEGER NOT NULL DEFAULT 0,
          finished_at TEXT NOT NULL DEFAULT '',
          finished_at_ms INTEGER NOT NULL DEFAULT 0,
          duration_ms INTEGER NOT NULL DEFAULT 0,
          model_used TEXT NOT NULL DEFAULT '',
          summary TEXT NOT NULL DEFAULT '',
          output_text TEXT NOT NULL DEFAULT '',
          tool_calls_json TEXT NOT NULL DEFAULT '[]',
          findings_hash TEXT NOT NULL DEFAULT '',
          delivery_status TEXT NOT NULL DEFAULT 'pending',
          error TEXT NOT NULL DEFAULT ''
        )
      `);
        }
        catch { }
    };
    const createRoutineRunEntry = (raw = {}, nowMs = Date.now()) => {
        ensureRoutineRunsTable();
        const norm = normalizeRoutineRunRecord({
            ...raw,
            runId: raw.runId || makeUid('rrun'),
            startedAtMs: raw.startedAtMs || nowMs,
            startedAt: raw.startedAt || new Date(nowMs).toISOString(),
            status: raw.status || 'running',
        }, nowMs);
        sql.run(`INSERT INTO routine_runs (
        run_id, routine_id, thread_id, target_role, job_id, trigger_source, status,
        started_at, started_at_ms, finished_at, finished_at_ms, duration_ms,
        model_used, summary, output_text, tool_calls_json, findings_hash, delivery_status, error
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
      ON CONFLICT(run_id) DO UPDATE SET
        job_id=CASE WHEN excluded.job_id != '' THEN excluded.job_id ELSE routine_runs.job_id END,
        status=CASE WHEN routine_runs.status = 'running' THEN excluded.status ELSE routine_runs.status END,
        model_used=CASE WHEN routine_runs.model_used = '' THEN excluded.model_used ELSE routine_runs.model_used END,
        summary=CASE WHEN routine_runs.status = 'running' AND excluded.summary != '' THEN excluded.summary ELSE routine_runs.summary END,
        output_text=CASE WHEN routine_runs.output_text = '' THEN excluded.output_text ELSE routine_runs.output_text END`, norm.runId, norm.routineId, norm.threadId, norm.targetRole, norm.jobId, norm.triggerSource, norm.status, norm.startedAt, norm.startedAtMs, norm.finishedAt, norm.finishedAtMs, norm.durationMs, norm.modelUsed, norm.summary, norm.outputText, JSON.stringify(norm.toolCalls || []), norm.findingsHash, norm.deliveryStatus, norm.error);
        return norm;
    };
    const settleRoutineRunEntry = (runId = '', patch = {}, nowMs = Date.now()) => {
        ensureRoutineRunsTable();
        const cleanId = String(runId || '').trim();
        if (!cleanId)
            return null;
        const existing = sql.get('SELECT * FROM routine_runs WHERE run_id = ?', cleanId);
        if (!existing)
            return null;
        const finishedAtMs = Number(patch.finishedAtMs) || nowMs;
        const startedAtMs = Number(existing.started_at_ms) || Date.parse(existing.started_at || '') || nowMs;
        const durationMs = Math.max(0, finishedAtMs - startedAtMs);
        const outputText = String(patch.outputText ?? existing.output_text ?? '').slice(0, 48_000);
        const summary = String(patch.summary || outputText.slice(0, 260) || existing.summary || '')
            .replace(/\s+/g, ' ')
            .trim()
            .slice(0, 280);
        const status = ['completed', 'failed', 'abstained', 'waiting_approval', 'running'].includes(String(patch.status || ''))
            ? String(patch.status)
            : 'completed';
        const toolCallsJson = Array.isArray(patch.toolCalls)
            ? JSON.stringify(patch.toolCalls.slice(0, 32))
            : String(patch.toolCallsJson ?? existing.tool_calls_json ?? '[]');
        sql.run(`UPDATE routine_runs SET
        status = ?,
        finished_at = ?,
        finished_at_ms = ?,
        duration_ms = ?,
        model_used = ?,
        summary = ?,
        output_text = ?,
        tool_calls_json = ?,
        findings_hash = ?,
        delivery_status = ?,
        error = ?
       WHERE run_id = ?`, status, new Date(finishedAtMs).toISOString(), finishedAtMs, durationMs, String(patch.modelUsed ?? existing.model_used ?? '').slice(0, 80), summary, outputText, toolCallsJson, String(patch.findingsHash ?? existing.findings_hash ?? '').slice(0, 80), String(patch.deliveryStatus ?? existing.delivery_status ?? 'delivered').slice(0, 32), String(patch.error ?? existing.error ?? '').slice(0, 400), cleanId);
        const updated = sql.get('SELECT * FROM routine_runs WHERE run_id = ?', cleanId);
        return updated ? normalizeRoutineRunRecord(updated, nowMs) : null;
    };
    const listRoutineRuns = (routineId = '', limit = 40) => {
        ensureRoutineRunsTable();
        const cleanId = String(routineId || '').trim();
        const rows = cleanId
            ? sql.all('SELECT * FROM routine_runs WHERE routine_id = ? ORDER BY started_at_ms DESC LIMIT ?', cleanId, Math.max(1, Math.min(100, Number(limit) || 40)))
            : sql.all('SELECT * FROM routine_runs ORDER BY started_at_ms DESC LIMIT ?', Math.max(1, Math.min(100, Number(limit) || 40)));
        return rows.map(r => normalizeRoutineRunRecord(r));
    };
    const getRoutineRunEntry = (routineId = '', runId = '') => {
        ensureRoutineRunsTable();
        const cleanRun = String(runId || '').trim();
        if (!cleanRun)
            return null;
        const row = routineId
            ? sql.get('SELECT * FROM routine_runs WHERE routine_id = ? AND run_id = ?', String(routineId).trim(), cleanRun)
            : sql.get('SELECT * FROM routine_runs WHERE run_id = ?', cleanRun);
        return row ? normalizeRoutineRunRecord(row) : null;
    };
    const createShareRecord = (snapshotInput = {}) => {
        ensureSharesTable();
        const cleanToken = String(snapshotInput.token || makeUid('sh')).replace(/[^a-zA-Z0-9_-]/g, '').slice(0, 64)
            || `sh_${Date.now().toString(36)}`;
        const nowIso = new Date().toISOString();
        const title = String(snapshotInput.title || 'Shared Deliverable').trim().slice(0, 140) || 'Shared Deliverable';
        const role = snapshotInput.role === 'coordinator' ? 'coordinator' : 'worker';
        const snapshot = {
            schema: 'ai-kb-share-v1',
            token: cleanToken,
            title,
            role,
            updatedAt: String(snapshotInput.updatedAt || nowIso.slice(0, 10)),
            sharedAt: nowIso,
            nodes: Array.isArray(snapshotInput.nodes) ? snapshotInput.nodes.slice(-40) : [],
            artifacts: Array.isArray(snapshotInput.artifacts) ? snapshotInput.artifacts.slice(0, 10) : [],
        };
        sql.run(`INSERT INTO shares (token, title, role, data_json, created_at) VALUES (?, ?, ?, ?, ?)
       ON CONFLICT(token) DO UPDATE SET title=excluded.title, role=excluded.role, data_json=excluded.data_json`, cleanToken, title, role, JSON.stringify(snapshot), nowIso);
        return snapshot;
    };
    const getShareRecord = (token) => {
        ensureSharesTable();
        const clean = String(token || '').trim().replace(/[^a-zA-Z0-9_-]/g, '');
        if (!clean)
            return null;
        const row = sql.get('SELECT data_json FROM shares WHERE token = ?', clean);
        if (!row)
            return null;
        try {
            return JSON.parse(row.data_json);
        }
        catch {
            return null;
        }
    };
    const deleteShareRecord = (token) => {
        ensureSharesTable();
        const clean = String(token || '').trim().replace(/[^a-zA-Z0-9_-]/g, '');
        if (!clean)
            return false;
        const res = sql.run('DELETE FROM shares WHERE token = ?', clean);
        return Number(res?.changes || 0) > 0;
    };
    const createReminder = ({ threadId = 'thread-coordinator', message = 'Workspace check-in', delayMs = 3_600_000, fireAtMs = 0 } = {}) => {
        const id = makeUid('rem');
        const createdAt = new Date().toISOString();
        const targetMs = Number.isFinite(Number(fireAtMs)) && Number(fireAtMs) > Date.now()
            ? Number(fireAtMs)
            : Date.now() + Math.max(5_000, Math.min(30 * 86_400_000, Number(delayMs) || 3_600_000));
        sql.run("INSERT INTO reminders (id, thread_id, message, fire_at_ms, status, created_at) VALUES (?, ?, ?, ?, 'pending', ?)", id, String(threadId).slice(0, 80), String(message).trim().slice(0, 240), targetMs, createdAt);
        if (typeof onScheduleMutated === 'function') {
            try {
                onScheduleMutated({ kind: 'reminder', id, fireAtMs: targetMs });
            }
            catch { }
        }
        return { id, threadId, message, fireAtMs: targetMs, status: 'pending', createdAt };
    };
    const listReminders = (limit = 50) => sql
        .all('SELECT id, thread_id, message, fire_at_ms, status, created_at FROM reminders ORDER BY fire_at_ms ASC LIMIT ?', limit)
        .map(r => ({
        id: r.id,
        threadId: r.thread_id,
        message: r.message,
        fireAtMs: Number(r.fire_at_ms) || 0,
        status: r.status,
        createdAt: r.created_at,
    }));
    const listFollowups = ({ status = 'pending', limit = 50 } = {}) => {
        const rows = status && status !== 'all'
            ? sql.all('SELECT * FROM followups WHERE status = ? ORDER BY due_at_ms ASC LIMIT ?', status, limit)
            : sql.all('SELECT * FROM followups ORDER BY due_at_ms ASC LIMIT ?', limit);
        return rows.map(r => ({
            id: r.id,
            threadId: r.thread_id,
            targetRole: r.target_role,
            dueAtMs: Number(r.due_at_ms),
            prompt: r.prompt,
            reason: r.reason,
            status: r.status,
            createdAt: r.created_at,
        }));
    };
    const addFollowup = (raw = {}) => {
        const nowMs = Date.now();
        const norm = normalizeFollowupItem(raw, nowMs);
        sql.run(`INSERT INTO followups (id, thread_id, target_role, due_at_ms, prompt, reason, status, created_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?)
       ON CONFLICT(id) DO UPDATE SET due_at_ms=excluded.due_at_ms, prompt=excluded.prompt, reason=excluded.reason, status=excluded.status`, norm.id, norm.threadId, norm.targetRole, norm.dueAtMs, norm.prompt, norm.reason, norm.status, norm.createdAt);
        bumpRevision(new Date(nowMs).toISOString());
        emitBroadcast({ type: 'followup_updated', followup: norm });
        if (typeof onFollowupChanged === 'function') {
            try {
                onFollowupChanged(norm);
            }
            catch { }
        }
        if (typeof onScheduleMutated === 'function') {
            try {
                onScheduleMutated({ kind: 'followup', id: norm.id, dueAtMs: norm.dueAtMs });
            }
            catch { }
        }
        return norm;
    };
    const cancelFollowup = (id) => {
        sql.run("UPDATE followups SET status = 'cancelled' WHERE id = ?", id);
        bumpRevision();
        emitBroadcast({ type: 'followup_updated', id, status: 'cancelled' });
        if (typeof onFollowupChanged === 'function') {
            try {
                onFollowupChanged({ id, status: 'cancelled' });
            }
            catch { }
        }
        return { ok: true, id, status: 'cancelled' };
    };
    const triggerFollowupById = async (followupId) => {
        const fu = sql.get('SELECT * FROM followups WHERE id = ?', followupId);
        if (!fu)
            return null;
        const nowMs = Date.now();
        sql.run("UPDATE followups SET status = 'running' WHERE id = ?", fu.id);
        emitBroadcast({ type: 'followup_updated', id: fu.id, status: 'running' });
        if (typeof dispatchFollowupTurn === 'function' && hasGeminiKeys()) {
            const threadId = fu.thread_id || 'thread-coordinator';
            const role = resolveRoutineTargetRole(fu.target_role, { defaultRole: 'worker' });
            const activePack = getActiveDomainPack();
            const workspaceTokens = await resolveVaultedTokensAsync({
                packId: activePack.id,
                slotDefs: activePack.workspaceSlots,
                nowMs,
            }).catch(() => ({}));
            const out = await dispatchFollowupTurn({
                followup: fu,
                threadId,
                role,
                activePack,
                workspaceTokens,
                onSettled: ({ fullText = '', error = '' }) => {
                    const settledStatus = error ? 'failed' : 'completed';
                    sql.run('UPDATE followups SET status = ? WHERE id = ?', settledStatus, fu.id);
                    emitBroadcast({ type: 'followup_updated', id: fu.id, status: settledStatus });
                    if (!error && fullText.trim()) {
                        addOutboxItem({
                            kind: 'followup',
                            title: `Follow-Up: ${fu.reason || 'Check-In'}`,
                            summary: fullText.slice(0, 240).replace(/\s+/g, ' ') || 'Follow-up deliverable complete.',
                            threadId,
                            contentPreview: fullText.slice(0, 360),
                            status: 'unread',
                            priority: 'normal',
                        });
                        addNotification({
                            kind: 'routine',
                            threadId,
                            title: `Follow-Up Delivered · ${fu.reason || 'Study Check-In'}`,
                            body: fullText.slice(0, 140).replace(/\s+/g, ' ') || 'Proactive follow-up delivered to outbox.',
                        });
                    }
                },
            });
            return { ok: true, followupId: fu.id, status: 'running', ...(out && typeof out === 'object' ? out : {}) };
        }
        sql.run("UPDATE followups SET status = 'completed' WHERE id = ?", fu.id);
        emitBroadcast({ type: 'followup_updated', id: fu.id, status: 'completed' });
        return { ok: true, followupId: fu.id, status: 'completed' };
    };
    const getLocalNodeStatus = (nowMs = Date.now()) => {
        const row = sql.get('SELECT * FROM local_nodes ORDER BY paired_at DESC LIMIT 1');
        if (!row) {
            return {
                node: null,
                lease: evaluateLocalNodeLease(null, nowMs),
            };
        }
        let capabilities = [];
        try {
            capabilities = JSON.parse(row.capabilities_json || '[]');
        }
        catch { }
        const node = {
            nodeId: row.node_id,
            nodeName: row.node_name,
            platform: row.platform,
            status: row.status,
            capabilities,
            leaseExpiresAtMs: Number(row.lease_expires_at_ms),
            pairedAt: row.paired_at,
            lastHeartbeatAt: row.last_heartbeat_at,
        };
        const lease = evaluateLocalNodeLease(node, nowMs);
        if (!lease.valid && node.status === 'active' && lease.status === 'lease_expired') {
            sql.run("UPDATE local_nodes SET status = 'lease_expired' WHERE node_id = ?", node.nodeId);
            node.status = 'lease_expired';
        }
        return { node, lease };
    };
    const pairLocalNode = (data = {}, nowMs = Date.now()) => {
        const leaseData = createLocalNodeLease({ ...data, nowMs });
        sql.run(`INSERT INTO local_nodes (node_id, node_name, platform, status, capabilities_json, lease_expires_at_ms, paired_at, last_heartbeat_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?)
       ON CONFLICT(node_id) DO UPDATE SET
         node_name=excluded.node_name,
         platform=excluded.platform,
         status='active',
         capabilities_json=excluded.capabilities_json,
         lease_expires_at_ms=excluded.lease_expires_at_ms,
         last_heartbeat_at=excluded.last_heartbeat_at`, leaseData.nodeId, leaseData.nodeName, leaseData.platform, 'active', JSON.stringify(leaseData.capabilities), leaseData.leaseExpiresAtMs, leaseData.pairedAt, leaseData.lastHeartbeatAt);
        bumpRevision(new Date(nowMs).toISOString());
        emitBroadcast({ type: 'node_updated' });
        return { ok: true, node: leaseData, lease: evaluateLocalNodeLease(leaseData, nowMs) };
    };
    const renewLocalNodeLease = (nodeId = '', leaseMs = LOCAL_NODE_DEFAULT_LEASE_MS, nowMs = Date.now()) => {
        const row = nodeId
            ? sql.get('SELECT * FROM local_nodes WHERE node_id = ?', nodeId)
            : sql.get('SELECT * FROM local_nodes ORDER BY paired_at DESC LIMIT 1');
        if (!row) {
            return { ok: false, error: 'No companion node found to renew.' };
        }
        if (row.status === 'revoked') {
            return { ok: false, error: 'Cannot renew a revoked companion node lease. Re-pairing required.' };
        }
        const newExpiresAtMs = nowMs + Math.max(60_000, Number(leaseMs) || LOCAL_NODE_DEFAULT_LEASE_MS);
        const nowIso = new Date(nowMs).toISOString();
        sql.run("UPDATE local_nodes SET lease_expires_at_ms = ?, status = 'active', last_heartbeat_at = ? WHERE node_id = ?", newExpiresAtMs, nowIso, row.node_id);
        bumpRevision(nowIso);
        emitBroadcast({ type: 'node_updated' });
        return { ok: true, ...getLocalNodeStatus(nowMs) };
    };
    const revokeLocalNode = (nodeId = '', nowMs = Date.now()) => {
        const row = nodeId
            ? sql.get('SELECT * FROM local_nodes WHERE node_id = ?', nodeId)
            : sql.get('SELECT * FROM local_nodes ORDER BY paired_at DESC LIMIT 1');
        if (!row) {
            return { ok: false, error: 'No companion node found to revoke.' };
        }
        const nowIso = new Date(nowMs).toISOString();
        sql.run("UPDATE local_nodes SET status = 'revoked', last_heartbeat_at = ? WHERE node_id = ?", nowIso, row.node_id);
        bumpRevision(nowIso);
        emitBroadcast({ type: 'node_updated' });
        return { ok: true, nodeId: row.node_id, status: 'revoked' };
    };
    const recordLocalNodeHeartbeat = (nodeId = '', nowMs = Date.now()) => {
        const row = nodeId
            ? sql.get('SELECT node_id, status FROM local_nodes WHERE node_id = ?', String(nodeId))
            : sql.get('SELECT node_id, status FROM local_nodes ORDER BY paired_at DESC LIMIT 1');
        if (!row || row.status === 'revoked')
            return false;
        const nowIso = new Date(nowMs).toISOString();
        sql.run("UPDATE local_nodes SET last_heartbeat_at = ?, status = 'active' WHERE node_id = ? AND status != 'revoked'", nowIso, row.node_id);
        return true;
    };
    const buildRoutineScheduleEnrichment = (readDigestFn = null) => {
        try {
            let parsedDigest = null;
            if (typeof readDigestFn === 'function') {
                parsedDigest = readDigestFn();
            }
            else {
                const dRow = sql.get('SELECT content FROM workspace_docs WHERE key_path = ?', 'workspace/schedule_digest.json');
                if (dRow?.content)
                    parsedDigest = JSON.parse(dRow.content);
            }
            if (!parsedDigest || typeof parsedDigest !== 'object')
                return '';
            const evLines = (parsedDigest.upcomingEvents || []).slice(0, 6).map((e) => `- [${e.slot}] ${e.summary} (${e.start || ''})`);
            const taskLines = (parsedDigest.dueTasks || []).slice(0, 6).map((t) => `- [${t.slot}] ${t.title}`);
            const alertLines = (parsedDigest.examAlerts || []).slice(0, 5).map((a) => `- [${a.slot}] ${a.subject}`);
            if (!evLines.length && !taskLines.length && !alertLines.length)
                return '';
            return (`\n\n### Synced Google Workspace Schedule Digest (${parsedDigest.updatedAt || 'recent'})\n` +
                (evLines.length ? `Calendar:\n${evLines.join('\n')}\n` : '') +
                (taskLines.length ? `Due Tasks:\n${taskLines.join('\n')}\n` : '') +
                (alertLines.length ? `Exam Alerts:\n${alertLines.join('\n')}\n` : ''));
        }
        catch {
            return '';
        }
    };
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