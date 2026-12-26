import { normalizeMemoryEntries } from "../../../web/lib/project-core.mjs";
import {
  normalizeQuotaLog,
  recordQuotaEventToLog,
  summarizeQuotaUsage,
} from "../../../web/lib/duet-core.mjs";
import { computeExternalStateEpoch } from "../../../web/lib/agent-runtime-core.mjs";
import {
  HARD_BLOCK_CATEGORIES,
  appendStandingRuleAuditEntry,
  evaluateStandingRules,
  normalizeStandingRule,
  normalizeStandingRuleAuditLog,
  summarizeStandingRulesMetrics,
  validateStandingRuleCandidate,
} from "../../../web/lib/standing-rules-core.mjs";
import { filterMemoryEntriesWithNemori } from "../../../web/lib/remem-episodic-core.mjs";
import { logSwallowed } from './error-log.mjs';

export function createWorkerStandingRules() {
  function getMeta(key, fallback = "") {
    const rows = this.sql.exec("SELECT value FROM workspace_meta WHERE key = ?", key).toArray();
    return rows.length ? String(rows[0].value) : fallback;
  }

  function setMeta(key, value, nowIso = new Date().toISOString()) {
    this.sql.exec(
      "INSERT INTO workspace_meta (key, value, updated_at) VALUES (?, ?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value, updated_at = excluded.updated_at",
      key,
      String(value ?? ""),
      nowIso
    );
  }

  function getRevision() {
    return Number(this.getMeta("revision", "0")) || 0;
  }

  function bumpRevision(nowIso = new Date().toISOString()) {
    const next = this.getRevision() + 1;
    this.setMeta("revision", String(next), nowIso);
    this.setMeta("updatedAt", nowIso, nowIso);
    return next;
  }

  function computeWorkerLiveExternalEpoch(toolCtx = {}) {
    const wsTaint = this.getWorkspaceTaintStatusSync("default");
    const taintDigest = wsTaint?.workspaceTainted
      ? String(wsTaint?.digest || wsTaint?.taintDigest || (wsTaint?.reasons || []).join("|") || "tainted")
      : "clean";
    return computeExternalStateEpoch({
      wsRevision: this.getRevision(),
      kgSnapshotSeq: this.kgStore?.getSnapshotSeq?.() ?? 0,
      taintDigest,
      scheduleUpdatedAt: this.getMeta("updatedAt", ""),
      ifcEventCount: Array.isArray(toolCtx?.ifcState?.events) ? toolCtx.ifcState.events.length : 0,
    });
  }

  function getQuotaLog() {
    try {
      return normalizeQuotaLog(JSON.parse(this.getMeta("quotaLogJson", "[]")));
    } catch (_err) { logSwallowed('standing-rules:L62', _err); return []; }
  }

  function getQuotaSummary(nowMs = Date.now()) {
    return summarizeQuotaUsage(this.getQuotaLog(), this.quotaPolicy, nowMs);
  }

  function recordQuotaUsage({ kind = "interactive", model = "", routineId = "", role = "worker" } = {}, nowMs = Date.now()) {
    const nextLog = recordQuotaEventToLog(this.getQuotaLog(), { kind, model, routineId, role, ts: nowMs }, nowMs);
    this.setMeta("quotaLogJson", JSON.stringify(nextLog), new Date(nowMs).toISOString());
    const summary = summarizeQuotaUsage(nextLog, this.quotaPolicy, nowMs);
    try {
      this.aeroSketch.record(
        {
          tsMs: nowMs,
          quotaPressure: Number(summary?.peakRatio ?? 0),
          budgetUtil: Number(summary?.pct24hTotal ?? 0),
          source: `quota:${String(kind || "interactive")}`,
          topic: String(role || "").slice(0, 40),
        },
        { streamKey: "global", tsMs: nowMs }
      );
    } catch (_err) { logSwallowed('standing-rules:L86', _err); }
    return summary;
  }

  function getMemoryEntries() {
    try {
      return normalizeMemoryEntries(JSON.parse(this.getMeta("memoryEntriesJson", "[]")), 80);
    } catch (_err) { logSwallowed('standing-rules:L93', _err); return []; }
  }

  function saveMemoryEntries(entries, nowIso = new Date().toISOString()) {
    const normalized = normalizeMemoryEntries(entries, 80);
    this.setMeta("memoryEntriesJson", JSON.stringify(normalized), nowIso);
    return normalized;
  }

  function runMemorySleepConsolidation({
    nowMs = Date.now(),
    maxActiveEpisodes = 400,
    minUtility = 0.22,
    minNoveltyThreshold = 0.22,
  } = {}) {
    const nowIso = new Date(nowMs).toISOString();
    const existingMem = this.getMeta("projectMemory", "");
    const kgSleep = this.kgStore.runSleepMaintenance({
      nowMs,
      existingMemory: existingMem,
      maxActiveEpisodes,
      minUtility,
    });
    if (kgSleep?.consolidatedMemory && kgSleep.consolidatedMemory !== existingMem) {
      this.setMeta("projectMemory", kgSleep.consolidatedMemory, nowIso);
    }

    const curEntries = this.getMemoryEntries();
    const entryFilter = filterMemoryEntriesWithNemori({
      existingEntries: curEntries,
      minNoveltyThreshold,
      maxActiveEntries: 80,
      minUtility: Math.min(0.2, Number(minUtility) || 0.2),
      nowMs,
    });
    if (entryFilter.prunedEntriesCount > 0) {
      this.saveMemoryEntries(entryFilter.keptEntries, nowIso);
    }

    let prunedEventsCount = 0;
    try {
      const cutoffMs = nowMs - 14 * 86_400_000;
      const beforeRow = this.sql.exec("SELECT COUNT(*) AS cnt FROM ingested_events").toArray()[0];
      this.sql.exec(
        `DELETE FROM ingested_events
         WHERE ingested_at_ms < ?
           AND decision IN ('ignore', 'outbox_only', 'completed', 'abstained', 'silent')
           AND id NOT IN (SELECT id FROM ingested_events ORDER BY ingested_at_ms DESC LIMIT 200)`,
        cutoffMs
      );
      const afterRow = this.sql.exec("SELECT COUNT(*) AS cnt FROM ingested_events").toArray()[0];
      prunedEventsCount = Math.max(0, Number(beforeRow?.cnt || 0) - Number(afterRow?.cnt || 0));
    } catch (_err) { logSwallowed('standing-rules:L147', _err); }

    let prunedRunEventsCount = 0;
    let prunedRunStepsCount = 0;
    let clearedArtifactBlobsCount = 0;
    let prunedRunArtifactsCount = 0;
    let prunedDocRevisionsCount = 0;
    try {
      const runCutoffMs = nowMs - 30 * 86_400_000;
      const blobCutoffIso = new Date(nowMs - 14 * 86_400_000).toISOString();
      const staleRunClause = `run_id IN (
        SELECT run_id FROM agent_runs
        WHERE status NOT IN ('running','queued','waiting_approval','paused_resumable','paused_browser_takeover')
          AND updated_at_ms > 0 AND updated_at_ms < ?
          AND run_id NOT IN (SELECT run_id FROM agent_runs ORDER BY updated_at_ms DESC LIMIT 60)
      )`;

      const evBefore = Number(this.sql.exec("SELECT COUNT(*) AS cnt FROM agent_run_events").toArray()[0]?.cnt || 0);
      this.sql.exec(`DELETE FROM agent_run_events WHERE ${staleRunClause}`, runCutoffMs);
      const evAfter = Number(this.sql.exec("SELECT COUNT(*) AS cnt FROM agent_run_events").toArray()[0]?.cnt || 0);
      prunedRunEventsCount = Math.max(0, evBefore - evAfter);

      const stBefore = Number(this.sql.exec("SELECT COUNT(*) AS cnt FROM agent_run_steps").toArray()[0]?.cnt || 0);
      this.sql.exec(`DELETE FROM agent_run_steps WHERE ${staleRunClause}`, runCutoffMs);
      const stAfter = Number(this.sql.exec("SELECT COUNT(*) AS cnt FROM agent_run_steps").toArray()[0]?.cnt || 0);
      prunedRunStepsCount = Math.max(0, stBefore - stAfter);

      const hasVault = Boolean(this.env?.B2_VAULT || this.env?.B2_VAULT_URL || this.env?.__FETCH_VAULT);
      if (hasVault) {
        const blobBefore = Number(
          this.sql.exec("SELECT COUNT(*) AS cnt FROM run_artifacts WHERE bytes > 65536 AND content != ''").toArray()[0]?.cnt || 0
        );
        this.sql.exec(
          `UPDATE run_artifacts SET content = ''
           WHERE bytes > 65536 AND content != '' AND created_at < ?
             AND run_id IN (
               SELECT run_id FROM agent_runs
               WHERE status NOT IN ('running','queued','waiting_approval','paused_resumable','paused_browser_takeover')
             )`,
          blobCutoffIso
        );
        const blobAfter = Number(
          this.sql.exec("SELECT COUNT(*) AS cnt FROM run_artifacts WHERE bytes > 65536 AND content != ''").toArray()[0]?.cnt || 0
        );
        clearedArtifactBlobsCount = Math.max(0, blobBefore - blobAfter);
      }

      const artBefore = Number(this.sql.exec("SELECT COUNT(*) AS cnt FROM run_artifacts").toArray()[0]?.cnt || 0);
      this.sql.exec(`DELETE FROM run_artifacts WHERE ${staleRunClause}`, runCutoffMs);
      const artAfter = Number(this.sql.exec("SELECT COUNT(*) AS cnt FROM run_artifacts").toArray()[0]?.cnt || 0);
      prunedRunArtifactsCount = Math.max(0, artBefore - artAfter);

      const revBefore = Number(this.sql.exec("SELECT COUNT(*) AS cnt FROM workspace_doc_revisions").toArray()[0]?.cnt || 0);
      this.sql.exec(
        `DELETE FROM workspace_doc_revisions
         WHERE version < COALESCE((
           SELECT r2.version FROM workspace_doc_revisions r2
           WHERE r2.doc_key = workspace_doc_revisions.doc_key
           ORDER BY r2.version DESC LIMIT 1 OFFSET 19
         ), 0)`
      );
      const revAfter = Number(this.sql.exec("SELECT COUNT(*) AS cnt FROM workspace_doc_revisions").toArray()[0]?.cnt || 0);
      prunedDocRevisionsCount = Math.max(0, revBefore - revAfter);
    } catch (_err) { logSwallowed('standing-rules:L195', _err); }

    return {
      ok: true,
      projectMemory: this.getMeta("projectMemory", ""),
      projectMemoryLength: this.getMeta("projectMemory", "").length,
      forgottenEpisodesCount: Number(kgSleep?.forgottenCount || 0),
      retainedEpisodesCount: Number(kgSleep?.retainedCount || 0),
      prunedMemoryEntriesCount: entryFilter.prunedEntriesCount,
      nemoriSkippedEntriesCount: entryFilter.nemoriSkippedCount,
      forgottenMemoryEntriesCount: entryFilter.forgottenEntriesCount,
      prunedIngestedEventsCount: prunedEventsCount,
      prunedRunEventsCount,
      prunedRunStepsCount,
      clearedArtifactBlobsCount,
      prunedRunArtifactsCount,
      prunedDocRevisionsCount,
      lightMem: kgSleep?.lightMem || null,
      snapshotSeq: kgSleep?.snapshotSeq || this.kgStore.getSnapshotSeq(),
    };
  }

  function listStandingRules() {
    try {
      const parsed = JSON.parse(this.getMeta("standingRulesJson", "[]"));
      if (!Array.isArray(parsed)) return [];
      return parsed.map((r) => normalizeStandingRule(r)).slice(0, 80);
    } catch (_err) { logSwallowed('standing-rules:L169', _err); return []; }
  }

  function saveStandingRules(rules = [], nowIso = new Date().toISOString()) {
    const nowMs = Date.now();
    const normalized = Array.isArray(rules)
      ? rules
          .filter((r) => r && typeof r === "object")
          .map((r) => normalizeStandingRule(r, nowMs))
          .filter((r) => validateStandingRuleCandidate(r).ok)
          .slice(0, 80)
      : [];
    this.setMeta("standingRulesJson", JSON.stringify(normalized), nowIso);
    try {
      this.cavIndex.recordStandingRulesAndAudit({ rules: normalized, nowMs });
    } catch (_err) { logSwallowed('standing-rules:L186', _err); }
    return normalized;
  }

  function getStandingRuleAuditLog() {
    try {
      return normalizeStandingRuleAuditLog(JSON.parse(this.getMeta("standingRuleAuditJson", "[]")));
    } catch (_err) { logSwallowed('standing-rules:L193', _err); return []; }
  }

  function getStandingRulesSnapshot(nowMs = Date.now()) {
    const rules = this.listStandingRules();
    const auditLog = this.getStandingRuleAuditLog();
    return {
      rules,
      auditLog: auditLog.slice().reverse(),
      hardBlockedCategories: HARD_BLOCK_CATEGORIES,
      metrics: summarizeStandingRulesMetrics(rules, auditLog, nowMs),
    };
  }

  function upsertStandingRule(input = {}, meta = {}) {
    const nowMs = Date.now();
    const nowIso = new Date(nowMs).toISOString();
    const checked = validateStandingRuleCandidate(input, meta);
    if (!checked.ok) {
      return {
        ok: false,
        hardBlocked: Boolean(checked.hardBlocked),
        category: checked.category || "",
        error: checked.error || "Invalid Standing Rule.",
      };
    }
    const existing = this.listStandingRules();
    const idx = existing.findIndex((r) => r.id === checked.rule.id);
    let next;
    if (idx >= 0) {
      next = [...existing];
      next[idx] = {
        ...existing[idx],
        ...checked.rule,
        hitCount: existing[idx].hitCount || 0,
        lastMatchedAt: existing[idx].lastMatchedAt || "",
        createdAt: existing[idx].createdAt || checked.rule.createdAt,
        updatedAt: nowIso,
      };
    } else {
      next = [checked.rule, ...existing].slice(0, 80);
    }
    const saved = this.saveStandingRules(next, nowIso);
    const rule = saved.find((r) => r.id === checked.rule.id) || checked.rule;
    this.bumpRevision(nowIso);
    this.broadcast({ type: "standing_rules_updated" });
    return {
      ok: true,
      rule,
      ...this.getStandingRulesSnapshot(nowMs),
    };
  }

  function toggleStandingRule(ruleId = "", patch = {}) {
    const cleanId = String(ruleId || "").trim();
    const nowMs = Date.now();
    const nowIso = new Date(nowMs).toISOString();
    const existing = this.listStandingRules();
    const idx = existing.findIndex((r) => r.id === cleanId);
    if (idx < 0) return { ok: false, status: 404, error: "Standing rule not found." };
    const cur = existing[idx];
    const updatedCandidate = {
      ...cur,
      ...(typeof patch.enabled === "boolean" ? { enabled: patch.enabled } : {}),
      ...(typeof patch.label === "string" && patch.label.trim() ? { label: patch.label.trim().slice(0, 140) } : {}),
      ...(typeof patch.ttlMode === "string" ? { ttlMode: patch.ttlMode } : {}),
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
      lastMatchedAt: cur.lastMatchedAt || "",
      createdAt: cur.createdAt,
      updatedAt: nowIso,
    };
    this.saveStandingRules(next, nowIso);
    this.bumpRevision(nowIso);
    this.broadcast({ type: "standing_rules_updated" });
    return {
      ok: true,
      rule: next[idx],
      ...this.getStandingRulesSnapshot(nowMs),
    };
  }

  function deleteStandingRule(ruleId = "") {
    const cleanId = String(ruleId || "").trim();
    const nowMs = Date.now();
    const nowIso = new Date(nowMs).toISOString();
    const existing = this.listStandingRules();
    const next = existing.filter((r) => r.id !== cleanId);
    if (next.length === existing.length) {
      return { ok: false, status: 404, error: "Standing rule not found." };
    }
    this.saveStandingRules(next, nowIso);
    this.bumpRevision(nowIso);
    this.broadcast({ type: "standing_rules_updated" });
    return {
      ok: true,
      deleted: true,
      ...this.getStandingRulesSnapshot(nowMs),
    };
  }

  function recordStandingRuleDecision(entry = {}, nowMs = Date.now()) {
    const nowIso = new Date(nowMs).toISOString();
    if (entry.decision === "auto_approved" && entry.ruleId) {
      const rules = this.listStandingRules();
      const idx = rules.findIndex((r) => r.id === entry.ruleId);
      if (idx >= 0) {
        const nextRules = [...rules];
        nextRules[idx] = {
          ...rules[idx],
          hitCount: (Number(rules[idx].hitCount) || 0) + 1,
          lastMatchedAt: nowIso,
          updatedAt: nowIso,
        };
        this.saveStandingRules(nextRules, nowIso);
      }
    }
    const nextAudit = appendStandingRuleAuditEntry(this.getStandingRuleAuditLog(), entry, nowMs);
    this.setMeta("standingRuleAuditJson", JSON.stringify(nextAudit), nowIso);
    try {
      this.cavIndex.recordStandingRulesAndAudit({ auditLog: nextAudit, nowMs });
    } catch (_err) { logSwallowed('standing-rules:L325', _err); }
    this.broadcast({ type: "standing_rules_updated" });
    return nextAudit;
  }

  function evaluateStandingRuleForTool({
    toolName = "",
    args = {},
    connectorId = "",
    workspaceSlot = "",
    taintedReasons = [],
    meta = {},
    nowMs = Date.now(),
  } = {}) {
    return evaluateStandingRules({
      toolName,
      args,
      connectorId,
      workspaceSlot,
      taintedReasons,
      rules: this.listStandingRules(),
      meta,
      nowMs,
    });
  }

  return {
    getMeta,
    setMeta,
    getRevision,
    bumpRevision,
    computeWorkerLiveExternalEpoch,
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
  };
}
