import { LOCAL_NODE_DEFAULT_LEASE_MS, createLocalNodeLease, evaluateLocalNodeLease, normalizeAllowedConnectors, normalizeFollowupItem, normalizeRoutineEventSource, normalizeRoutineRecord, normalizeRoutineRunRecord, randomTokenBase64Url, resolveRoutineTargetRole, } from '../duet-core.js';
import { logSwallowed, logSchemaMigrationError } from '../../error-log.js';
export function createEdgeRoutinesSharesSlice(deps) {
    const { sql, emitBroadcast, makeUid, onScheduleMutated, onFollowupChanged = null, dispatchFollowupTurn = null, hasGeminiKeys = () => false, getMeta, setMeta, bumpRevision, getActiveDomainPack, addNotification, addOutboxItem, resolveVaultedTokensAsync, } = deps;
    const DDL_RETRY_BACKOFF_MS = 30_000;
    let routineEventColEnsured = false;
    let routineEventColRetryAfterMs = 0;
    const ensureRoutineEventCol = () => {
        if (routineEventColEnsured || Date.now() < routineEventColRetryAfterMs)
            return;
        try {
            const cols = sql.all('PRAGMA table_info(routines)');
            if (Array.isArray(cols) && !cols.some(c => c?.name === 'event_source_json')) {
                sql.exec("ALTER TABLE routines ADD COLUMN event_source_json TEXT NOT NULL DEFAULT '{}'");
            }
            routineEventColEnsured = true;
            routineEventColRetryAfterMs = 0;
        }
        catch (_err) {
            routineEventColRetryAfterMs = Date.now() + DDL_RETRY_BACKOFF_MS;
            logSchemaMigrationError('edge-routines-shares:ensureRoutineEventCol', _err);
        }
    };
    let sharesTableEnsured = false;
    let sharesTableRetryAfterMs = 0;
    const ensureSharesTable = () => {
        if (sharesTableEnsured || Date.now() < sharesTableRetryAfterMs)
            return;
        try {
            sql.exec("CREATE TABLE IF NOT EXISTS shares (token TEXT PRIMARY KEY, title TEXT NOT NULL, role TEXT NOT NULL DEFAULT 'worker', data_json TEXT NOT NULL, created_at TEXT NOT NULL)");
            sharesTableEnsured = true;
            sharesTableRetryAfterMs = 0;
        }
        catch (_err) {
            sharesTableRetryAfterMs = Date.now() + DDL_RETRY_BACKOFF_MS;
            logSwallowed('edge-routines-shares:ensureSharesTable', _err);
        }
    };
    const mapRoutineRow = (r) => {
        let allowedConnectors = [];
        try {
            allowedConnectors = JSON.parse(r.allowed_connectors_json || '[]');
        }
        catch (_err) {
            logSwallowed('edge-routines-shares:mapRoutineRow:connectors', _err);
        }
        let rawEventSource = {};
        try {
            rawEventSource = JSON.parse(r.event_source_json || '{}');
        }
        catch (_err) {
            logSwallowed('edge-routines-shares:mapRoutineRow:eventSource', _err);
        }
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
            hasWebhookSecret: r.has_webhook_secret !== undefined ? Boolean(r.has_webhook_secret) : Boolean(r.webhook_secret),
            lastRunAt: r.last_run_at,
            nextRunMs: Number(r.next_run_ms || 0),
            lastJobId: r.last_job_id,
            lastStatus: r.last_status,
            updatedAt: r.updated_at,
        };
    };
    const listRoutines = (opts = {}) => {
        ensureRoutineEventCol();
        const rawLimit = Number(opts?.limit);
        const limit = Number.isFinite(rawLimit) ? Math.max(1, Math.min(500, Math.trunc(rawLimit))) : 200;
        return sql
            .all(`SELECT id, title, enabled, schedule_kind, schedule_value, timezone_offset_min,
                goal_prompt, topic_scope, target_role, allowed_connectors_json, notify_mode,
                event_source_json, CASE WHEN webhook_secret != '' THEN 1 ELSE 0 END AS has_webhook_secret,
                last_run_at, next_run_ms, last_job_id, last_status, updated_at
         FROM routines
         ORDER BY updated_at DESC
         LIMIT ?`, limit)
            .map(mapRoutineRow);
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
        const savedRow = sql.get('SELECT * FROM routines WHERE id = ?', norm.id);
        const saved = savedRow ? mapRoutineRow(savedRow) : undefined;
        if (typeof onScheduleMutated === 'function') {
            try {
                onScheduleMutated({ kind: 'routine', id: norm.id, nextRunMs: norm.nextRunMs });
            }
            catch (_err) {
                logSwallowed('edge-routines-shares:upsertRoutineRecord:notify', _err);
            }
        }
        return { ...saved, webhookSecret: norm.webhookSecret };
    };
    const revealRoutineWebhookSecret = (routineId) => {
        const cleanId = String(routineId || '').trim();
        if (!cleanId)
            return null;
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
        if (!cleanId)
            return null;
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
    let routineRunsTableRetryAfterMs = 0;
    const ensureRoutineRunsTable = () => {
        if (routineRunsTableEnsured || Date.now() < routineRunsTableRetryAfterMs)
            return;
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
        );
        CREATE INDEX IF NOT EXISTS idx_routine_runs_routine_started ON routine_runs(routine_id, started_at_ms DESC);
        CREATE INDEX IF NOT EXISTS idx_routine_runs_started ON routine_runs(started_at_ms DESC);
      `);
            routineRunsTableEnsured = true;
            routineRunsTableRetryAfterMs = 0;
        }
        catch (_err) {
            routineRunsTableRetryAfterMs = Date.now() + DDL_RETRY_BACKOFF_MS;
            logSwallowed('edge-routines-shares:ensureRoutineRunsTable', _err);
        }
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
        const safeNow = Number.isFinite(Number(nowMs)) && Number(nowMs) > 0 ? Math.trunc(Number(nowMs)) : Date.now();
        const rawFinished = Number(patch.finishedAtMs);
        const finishedAtMs = Number.isFinite(rawFinished) && rawFinished > 0 ? Math.trunc(rawFinished) : safeNow;
        const startedAtMs = Number(existing.started_at_ms) || Date.parse(existing.started_at || '') || safeNow;
        const durationMs = Math.max(0, finishedAtMs - startedAtMs);
        const outputText = String(patch.outputText ?? existing.output_text ?? '').slice(0, 48_000);
        const summary = String(patch.summary || outputText.slice(0, 260) || existing.summary || '')
            .replace(/\s+/g, ' ')
            .trim()
            .slice(0, 280);
        const allowedStatuses = ['completed', 'failed', 'abstained', 'waiting_approval', 'running'];
        const existingStatus = allowedStatuses.includes(String(existing.status || '')) ? String(existing.status) : 'running';
        const requestedStatus = String(patch.status || '');
        let status = allowedStatuses.includes(requestedStatus) ? requestedStatus : existingStatus;
        if (existingStatus !== 'running' && existingStatus !== 'waiting_approval' && status === 'running') {
            status = existingStatus;
        }
        let toolCallsJson = String(existing.tool_calls_json ?? '[]');
        if (Array.isArray(patch.toolCalls)) {
            toolCallsJson = JSON.stringify(patch.toolCalls.slice(0, 32)).slice(0, 64_000);
        }
        else if (typeof patch.toolCallsJson === 'string') {
            try {
                const parsedCalls = JSON.parse(patch.toolCallsJson);
                if (Array.isArray(parsedCalls)) {
                    toolCallsJson = JSON.stringify(parsedCalls.slice(0, 32)).slice(0, 64_000);
                }
            }
            catch (_err) {
                logSwallowed('edge-routines-shares:settleRoutineRunEntry:toolCallsJson', _err);
            }
        }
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
    const MAX_SHARE_BYTES = 512 * 1024;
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
        const serialized = JSON.stringify(snapshot);
        if (serialized.length > MAX_SHARE_BYTES) {
            throw new Error(`Share snapshot exceeds maximum allowed size (${MAX_SHARE_BYTES} bytes).`);
        }
        if (snapshotInput.allowOverwrite === true) {
            sql.run(`INSERT INTO shares (token, title, role, data_json, created_at) VALUES (?, ?, ?, ?, ?)
         ON CONFLICT(token) DO UPDATE SET title=excluded.title, role=excluded.role, data_json=excluded.data_json, created_at=excluded.created_at`, cleanToken, title, role, serialized, nowIso);
        }
        else {
            const ins = sql.run('INSERT OR IGNORE INTO shares (token, title, role, data_json, created_at) VALUES (?, ?, ?, ?, ?)', cleanToken, title, role, serialized, nowIso);
            if (Number(ins?.changes || 0) === 0) {
                throw new Error(`Share token "${cleanToken}" already exists.`);
            }
        }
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
        catch (_err) {
            logSwallowed('edge-routines-shares:L366', _err);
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
        const nowMs = Date.now();
        const createdAt = new Date(nowMs).toISOString();
        const cleanThreadId = String(threadId).slice(0, 80);
        const cleanMessage = String(message).trim().slice(0, 240);
        const rawFire = Number(fireAtMs);
        const minFireMs = nowMs + 5_000;
        const maxFireMs = nowMs + 30 * 86_400_000;
        const targetMs = Number.isFinite(rawFire) && rawFire > nowMs
            ? Math.max(minFireMs, Math.min(maxFireMs, Math.trunc(rawFire)))
            : nowMs + Math.max(5_000, Math.min(30 * 86_400_000, Math.trunc(Number(delayMs) || 3_600_000)));
        sql.run("INSERT INTO reminders (id, thread_id, message, fire_at_ms, status, created_at) VALUES (?, ?, ?, ?, 'pending', ?)", id, cleanThreadId, cleanMessage, targetMs, createdAt);
        if (typeof onScheduleMutated === 'function') {
            try {
                onScheduleMutated({ kind: 'reminder', id, fireAtMs: targetMs });
            }
            catch (_err) {
                logSwallowed('edge-routines-shares:createReminder:notify', _err);
            }
        }
        return { id, threadId: cleanThreadId, message: cleanMessage, fireAtMs: targetMs, status: 'pending', createdAt };
    };
    const listReminders = (limit = 50) => {
        const safeLimit = Math.max(1, Math.min(200, Math.trunc(Number(limit) || 50)));
        return sql
            .all('SELECT id, thread_id, message, fire_at_ms, status, created_at FROM reminders ORDER BY fire_at_ms ASC LIMIT ?', safeLimit)
            .map(r => ({
            id: r.id,
            threadId: r.thread_id,
            message: r.message,
            fireAtMs: Number(r.fire_at_ms) || 0,
            status: r.status,
            createdAt: r.created_at,
        }));
    };
    const listFollowups = ({ status = 'pending', limit = 50 } = {}) => {
        const safeLimit = Math.max(1, Math.min(200, Math.trunc(Number(limit) || 50)));
        const rows = status && status !== 'all'
            ? sql.all('SELECT * FROM followups WHERE status = ? ORDER BY due_at_ms ASC LIMIT ?', status, safeLimit)
            : sql.all('SELECT * FROM followups ORDER BY due_at_ms ASC LIMIT ?', safeLimit);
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
            catch (_err) {
                logSwallowed('edge-routines-shares:L450', _err);
            }
        }
        if (typeof onScheduleMutated === 'function') {
            try {
                onScheduleMutated({ kind: 'followup', id: norm.id, dueAtMs: norm.dueAtMs });
            }
            catch (_err) {
                logSwallowed('edge-routines-shares:L455', _err);
            }
        }
        return norm;
    };
    const cancelFollowup = (id) => {
        const res = sql.run("UPDATE followups SET status = 'cancelled' WHERE id = ? AND status IN ('pending', 'running')", id);
        const changed = Number(res?.changes || 0) > 0;
        if (!changed) {
            return { ok: false, id, cancelled: false, status: 'unchanged' };
        }
        bumpRevision();
        emitBroadcast({ type: 'followup_updated', id, status: 'cancelled' });
        if (typeof onFollowupChanged === 'function') {
            try {
                onFollowupChanged({ id, status: 'cancelled' });
            }
            catch (_err) {
                logSwallowed('edge-routines-shares:cancelFollowup:notify', _err);
            }
        }
        if (typeof onScheduleMutated === 'function') {
            try {
                onScheduleMutated({ kind: 'followup', id, status: 'cancelled' });
            }
            catch (_err) {
                logSwallowed('edge-routines-shares:cancelFollowup:schedule', _err);
            }
        }
        return { ok: true, id, cancelled: true, status: 'cancelled' };
    };
    const triggerFollowupById = async (followupId) => {
        const fu = sql.get('SELECT * FROM followups WHERE id = ?', followupId);
        if (!fu)
            return null;
        const claim = sql.run("UPDATE followups SET status = 'running' WHERE id = ? AND status = 'pending'", fu.id);
        if (Number(claim?.changes || 0) === 0) {
            const latest = sql.get('SELECT status FROM followups WHERE id = ?', fu.id);
            return { ok: false, skipped: true, followupId: fu.id, status: String(latest?.status || fu.status || 'unknown') };
        }
        const nowMs = Date.now();
        emitBroadcast({ type: 'followup_updated', id: fu.id, status: 'running' });
        if (typeof dispatchFollowupTurn === 'function' && hasGeminiKeys()) {
            const threadId = fu.thread_id || 'thread-coordinator';
            const role = resolveRoutineTargetRole(fu.target_role, { defaultRole: 'worker' });
            const activePack = getActiveDomainPack();
            let tokenResolutionError = '';
            const workspaceTokens = await resolveVaultedTokensAsync({
                packId: activePack.id,
                slotDefs: activePack.workspaceSlots,
                nowMs,
            }).catch((_err) => {
                tokenResolutionError = _err instanceof Error ? _err.message : String(_err || 'token_resolution_failed');
                logSwallowed('edge-routines-shares:triggerFollowup:resolveTokens', _err);
                return {};
            });
            let out;
            try {
                out = await dispatchFollowupTurn({
                    followup: fu,
                    threadId,
                    role,
                    activePack,
                    workspaceTokens,
                    ...(tokenResolutionError ? { tokenResolutionError } : {}),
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
            }
            catch (err) {
                sql.run("UPDATE followups SET status = 'failed' WHERE id = ?", fu.id);
                emitBroadcast({ type: 'followup_updated', id: fu.id, status: 'failed' });
                throw err;
            }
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
        catch (_err) {
            logSwallowed('edge-routines-shares:L533', _err);
        }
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
        const safeNow = Number.isFinite(Number(nowMs)) && Number(nowMs) > 0 ? Math.trunc(Number(nowMs)) : Date.now();
        const row = nodeId
            ? sql.get('SELECT * FROM local_nodes WHERE node_id = ?', nodeId)
            : sql.get('SELECT * FROM local_nodes ORDER BY paired_at DESC LIMIT 1');
        if (!row) {
            return { ok: false, error: 'No companion node found to renew.' };
        }
        if (row.status === 'revoked') {
            return { ok: false, error: 'Cannot renew a revoked companion node lease. Re-pairing required.' };
        }
        const rawLease = Number(leaseMs);
        const boundedLeaseMs = Number.isFinite(rawLease)
            ? Math.max(60_000, Math.min(365 * 86_400_000, rawLease))
            : LOCAL_NODE_DEFAULT_LEASE_MS;
        const newExpiresAtMs = safeNow + boundedLeaseMs;
        const nowIso = new Date(safeNow).toISOString();
        sql.run("UPDATE local_nodes SET lease_expires_at_ms = ?, status = 'active', last_heartbeat_at = ? WHERE node_id = ?", newExpiresAtMs, nowIso, row.node_id);
        bumpRevision(nowIso);
        emitBroadcast({ type: 'node_updated' });
        return { ok: true, ...getLocalNodeStatus(safeNow) };
    };
    const revokeLocalNode = (nodeId = '', nowMs = Date.now()) => {
        const safeNow = Number.isFinite(Number(nowMs)) && Number(nowMs) > 0 ? Math.trunc(Number(nowMs)) : Date.now();
        const row = nodeId
            ? sql.get('SELECT * FROM local_nodes WHERE node_id = ?', nodeId)
            : sql.get('SELECT * FROM local_nodes ORDER BY paired_at DESC LIMIT 1');
        if (!row) {
            return { ok: false, error: 'No companion node found to revoke.' };
        }
        const nowIso = new Date(safeNow).toISOString();
        sql.run("UPDATE local_nodes SET status = 'revoked', last_heartbeat_at = ? WHERE node_id = ?", nowIso, row.node_id);
        bumpRevision(nowIso);
        emitBroadcast({ type: 'node_updated' });
        return { ok: true, nodeId: row.node_id, status: 'revoked' };
    };
    const recordLocalNodeHeartbeat = (nodeId = '', nowMs = Date.now()) => {
        const safeNow = Number.isFinite(Number(nowMs)) && Number(nowMs) > 0 ? Math.trunc(Number(nowMs)) : Date.now();
        const nowIso = new Date(safeNow).toISOString();
        const targetNodeId = nodeId
            ? String(nodeId)
            : String(sql.get('SELECT node_id FROM local_nodes ORDER BY paired_at DESC LIMIT 1')?.node_id || '');
        if (!targetNodeId)
            return false;
        const res = sql.run("UPDATE local_nodes SET last_heartbeat_at = ? WHERE node_id = ? AND status = 'active' AND lease_expires_at_ms > ?", nowIso, targetNodeId, safeNow);
        if (Number(res?.changes || 0) > 0)
            return true;
        sql.run("UPDATE local_nodes SET status = 'lease_expired' WHERE node_id = ? AND status = 'active' AND lease_expires_at_ms <= ?", targetNodeId, safeNow);
        return false;
    };
    const buildRoutineScheduleEnrichment = (readDigestFn = null) => {
        try {
            let parsedDigest = null;
            if (typeof readDigestFn === 'function') {
                const res = readDigestFn();
                parsedDigest = res && typeof res === 'object' ? res : null;
            }
            else {
                const dRow = sql.get('SELECT content FROM workspace_docs WHERE key_path = ?', 'workspace/schedule_digest.json');
                if (dRow?.content)
                    parsedDigest = JSON.parse(dRow.content);
            }
            if (!parsedDigest || typeof parsedDigest !== 'object')
                return '';
            const rawEvents = Array.isArray(parsedDigest.upcomingEvents) ? parsedDigest.upcomingEvents : [];
            const rawTasks = Array.isArray(parsedDigest.dueTasks) ? parsedDigest.dueTasks : [];
            const rawAlerts = Array.isArray(parsedDigest.examAlerts) ? parsedDigest.examAlerts : [];
            const evLines = rawEvents.slice(0, 6).map((e) => `- [${e?.slot}] ${e?.summary} (${e?.start || ''})`);
            const taskLines = rawTasks.slice(0, 6).map((t) => `- [${t?.slot}] ${t?.title}`);
            const alertLines = rawAlerts.slice(0, 5).map((a) => `- [${a?.slot}] ${a?.subject}`);
            if (!evLines.length && !taskLines.length && !alertLines.length)
                return '';
            return (`\n\n### Synced Google Workspace Schedule Digest (${String(parsedDigest.updatedAt || 'recent')})\n` +
                (evLines.length ? `Calendar:\n${evLines.join('\n')}\n` : '') +
                (taskLines.length ? `Due Tasks:\n${taskLines.join('\n')}\n` : '') +
                (alertLines.length ? `Exam Alerts:\n${alertLines.join('\n')}\n` : ''));
        }
        catch (_err) {
            logSwallowed('edge-routines-shares:buildRoutineScheduleEnrichment', _err);
            return '';
        }
    };
    return {
        listRoutines,
        upsertRoutineRecord,
        revealRoutineWebhookSecret,
        rotateRoutineWebhookSecret,
        ensureRoutineRunsTable,
        createRoutineRunEntry,
        settleRoutineRunEntry,
        listRoutineRuns,
        getRoutineRunEntry,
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
    };
}
//# sourceMappingURL=edge-routines-shares.js.map