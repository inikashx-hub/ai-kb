import {
  PROJECT_QBAT_CONFIG_KEY,
  PROJECT_QUIZ_FLASHCARDS_KEY,
  appState,
  flashcardDeck,
  getActiveDomainPack,
  loadSm2Progress,
  safeGet,
  safeSet,
  todayIso,
} from "../core/state.js";
import { domEl } from "../core/helpers.js";
import { getPackFunctionScope } from "../../research/studio/domain-packs.js";
import { computeDeckStats, escapeHtml } from "../../research/studio/studio-core.js";
import {
  HARD_BLOCK_CATEGORIES,
  getPackStandingRulePresets,
  normalizeStandingRule,
  normalizeStandingRuleAuditLog,
  summarizeStandingRulesMetrics,
} from "../../research/security/standing-rules.js";
import {
  buildLocalStudyStateSnapshot,
  computeProactiveQueueStateHash,
  detectWorkflowBoundaryTransition,
  evaluateProspectiveIntentions,
  getPackProspectiveIntentions,
  normalizeAuditDecisionEntry,
  normalizeProactivityCalibration,
  normalizeProspectiveIntention,
  pruneStaleProactiveQueueItems,
  recordInterventionFeedback,
  resolveCurrentFocusState,
} from "../../research/agents/proactivity.js";
import { getFeatureHooks } from "../core/feature-hooks.js";
import { switchMode } from "./navigation.js";
import { renderMorningBriefCard } from "./google-workspace.js";
import {
  edgeAuthHeaders,
  edgeRelayAwareFetch,
  getRunningThreadIdSet,
  getUnifiedEdgeEndpoints,
  loadProjectThreads,
  replaceThreadInCache,
  saveProjectThreads,
} from "./tutor-storage.js";
import { getTutorThreadsState, renderTutorConversation, renderTutorSidebar } from "./tutor-coding.js";
import { bindApprovalContainerEvents, buildCompactApprovalFeedCardHtml } from "./tool-approval-ui.js";
import {
  canAccessCloudRuns,
  enablePhonePushAlerts,
  fetchPhoneOffCatchupDigest,
  getCachedCloudDigest,
  runPhoneWakeCatchup,
  triggerCloudWakeRecovery,
  type CloudCatchupDigest,
} from "./tutor-edge.js";
import {
  buildMissedActivityBriefItems,
  formatRelativeDurationShort,
} from "../../research/workspace/phone-off-cloud.js";
import { logSwallowed } from '../core/error-log.js';

const STANDING_RULES_KEY = "ai_kb_standing_rules_v1";
const STANDING_AUDIT_KEY = "ai_kb_standing_rules_audit_v1";
const PROACTIVE_CAL_KEY = "ai_kb_proactive_calibration_v1";
const PROACTIVE_INTENTIONS_KEY = "ai_kb_prospective_intentions_v1";
const PROACTIVE_AUDIT_KEY = "ai_kb_proactive_audit_v1";
const TOPIC_PRACTICED_KEY = "ai_kb_topic_practiced_v1";
const WEBHOOK_AUTO_TRIAGE_KEY = "ai_kb_webhook_auto_triage_v1";

let standingFilterMode = "all";
let kgSourceFilter = "all";
let kgWindowFilter = "all";
let kgDateFrom = "";
let kgDateTo = "";
let kgSearchQuery = "";

const MAX_ROUTINE_RUNS_CACHE = 100;
const MAX_AUTO_PRUNED_IDS = 500;
export const tutorRoutineRunsCache = new Map<string, any[]>();
let telemetrySyncTimer: any = null;
let boundaryCheckTimer: any = null;
const autoPrunedQueueIds = new Set<string>();

function rememberAutoPrunedQueueId(key: string): void {
  if (!key) return;
  if (autoPrunedQueueIds.size >= MAX_AUTO_PRUNED_IDS) {
    const oldest = autoPrunedQueueIds.values().next().value;
    if (oldest !== undefined) autoPrunedQueueIds.delete(oldest);
  }
  autoPrunedQueueIds.add(key);
}

export function resetTasksRuntimeCaches(): void {
  tutorRoutineRunsCache.clear();
  autoPrunedQueueIds.clear();
}

export function formatSpecialistRoleLabel(role: string, fallback = "Coordinator"): string {
  const clean = String(role || "").trim().toLowerCase();
  const map: Record<string, string> = {
    coordinator: "Coordinator",
    worker: "Worker",
    quant: "Quant Specialist",
    reasoning: "Reasoning Specialist",
    english: "English Specialist",
    synthesizer: "Briefing Synthesizer",
    critic: "Review Critic",
    coder: "Coding Agent",
  };
  return map[clean] || (clean ? clean.charAt(0).toUpperCase() + clean.slice(1) : fallback);
}

export function getRoutineIdForThread(thread: any): string {
  return String(thread?.routineId || thread?.id || "");
}

export async function fetchRoutineRunsForThread(
  routineId: string,
  opts: { force?: boolean } = {}
): Promise<any[]> {
  const clean = String(routineId || "").trim();
  if (!clean) return [];
  if (!opts.force && tutorRoutineRunsCache.has(clean)) return tutorRoutineRunsCache.get(clean)!;
  try {
    const endpoints = getUnifiedEdgeEndpoints();
    const url = endpoints.routineRunsUrl
      ? endpoints.routineRunsUrl(clean)
      : `${endpoints.origin}/api/edge/routines/${encodeURIComponent(clean)}/runs`;
    const resp = await edgeRelayAwareFetch(url, { headers: edgeAuthHeaders() });
    if (resp.ok) {
      const data = await resp.json().catch(() => ({}));
      const runs = Array.isArray(data?.runs) ? data.runs : [];
      if (tutorRoutineRunsCache.has(clean)) {
        tutorRoutineRunsCache.delete(clean);
      } else if (tutorRoutineRunsCache.size >= MAX_ROUTINE_RUNS_CACHE) {
        const oldest = tutorRoutineRunsCache.keys().next().value;
        if (oldest !== undefined) tutorRoutineRunsCache.delete(oldest);
      }
      tutorRoutineRunsCache.set(clean, runs);
      return runs;
    }
  } catch (_err) { logSwallowed('tasks:L121', _err); }
  return [];
}

export function loadLocalStandingRules(): any[] {
  try {
    const raw = JSON.parse(safeGet(STANDING_RULES_KEY, "[]"));
    return (Array.isArray(raw) ? raw : []).map((r: any) => normalizeStandingRule(r)).filter(Boolean);
  } catch (_err) { logSwallowed('tasks:L129', _err); return []; }
}

export function saveLocalStandingRules(rules: any[]): any[] {
  const clean = (Array.isArray(rules) ? rules : []).map((r: any) => normalizeStandingRule(r)).filter(Boolean);
  safeSet(STANDING_RULES_KEY, JSON.stringify(clean));
  return clean;
}

export function loadLocalStandingRuleAudit(): any[] {
  try {
    return normalizeStandingRuleAuditLog(JSON.parse(safeGet(STANDING_AUDIT_KEY, "[]")));
  } catch (_err) { logSwallowed('tasks:L143', _err); return []; }
}

export function saveLocalStandingRuleAudit(entries: any[]): any[] {
  const clean = normalizeStandingRuleAuditLog(entries);
  safeSet(STANDING_AUDIT_KEY, JSON.stringify(clean));
  return clean;
}

export function loadLocalProactiveAudit(): any[] {
  try {
    const raw = JSON.parse(safeGet(PROACTIVE_AUDIT_KEY, "[]"));
    return (Array.isArray(raw) ? raw : []).map((e: any) => normalizeAuditDecisionEntry(e)).slice(0, 60);
  } catch (_err) { logSwallowed('tasks:L158', _err); return []; }
}

export function saveLocalProactiveAudit(entriesOrEntry: any): any[] {
  const list = Array.isArray(entriesOrEntry) ? entriesOrEntry : [entriesOrEntry, ...loadLocalProactiveAudit()];
  const clean = list.map((e: any) => normalizeAuditDecisionEntry(e)).slice(0, 60);
  safeSet(PROACTIVE_AUDIT_KEY, JSON.stringify(clean));
  return clean;
}

export function loadLocalProactiveCalibration(): any {
  try {
    return normalizeProactivityCalibration(JSON.parse(safeGet(PROACTIVE_CAL_KEY, "{}")));
  } catch {
    return normalizeProactivityCalibration({});
  }
}

export function saveLocalProactiveCalibration(cal: any): any {
  const clean = normalizeProactivityCalibration(cal || {});
  safeSet(PROACTIVE_CAL_KEY, JSON.stringify(clean));
  return clean;
}

export function loadLocalProspectiveIntentions(): any[] {
  try {
    const raw = JSON.parse(safeGet(PROACTIVE_INTENTIONS_KEY, "[]"));
    if (Array.isArray(raw) && raw.length) {
      return raw.map((i: any) => normalizeProspectiveIntention(i)).filter(Boolean);
    }
  } catch (_err) { logSwallowed('tasks:L190', _err); }
  return getPackProspectiveIntentions(getActiveDomainPack());
}

export function saveLocalProspectiveIntentions(list: any[]): any[] {
  const clean = (Array.isArray(list) ? list : []).map((i: any) => normalizeProspectiveIntention(i)).filter(Boolean);
  safeSet(PROACTIVE_INTENTIONS_KEY, JSON.stringify(clean));
  return clean;
}

export function markTopicPracticedNow(topicKey: string): void {
  const clean = String(topicKey || "").trim();
  if (!clean) return;
  try {
    const map = JSON.parse(safeGet(TOPIC_PRACTICED_KEY, "{}"));
    map[clean.toLowerCase()] = Date.now();
    safeSet(TOPIC_PRACTICED_KEY, JSON.stringify(map));
  } catch (_err) { logSwallowed('tasks:L207', _err); }
  reconcileAndPruneProactiveQueues();
  scheduleProactiveTelemetrySync();
}

export function openThreadInProjectMode(threadId: string): void {
  const threads = loadProjectThreads();
  const target = threads.find((t: any) => t.id === threadId) || threads[0];
  if (target) {
    saveProjectThreads(threads, target.id);
    switchMode("home");
    renderTutorSidebar();
    renderTutorConversation();
  } else {
    switchMode("home");
  }
}

export function scheduleProactiveTelemetrySync(): void {
  if (telemetrySyncTimer) clearTimeout(telemetrySyncTimer);
  telemetrySyncTimer = setTimeout(() => {
    void syncProactiveTelemetryToEdge();
  }, 1600);
}

export async function syncProactiveTelemetryToEdge(): Promise<void> {
  if (!appState.edgeWorkspaceUnlocked) return;
  try {
    const domainPack = getActiveDomainPack();
    const studyState = buildLocalStudyStateSnapshot({
      quizItems: appState.parsedBrief?.items || [],
      quizState: appState.quizState || {},
      calcStore: appState.calcStore || {},
      dueCards: getCombinedDueCardCount(),
      recentPracticedTopics: loadRecentPracticedTopicsMap(),
      ingestedEvents: appState.edgeIngestState?.recentEvents || [],
      domainPack,
    });
    const endpoints = getUnifiedEdgeEndpoints();
    await edgeRelayAwareFetch(`${endpoints.origin}/api/edge/proactive/telemetry`, {
      method: "POST",
      headers: edgeAuthHeaders({ "Content-Type": "application/json" }),
      body: JSON.stringify({
        calibration: loadLocalProactiveCalibration(),
        packId: domainPack?.id || "",
        studyState,
      }),
    });
  } catch (_err) { logSwallowed('tasks:L255', _err); }
}

export function renderIngestSummaryAndLists(): void {
  const sources = Array.isArray(appState.edgeIngestState?.webhookSources) ? appState.edgeIngestState.webhookSources : [];
  const events = Array.isArray(appState.edgeIngestState?.recentEvents) ? appState.edgeIngestState.recentEvents : [];
  const meta = domEl("tasksIngestSummaryMeta");
  if (meta) {
    meta.textContent = `Sources: ${sources.length} · Events: ${events.length}`;
  }
  const srcList = domEl("tasksIngestSourcesList");
  if (srcList) {
    srcList.replaceChildren();
    if (!sources.length) {
      const empty = document.createElement("div");
      empty.className = "meta";
      empty.textContent = "No webhook sources configured yet.";
      srcList.appendChild(empty);
    } else {
      for (const s of sources) {
        const card = document.createElement("div");
        card.className = "card";
        const row = document.createElement("div");
        row.className = "row";
        const left = document.createElement("div");
        const title = document.createElement("strong");
        title.textContent = String(s.label || s.id || "Webhook");
        const sub = document.createElement("div");
        sub.className = "meta";
        sub.textContent = `${s.subject || "General"} · Priority: ${s.priority || "normal"} · Auto-triage: ${s.autoTriage ? "On" : "Off"}`;
        left.append(title, sub);
        const tag = document.createElement("span");
        tag.className = `meta-tag ${s.enabled !== false ? "ok" : ""}`;
        tag.textContent = s.enabled !== false ? "Active" : "Paused";
        row.append(left, tag);
        card.appendChild(row);
        srcList.appendChild(card);
      }
    }
  }
  const evList = domEl("tasksIngestEventsList");
  if (evList) {
    evList.replaceChildren();
    if (!events.length) {
      const empty = document.createElement("div");
      empty.className = "meta";
      empty.textContent = "No ingested events yet.";
      evList.appendChild(empty);
    } else {
      for (const e of events.slice(0, 10)) {
        const card = document.createElement("div");
        card.className = "card";
        const title = document.createElement("strong");
        title.textContent = String(e.title || e.eventType || "Event");
        const sub = document.createElement("div");
        sub.className = "meta";
        sub.textContent = `${e.source || "webhook"} · ${e.status || "received"}`;
        card.append(title, sub);
        evList.appendChild(card);
      }
    }
  }
}

export async function refreshIngestStatus(): Promise<void> {
  if (!appState.edgeWorkspaceUnlocked) {
    renderIngestSummaryAndLists();
    return;
  }
  try {
    const endpoints = getUnifiedEdgeEndpoints();
    const resp = await edgeRelayAwareFetch(endpoints.ingestStatusUrl, { headers: edgeAuthHeaders() });
    if (resp.ok) {
      const data = await resp.json().catch(() => ({}));
      appState.edgeIngestState = {
        ...appState.edgeIngestState,
        cursors: Array.isArray(data?.cursors) ? data.cursors : [],
        webhookSources: Array.isArray(data?.sources) ? data.sources : [],
        recentEvents: Array.isArray(data?.events) ? data.events : [],
        telemetrySummary: data?.telemetry || null,
      };
    }
  } catch (_err) { logSwallowed('tasks:L337', _err); }
  renderIngestSummaryAndLists();
}

export async function refreshKnowledgeGraphState(_opts: { quiet?: boolean } = {}): Promise<void> {
  const meta = domEl("tasksKgSummaryMeta");
  const buildLocalSummary = (suffix = "") => {
    const parts = [`Filter: ${kgSourceFilter}`, `Window: ${kgWindowFilter}`];
    if (kgWindowFilter === "custom" && (kgDateFrom || kgDateTo)) {
      parts.push(`${kgDateFrom || "…"} → ${kgDateTo || "…"}`);
    }
    if (kgSearchQuery.trim()) parts.push(`Query: "${kgSearchQuery.trim()}"`);
    return `${parts.join(" · ")}${suffix}`;
  };
  if (!appState.edgeWorkspaceUnlocked) {
    if (meta) meta.textContent = buildLocalSummary(" (Sign in to load graph)");
    return;
  }
  try {
    const endpoints = getUnifiedEdgeEndpoints();
    const url = new URL(endpoints.knowledgeGraphUrl, window.location.origin);
    if (kgSourceFilter !== "all") url.searchParams.set("source", kgSourceFilter);
    if (kgWindowFilter !== "all") url.searchParams.set("window", kgWindowFilter);
    if (kgWindowFilter === "custom") {
      if (kgDateFrom) url.searchParams.set("from", kgDateFrom);
      if (kgDateTo) url.searchParams.set("to", kgDateTo);
    }
    if (kgSearchQuery.trim()) url.searchParams.set("q", kgSearchQuery.trim());
    const resp = await edgeRelayAwareFetch(url.toString(), { headers: edgeAuthHeaders() });
    if (resp.ok) {
      const data = await resp.json().catch(() => ({}));
      if (meta) {
        const entities = Array.isArray(data?.entities) ? data.entities.length : 0;
        const relations = Array.isArray(data?.edges) ? data.edges.length : 0;
        const episodes = Array.isArray(data?.episodes) ? data.episodes.length : 0;
        meta.textContent = `Entities: ${entities} · Relations: ${relations} · Episodes: ${episodes}`;
      }
    }
  } catch (_err) { logSwallowed('tasks:L375', _err); }
}

export function renderProactivePolicySection(): void {
  const cal = loadLocalProactiveCalibration();
  const intentions = loadLocalProspectiveIntentions();
  const audits = loadLocalProactiveAudit();
  const sumEl = domEl("tasksProactiveSummaryMeta");
  const listEl = domEl("tasksProactiveIntentionsList");
  const auditEl = domEl("tasksProactiveAuditList");
  if (sumEl) {
    sumEl.textContent = `Focus: ${cal.dndEnabled ? "dnd" : "idle"} · Posture: ${cal.posture || "balanced"} · Trust: ${Math.round((cal.trustScore ?? 0.78) * 100)}% · Accepted: ${cal.acceptedCount || 0} · Dismissed: ${cal.dismissedCount || 0} · Intentions: ${intentions.length}`;
  }
  const dndBtn = domEl("tasksProactiveDndBtn");
  if (dndBtn) {
    const isDnd = Boolean(cal.dndEnabled);
    dndBtn.setAttribute("aria-pressed", String(isDnd));
    dndBtn.textContent = isDnd ? "Deep Focus: On" : "Deep Focus: Off";
  }
  const postureSel = domEl("tasksProactivePostureSelect") as HTMLSelectElement | null;
  if (postureSel) {
    const normalizedPosture = String(cal.posture || "balanced");
    postureSel.value = normalizedPosture === "proactive" ? "active" : normalizedPosture;
  }
  if (listEl) {
    listEl.innerHTML = intentions.length
      ? intentions
          .map(
            (i: any) => `
              <div class="card">
                <div class="proactive-card-row">
                  <div class="proactive-card-main">
                    <strong>${escapeHtml(i.title || i.id)}</strong>
                    <div class="proactive-card-sub">${escapeHtml(i.triggerType || "cue")} · ${escapeHtml(i.subject || "Mixed")}</div>
                  </div>
                  <span class="meta-tag ${i.enabled !== false ? "ok" : ""}">${i.enabled !== false ? "Active" : "Paused"}</span>
                </div>
              </div>
            `
          )
          .join("")
      : `<div class="meta">No prospective intentions configured.</div>`;
  }
  if (auditEl) {
    auditEl.innerHTML = audits.length
      ? audits
          .slice(0, 8)
          .map((a: any) => {
            const msg = a.rationale || a.reason || a.staleReason || "";
            return `<div class="card"><div class="meta"><strong>${escapeHtml(a.decision || "ABSTAIN")}</strong> · ${escapeHtml(a.title || "Evaluation")}${msg ? ` — ${escapeHtml(msg)}` : ""}</div></div>`;
          })
          .join("")
      : `<div class="meta">No POSDP interventions logged yet.</div>`;
  }
}

export async function refreshProactiveState(): Promise<void> {
  if (appState.edgeWorkspaceUnlocked) {
    try {
      const endpoints = getUnifiedEdgeEndpoints();
      const resp = await edgeRelayAwareFetch(endpoints.proactiveUrl, { headers: edgeAuthHeaders() });
      if (resp.ok) {
        const data = await resp.json().catch(() => ({}));
        if (data?.calibration) saveLocalProactiveCalibration(data.calibration);
        if (Array.isArray(data?.intentions)) saveLocalProspectiveIntentions(data.intentions);
        if (Array.isArray(data?.audits)) saveLocalProactiveAudit(data.audits);
      }
    } catch (_err) { logSwallowed('tasks:L437', _err); }
  }
  renderProactivePolicySection();
}

export function renderStandingRulesSection(): void {
  const rules = loadLocalStandingRules();
  const audit = loadLocalStandingRuleAudit();
  const metrics = summarizeStandingRulesMetrics(rules, audit);

  const summaryEl = domEl("tasksStandingSummaryMeta");
  const mActive = domEl("tasksStandingMetricActive");
  const mAuto = domEl("tasksStandingMetricAutoToday");
  const mTaint = domEl("tasksStandingMetricTaint");
  const mLocked = domEl("tasksStandingMetricLocked");
  const listEl = domEl("tasksStandingRulesList");
  const lockedEl = domEl("tasksStandingLockedList");
  const auditEl = domEl("tasksStandingAuditList");
  const presetsEl = domEl("tasksStandingPresets");

  const lockedCount = Object.keys(HARD_BLOCK_CATEGORIES || {}).length || 4;
  if (summaryEl) {
    summaryEl.textContent = `${metrics.activeCount || 0} active · Auto-approve suspended automatically on tainted turns · ${lockedCount} locked categories`;
  }
  if (mActive) mActive.textContent = String(metrics.activeCount || 0);
  if (mAuto) mAuto.textContent = String(metrics.autoApprovedToday || 0);
  if (mTaint) mTaint.textContent = String(metrics.taintSuspendedCount || 0);
  if (mLocked) mLocked.textContent = String(lockedCount);

  if (presetsEl) {
    const presets = getPackStandingRulePresets(getActiveDomainPack());
    presetsEl.innerHTML = presets
      .map((p: any) => `<button type="button" class="batch-btn" data-standing-preset="${escapeHtml(p.id)}">+ ${escapeHtml(p.label)}</button>`)
      .join("");
  }

  const filteredRules = rules.filter((r: any) => {
    const isEnabled = r.enabled !== false;
    if (standingFilterMode === "active") return isEnabled;
    if (standingFilterMode === "paused") return !isEnabled;
    return true;
  });

  if (listEl) {
    listEl.innerHTML = filteredRules.length
      ? filteredRules
          .map(
            (r: any) => `
              <div class="standing-rule-card">
                <div class="standing-rule-row">
                  <div class="standing-rule-main">
                    <strong>${escapeHtml(r.label || r.toolName)}</strong>
                    <div class="standing-rule-meta">${escapeHtml(r.toolName)} · ${r.enabled !== false ? "Active" : "Paused"}</div>
                  </div>
                  <div class="btns">
                    <button type="button" class="rec-btn" data-standing-del="${escapeHtml(r.id)}">Revoke</button>
                  </div>
                </div>
              </div>
            `
          )
          .join("")
      : `<div class="card"><div class="meta">${rules.length ? `No ${escapeHtml(standingFilterMode)} standing rules.` : "No standing auto-approval rules active. Tools with side effects ask for approval."}</div></div>`;

    listEl.querySelectorAll("button[data-standing-del]").forEach((btn: any) => {
      btn.addEventListener("click", () => {
        const next = loadLocalStandingRules().filter((x: any) => x.id !== btn.dataset.standingDel);
        saveLocalStandingRules(next);
        renderStandingRulesSection();
      });
    });
  }

  if (lockedEl) {
    lockedEl.innerHTML = Object.entries(HARD_BLOCK_CATEGORIES || {})
      .map(
        ([k, v]: [string, any]) => `
          <div class="standing-locked-card">
            <div class="standing-locked-head"><strong>${escapeHtml(v?.label || k)}</strong><span class="meta-tag warn">LOCKED</span></div>
            <div class="standing-locked-desc">${escapeHtml(v?.description || "Always requires explicit approval or hard-blocked.")}</div>
          </div>
        `
      )
      .join("");
  }

  if (auditEl) {
    auditEl.innerHTML = audit.length
      ? audit.slice(0, 8).map((a: any) => `<div class="card"><div class="meta">${escapeHtml(a.decision)} · ${escapeHtml(a.toolName)} · ${escapeHtml(a.summary || "")}</div></div>`).join("")
      : `<div class="meta">No standing rule decisions recorded yet.</div>`;
  }
}

export async function refreshStandingRulesState(): Promise<void> {
  if (appState.edgeWorkspaceUnlocked) {
    try {
      const endpoints = getUnifiedEdgeEndpoints();
      const resp = await edgeRelayAwareFetch(endpoints.standingRulesUrl, { headers: edgeAuthHeaders() });
      if (resp.ok) {
        const data = await resp.json().catch(() => ({}));
        if (Array.isArray(data?.rules)) saveLocalStandingRules(data.rules);
        if (Array.isArray(data?.audit)) saveLocalStandingRuleAudit(data.audit);
      }
    } catch (_err) { logSwallowed('tasks:L540', _err); }
  }
  renderStandingRulesSection();
}

function getActiveCodingSessionSnapshot(): any {
  if (!getPackFunctionScope(getActiveDomainPack()).isCodePack) return null;
  const sessions = Array.isArray(appState.codingSessions) ? appState.codingSessions : [];
  if (!sessions.length) return null;
  const sid = String(appState.codingActiveSessionId || "").trim();
  if (sid) {
    const matched = sessions.find((s: any) => String(s?.sessionId || s?.id || "") === sid);
    if (matched) return matched;
  }
  return sessions[0] || null;
}

export function reconcileAndPruneProactiveQueues(opts: { suppressRender?: boolean } = {}): any {
  const domainPack = getActiveDomainPack();
  const recentPracticedTopics = loadRecentPracticedTopicsMap();
  const codingSession = getActiveCodingSessionSnapshot();
  const studyState = buildLocalStudyStateSnapshot({
    quizItems: appState.parsedBrief?.items || [],
    quizState: appState.quizState || {},
    calcStore: appState.calcStore || {},
    dueCards: getCombinedDueCardCount(),
    recentPracticedTopics,
    ingestedEvents: appState.edgeIngestState?.recentEvents || [],
    domainPack,
  });
  const currentStateHash = computeProactiveQueueStateHash({
    studyState,
    recentPracticedTopics,
    codingSession,
  });

  const rawOutbox = Array.isArray(appState.edgeOutboxItems) ? appState.edgeOutboxItems : [];
  const rawFollowups = Array.isArray(appState.edgeFollowups) ? appState.edgeFollowups : [];
  const rawNudge = appState.activeProactiveNudge || null;

  const pruned = pruneStaleProactiveQueueItems({
    outboxItems: rawOutbox,
    followups: rawFollowups,
    activeNudge: rawNudge,
    recentPracticedTopics,
    currentStateHash,
    studyState,
    codingSession,
  });

  appState.edgeOutboxItems = pruned.activeOutboxItems;
  appState.edgeFollowups = pruned.activeFollowups;
  if (pruned.nudgeIsStale) {
    appState.activeProactiveNudge = null;
    const cand = rawNudge?.candidate || {};
    const nudKey = `nudge:${cand.id || rawNudge?.intention?.id || ""}:${pruned.nudgeStaleReason}`;
    if (!autoPrunedQueueIds.has(nudKey)) {
      rememberAutoPrunedQueueId(nudKey);
      saveLocalProactiveAudit(
        normalizeAuditDecisionEntry({
          candidateId: cand.id || rawNudge?.intention?.id || "",
          title: cand.title || rawNudge?.intention?.title || "Boundary Suggestion",
          source: "replannable_queue",
          focusState: getClientFocusState(),
          decision: "ABSTAIN",
          staleReason: pruned.nudgeStaleReason,
          rationale: `Auto-retired queued suggestion (${pruned.nudgeStaleReason}${pruned.nudgeMatchedTopic ? `: ${pruned.nudgeMatchedTopic}` : ""}).`,
          contentHash: cand.contentHash || "",
        })
      );
    }
  }

  const endpoints = appState.edgeWorkspaceUnlocked ? getUnifiedEdgeEndpoints() : null;
  for (const entry of pruned.staleOutboxItems) {
    const dedupKey = `outbox:${entry.id}`;
    if (entry.id && !autoPrunedQueueIds.has(dedupKey)) {
      rememberAutoPrunedQueueId(dedupKey);
      saveLocalProactiveAudit(
        normalizeAuditDecisionEntry({
          candidateId: entry.id,
          title: entry.item?.title || "Outbox Deliverable",
          source: "replannable_outbox",
          focusState: getClientFocusState(),
          decision: "ABSTAIN",
          staleReason: entry.staleReason,
          rationale: `Auto-dismissed outbox item (${entry.staleReason}${entry.matchedTopic ? `: ${entry.matchedTopic}` : ""}).`,
        })
      );
      if (endpoints) {
        void edgeRelayAwareFetch(`${endpoints.outboxItemUrl(entry.id)}/dismiss`, {
          method: "POST",
          headers: edgeAuthHeaders(),
        }).catch(() => null);
      }
    }
  }

  for (const entry of pruned.staleFollowups) {
    const dedupKey = `followup:${entry.id}`;
    if (entry.id && !autoPrunedQueueIds.has(dedupKey)) {
      rememberAutoPrunedQueueId(dedupKey);
      saveLocalProactiveAudit(
        normalizeAuditDecisionEntry({
          candidateId: entry.id,
          title: entry.item?.reason || "Scheduled Follow-Up",
          source: "replannable_followup",
          focusState: getClientFocusState(),
          decision: "ABSTAIN",
          staleReason: entry.staleReason,
          rationale: `Auto-cancelled follow-up (${entry.staleReason}${entry.matchedTopic ? `: ${entry.matchedTopic}` : ""}).`,
        })
      );
      if (endpoints) {
        void edgeRelayAwareFetch(endpoints.followupItemUrl(entry.id), {
          method: "DELETE",
          headers: edgeAuthHeaders(),
        }).catch(() => null);
      }
    }
  }

  if (!opts.suppressRender && pruned.totalPruned > 0) {
    renderBoundaryProactiveNudge({ skipReconcile: true });
    if (appState.activeMode === "tasks") {
      renderTasksView({ skipReconcile: true });
    } else {
      renderProactivePolicySection();
    }
  }

  return pruned;
}

export async function refreshTasksOutbox(): Promise<void> {
  if (appState.edgeWorkspaceUnlocked) {
    try {
      const endpoints = getUnifiedEdgeEndpoints();
      const resp = await edgeRelayAwareFetch(endpoints.outboxUrl, { headers: edgeAuthHeaders() });
      if (resp.ok) {
        const data = await resp.json().catch(() => ({}));
        appState.edgeOutboxItems = Array.isArray(data?.items)
          ? data.items
          : Array.isArray(data?.outbox)
            ? data.outbox
            : [];
      }
    } catch (_err) { logSwallowed('tasks:L687', _err); }
  }
  renderTasksView();
}

export async function refreshTasksFollowups(): Promise<void> {
  if (appState.edgeWorkspaceUnlocked) {
    try {
      const endpoints = getUnifiedEdgeEndpoints();
      const resp = await edgeRelayAwareFetch(endpoints.followupsUrl, { headers: edgeAuthHeaders() });
      if (resp.ok) {
        const data = await resp.json().catch(() => ({}));
        appState.edgeFollowups = Array.isArray(data?.items)
          ? data.items
          : Array.isArray(data?.followups)
            ? data.followups
            : [];
      }
    } catch (_err) { logSwallowed('tasks:L705', _err); }
  }
  renderTasksView();
}

function isThreadAwaitingApproval(th: any): boolean {
  if (!th) return false;
  const isInlineEvpi =
    th.pendingApproval?.category === "evpi_clarification" ||
    th.clarification?.category === "evpi_clarification" ||
    th.clarification?.pendingToolAction?.category === "evpi_clarification";
  if (isInlineEvpi) return false;
  if (th.pendingApproval) return true;
  if (th.clarification?.pendingToolAction) return true;
  const k = th.clarification?.kind;
  return k === "preference_choice" || k === "mcp_write_approval" || k === "client_tool_request" || k === "browser_takeover" || k === "paused_resumable";
}

function bindFeedApprovalList(container: HTMLElement | null): void {
  bindApprovalContainerEvents(container, {
    getThread: tid => loadProjectThreads().find((t: any) => t.id === tid),
    onRender: () => {
      renderHomePriorityDeck();
      renderTutorSidebar();
      renderTutorConversation();
      if (appState.activeMode === "tasks") renderTasksView();
    },
    onResolved: info => {
      const targetId = info?.desc?.threadId;
      if (targetId) {
        const th = loadProjectThreads().find((t: any) => t.id === targetId);
        if (th) {
          th.pendingApproval = null;
          th.clarification = null;
          th.status = th.bgJobId ? "running" : "idle";
          replaceThreadInCache(th);
        }
      }
      if (typeof window !== "undefined") {
        window.dispatchEvent(new CustomEvent("ai-kb-approval-resolved", { detail: info }));
      }
      renderHomePriorityDeck();
      renderTutorSidebar();
      renderTutorConversation();
      if (appState.activeMode === "tasks") renderTasksView();
    },
    onOpenThread: tid => openThreadInProjectMode(tid),
    onOpenTakeover: sid => void appState.approvalHandlers?.onOpenTakeover?.(sid),
    onOpenAuthModal: () => void appState.approvalHandlers?.onOpenAuthModal?.(),
    onResolveLocalPreference: async (desc, res) => {
      if (appState.approvalHandlers?.onResolveLocalPreference) {
        await appState.approvalHandlers.onResolveLocalPreference(desc, res);
      }
    },
    onResumeJob: (tid, jid) => void appState.approvalHandlers?.onResumeJob?.(tid, jid),
    onChatResumeStream: async (resp, desc) => {
      if (appState.approvalHandlers?.onChatResumeStream) {
        await appState.approvalHandlers.onChatResumeStream(resp, desc);
      }
    },
  });
}

export function loadRecentPracticedTopicsMap(): Record<string, number> {
  try {
    const raw = JSON.parse(safeGet(TOPIC_PRACTICED_KEY, "{}"));
    return raw && typeof raw === "object" && !Array.isArray(raw) ? raw : {};
  } catch (_err) { logSwallowed('tasks:L772', _err); return {}; }
}

function getCombinedDueCardCount(): number {
  try {
    const extraRaw = JSON.parse(safeGet(PROJECT_QUIZ_FLASHCARDS_KEY, "[]"));
    const extra = Array.isArray(extraRaw) ? extraRaw : [];
    const seen = new Set<string>();
    const combined: any[] = [];
    for (const c of [...extra, ...(Array.isArray(flashcardDeck) ? flashcardDeck : [])]) {
      if (!c?.id || seen.has(c.id)) continue;
      seen.add(c.id);
      combined.push(c);
    }
    return computeDeckStats(combined, loadSm2Progress(), todayIso()).due || 0;
  } catch (_err) { logSwallowed('tasks:L789', _err); return 0; }
}

export function getClientFocusState(overrides: Record<string, any> = {}): string {
  const cal = loadLocalProactiveCalibration();
  const threads = loadProjectThreads();
  const chatStreaming = getRunningThreadIdSet(threads).size > 0;
  return resolveCurrentFocusState({
    activeMode: appState.activeMode || "home",
    studioSubMode: appState.studioSubMode || "",
    calcPhase: appState.calcSession?.phase || "idle",
    quizSummaryOpen: Boolean(appState.quizShowSummary),
    voiceActive: Boolean(appState.tutorVoiceActive),
    chatStreaming,
    dndEnabled: Boolean(cal?.dndEnabled),
    ...overrides,
  });
}

export async function syncProactiveFeedbackToEdge(outcome: string, auditEntry?: any): Promise<void> {
  if (!appState.edgeWorkspaceUnlocked) return;
  try {
    const endpoints = getUnifiedEdgeEndpoints();
    await edgeRelayAwareFetch(`${endpoints.origin}/api/edge/proactive/feedback`, {
      method: "POST",
      headers: edgeAuthHeaders({ "Content-Type": "application/json" }),
      body: JSON.stringify({
        outcome,
        ...(auditEntry ? { auditEntry } : {}),
      }),
    });
  } catch (_err) { logSwallowed('tasks:L822', _err); }
}

export function clearActiveProactiveNudge({ cancelTimer = true }: { cancelTimer?: boolean } = {}): void {
  if (cancelTimer && boundaryCheckTimer) {
    clearTimeout(boundaryCheckTimer);
    boundaryCheckTimer = null;
  }
  appState.activeProactiveNudge = null;
  renderBoundaryProactiveNudge();
}

function handleBoundaryNudgeFeedback(outcome: "accepted" | "deferred" | "dismissed"): void {
  const nudge = appState.activeProactiveNudge;
  const cal = loadLocalProactiveCalibration();
  const nextCal = recordInterventionFeedback(cal, outcome, Date.now());
  saveLocalProactiveCalibration(nextCal);

  const cand = nudge?.candidate || {};
  const auditEntry = normalizeAuditDecisionEntry({
    candidateId: cand.id || nudge?.intention?.id || "",
    title: cand.title || nudge?.intention?.title || "Boundary Suggestion",
    source: "boundary_feedback",
    focusState: getClientFocusState(),
    decision: outcome === "accepted" ? "INTERVENE_NOW" : "ABSTAIN",
    netValue: nudge?.posdp?.netValue ?? 0,
    expectedUtility: nudge?.posdp?.expectedUtility ?? 0,
    interruptionCost: nudge?.posdp?.interruptionCost ?? 0,
    optionValueOfWaiting: nudge?.posdp?.optionValueOfWaiting ?? 0,
    staleReason: outcome === "accepted" ? "" : `user_${outcome}`,
    rationale: `User ${outcome} boundary suggestion (${nudge?.boundaryKind || "boundary"}).`,
    contentHash: cand.contentHash || "",
  });
  saveLocalProactiveAudit(auditEntry);
  void syncProactiveFeedbackToEdge(outcome, auditEntry);

  appState.activeProactiveNudge = null;
  renderBoundaryProactiveNudge();
  renderProactivePolicySection();

  if (outcome === "accepted" && nudge) {
    const subj = String(nudge?.intention?.subject || "").trim().toLowerCase();
    if (subj) markTopicPracticedNow(subj);
    const actionType = cand.suggestedAction || nudge?.intention?.suggestedAction;
    if (actionType === "open_studio") {
      if (appState.fcTypeFilter && cand.id === "int-quant-di-recurrence") {
        appState.fcTypeFilter = "all";
      }
      switchMode("studio", "flashcards");
      return;
    }
    const prompt = String(cand.actionPrompt || nudge?.intention?.actionPrompt || "").trim();
    if (prompt && typeof window !== "undefined") {
      window.dispatchEvent(
        new CustomEvent("ai-kb-run-proactive-prompt", {
          detail: {
            prompt,
            title: cand.title || nudge?.intention?.title || "Proactive Remediation",
            subject: nudge?.intention?.subject || "",
          },
        })
      );
    }
  }
}

function buildNudgeCardHtml(nudge: any): string {
  const cand = nudge?.candidate || {};
  const intention = nudge?.intention || {};
  const actionType = cand.suggestedAction || intention.suggestedAction;
  const ctaLabel = actionType === "open_studio" ? "Open Flashcards" : "Start Remediation";
  const title = cand.title || intention.title || "Suggested Next Step";
  const evidence = cand.evidenceSummary || nudge?.cueMatch?.evidenceSummary || nudge?.posdp?.rationale || "";
  const subject = intention.subject || "Study";
  return `
    <div class="proactive-nudge-main">
      <div class="proactive-nudge-head">
        <span class="meta-tag accent">Next Step</span>
        <strong>${escapeHtml(title)}</strong>
        <span class="meta-tag">${escapeHtml(subject)}</span>
      </div>
      <div class="proactive-nudge-evidence">${escapeHtml(evidence)}</div>
    </div>
    <div class="btns">
      <button type="button" class="primary-btn" data-nudge-action="accepted">${escapeHtml(ctaLabel)}</button>
      <button type="button" class="batch-btn" data-nudge-action="deferred">Later</button>
      <button type="button" class="rec-btn" data-nudge-action="dismissed" aria-label="Dismiss suggested next step">Dismiss</button>
    </div>
  `;
}

export function renderBoundaryProactiveNudge(opts: { skipReconcile?: boolean } = {}): void {
  if (!opts.skipReconcile && appState.activeProactiveNudge) {
    reconcileAndPruneProactiveQueues({ suppressRender: true });
  }
  const homeEl = domEl("homeProactiveNudge");
  const studioEl = domEl("studioProactiveNudge");
  const nudge = appState.activeProactiveNudge || null;
  const focus = getClientFocusState();
  const canSurface = Boolean(nudge) && focus === "idle";

  const showOnHome = canSurface && appState.activeMode === "home";
  const showOnStudio = canSurface && appState.activeMode === "studio";

  const bindTargets: Array<[HTMLElement | null, boolean]> = [
    [homeEl, showOnHome],
    [studioEl, showOnStudio],
  ];
  for (const [el, visible] of bindTargets) {
    if (!el) continue;
    el.classList.toggle("hidden", !visible);
    if (!visible) {
      el.replaceChildren();
      continue;
    }
    el.innerHTML = buildNudgeCardHtml(nudge);
    el.querySelectorAll("button[data-nudge-action]").forEach((btn: any) => {
      btn.addEventListener("click", () => {
        const act = btn.dataset.nudgeAction as "accepted" | "deferred" | "dismissed";
        if (act) handleBoundaryNudgeFeedback(act);
      });
    });
  }
}

export function evaluateAndSurfaceBoundaryNudge(boundaryKind = "boundary"): any {
  const focusState = getClientFocusState();
  if (focusState !== "idle") return null;

  const cal = loadLocalProactiveCalibration();
  if (cal.dndEnabled) return null;

  const studyState = buildLocalStudyStateSnapshot({
    quizItems: appState.parsedBrief?.items || [],
    quizState: appState.quizState || {},
    calcStore: appState.calcStore || {},
    dueCards: getCombinedDueCardCount(),
    recentPracticedTopics: loadRecentPracticedTopicsMap(),
    ingestedEvents: appState.edgeIngestState?.recentEvents || [],
    domainPack: getActiveDomainPack(),
  });

  const evalOut = evaluateProspectiveIntentions({
    intentions: loadLocalProspectiveIntentions(),
    studyState,
    focusState,
    calibration: cal,
    recentDecisions: loadLocalProactiveAudit(),
  });

  const top = evalOut?.topIntervene || null;
  if (!top) {
    if (appState.activeProactiveNudge) {
      appState.activeProactiveNudge = null;
      renderBoundaryProactiveNudge();
    }
    return null;
  }

  appState.activeProactiveNudge = {
    ...top,
    stateHash: computeProactiveQueueStateHash({
      studyState,
      recentPracticedTopics: studyState?.historySignals?.recentPracticedTopics,
      codingSession: getActiveCodingSessionSnapshot(),
    }),
    boundaryKind,
    surfacedAtMs: Date.now(),
  };
  saveLocalProactiveAudit(
    normalizeAuditDecisionEntry({
      candidateId: top.candidate?.id || top.intention?.id || "",
      title: top.candidate?.title || top.intention?.title || "Boundary Intervention",
      source: `boundary:${boundaryKind}`,
      focusState,
      decision: top.posdp?.decision || "INTERVENE_NOW",
      netValue: top.posdp?.netValue ?? 0,
      expectedUtility: top.posdp?.expectedUtility ?? 0,
      interruptionCost: top.posdp?.interruptionCost ?? 0,
      optionValueOfWaiting: top.posdp?.optionValueOfWaiting ?? 0,
      rationale: top.posdp?.rationale || top.candidate?.evidenceSummary || "",
      contentHash: top.candidate?.contentHash || "",
    })
  );
  renderBoundaryProactiveNudge();
  return appState.activeProactiveNudge;
}

export function scheduleBoundaryProactiveCheck(
  opts: { kind?: string; prevFocusState?: string; focusOverrides?: Record<string, any> } = {}
): { scheduled: boolean; suppressReason: string; dwellDelayMs: number } {
  const nextFocus = getClientFocusState(opts.focusOverrides || {});
  const prevFocus = opts.prevFocusState || appState.lastBoundaryFocusState || "idle";
  appState.lastBoundaryFocusState = nextFocus;

  const cal = loadLocalProactiveCalibration();
  const gate = detectWorkflowBoundaryTransition({
    prevFocusState: prevFocus,
    nextFocusState: nextFocus,
    eventKind: opts.kind || "",
    calibration: cal,
  });

  if (!gate.isBoundary) {
    if (nextFocus !== "idle") {
      clearActiveProactiveNudge({ cancelTimer: true });
    }
    return { scheduled: false, suppressReason: gate.suppressReason, dwellDelayMs: gate.dwellDelayMs };
  }

  if (boundaryCheckTimer) clearTimeout(boundaryCheckTimer);
  boundaryCheckTimer = setTimeout(() => {
    boundaryCheckTimer = null;
    evaluateAndSurfaceBoundaryNudge(gate.boundaryKind);
  }, gate.dwellDelayMs);

  return { scheduled: true, suppressReason: "", dwellDelayMs: gate.dwellDelayMs };
}

export function renderHomePriorityDeck(): void {
  const deck = domEl("homePriorityDeck");
  const feed = domEl("homeApprovalsFeed");
  const countEl = domEl("homeApprovalsCount");
  const listEl = domEl("homeApprovalsList");
  if (!deck) return;

  reconcileAndPruneProactiveQueues({ suppressRender: true });

  const threads = loadProjectThreads();
  const pending = threads.filter(isThreadAwaitingApproval).map(th => ({
    thread: th,
    approval: th.pendingApproval || th.clarification?.pendingToolAction || null,
  }));
  if (feed && countEl && listEl) {
    countEl.textContent = `${pending.length} pending`;
    feed.classList.toggle("hidden", pending.length === 0);
    listEl.innerHTML = pending
      .slice(0, 4)
      .map(({ thread, approval }) => buildCompactApprovalFeedCardHtml(thread, approval))
      .join("");
    bindFeedApprovalList(listEl);
  }
  renderBoundaryProactiveNudge({ skipReconcile: true });
  const allTasksBtn = domEl("homeViewAllTasksBtn");
  if (allTasksBtn && !allTasksBtn.dataset.bound) {
    allTasksBtn.dataset.bound = "1";
    allTasksBtn.addEventListener("click", () => switchMode("tasks"));
  }
}

export function renderTasksView(opts: { skipReconcile?: boolean } = {}): void {
  if (!opts.skipReconcile) {
    reconcileAndPruneProactiveQueues({ suppressRender: true });
  }
  const threads = loadProjectThreads();
  const runningIds = getRunningThreadIdSet(threads);
  const pending = threads.filter(isThreadAwaitingApproval);
  const outbox = Array.isArray(appState.edgeOutboxItems) ? appState.edgeOutboxItems : [];
  const jobs = Array.isArray(appState.tasksServerJobs) ? appState.tasksServerJobs : [];
  const followups = Array.isArray(appState.edgeFollowups) ? appState.edgeFollowups : [];
  const reminders = Array.isArray(appState.edgeReminders) ? appState.edgeReminders : [];
  const notifs = Array.isArray(appState.edgeNotifications) ? appState.edgeNotifications : [];

  const approvalEl = domEl("tasksCountApproval");
  if (approvalEl) approvalEl.textContent = String(pending.length);
  const runningEl = domEl("tasksCountRunning");
  if (runningEl) runningEl.textContent = String(runningIds.size);
  const scheduledEl = domEl("tasksCountScheduled");
  if (scheduledEl) scheduledEl.textContent = String(reminders.length + (appState.edgeRoutines?.length || 0));
  const completedEl = domEl("tasksCountCompleted");
  if (completedEl) completedEl.textContent = String(jobs.filter((j: { status?: string }) => j.status === "completed").length + outbox.length);

  const appList = domEl("tasksApprovalList");
  if (appList) {
    appList.innerHTML = pending.length
      ? pending.map((th: any) => buildCompactApprovalFeedCardHtml(th, th.pendingApproval || th.clarification?.pendingToolAction || null)).join("")
      : `<div class="card"><div class="meta">No pending approvals.</div></div>`;
    bindFeedApprovalList(appList);
  }

  const obCount = domEl("tasksOutboxCountLabel");
  const obList = domEl("tasksOutboxList");
  const obClear = domEl<HTMLButtonElement>("tasksOutboxClearBtn");
  if (obCount) obCount.textContent = `(${outbox.length})`;
  if (obClear) obClear.disabled = outbox.length === 0;
  if (obList) {
    obList.innerHTML = outbox.length
      ? outbox.map((item: any) => `<div class="card duet-outbox-card"><strong>${escapeHtml(item.title || "Deliverable")}</strong><div class="meta">${escapeHtml(item.summary || "")}</div></div>`).join("")
      : `<div class="card"><div class="meta">Outbox is empty.</div></div>`;
  }

  const jobsList = domEl("tasksJobsList");
  if (jobsList) {
    jobsList.innerHTML = jobs.length
      ? jobs
          .slice(0, 12)
          .map(
            (j: any) => `
              <div class="card">
                <div class="row">
                  <div><strong>${escapeHtml(j.title || j.id)}</strong><div class="meta">${escapeHtml(j.status || "idle")}</div></div>
                  ${j.threadId ? `<button type="button" class="batch-btn" data-job-thr="${escapeHtml(j.threadId)}">View Thread</button>` : ""}
                </div>
              </div>
            `
          )
          .join("")
      : `<div class="card"><div class="meta">No active background jobs.</div></div>`;
    jobsList.querySelectorAll("button[data-job-thr]").forEach((btn: any) => {
      btn.addEventListener("click", () => openThreadInProjectMode(btn.dataset.jobThr || ""));
    });
  }

  const schedList = domEl("tasksScheduledList");
  if (schedList) {
    schedList.innerHTML = reminders.length
      ? reminders.map((r: any) => `<div class="card"><strong>${escapeHtml(r.message || "Reminder")}</strong><div class="meta">${escapeHtml(r.dueAt || "")}</div></div>`).join("")
      : `<div class="card"><div class="meta">No upcoming reminders scheduled.</div></div>`;
  }

  const fuList = domEl("tasksFollowupsList");
  if (fuList) {
    fuList.innerHTML = followups.length
      ? followups.map((f: any) => `<div class="card"><strong>${escapeHtml(f.reason || "Follow-up")}</strong><div class="meta">${escapeHtml(f.status || "scheduled")}</div></div>`).join("")
      : `<div class="card"><div class="meta">No proactive follow-ups queued.</div></div>`;
  }

  const alList = domEl("tasksAlertsList");
  if (alList) {
    alList.innerHTML = notifs.length
      ? notifs.slice(0, 10).map((n: any) => `<div class="card"><strong>${escapeHtml(n.title || "Alert")}</strong><div class="meta">${escapeHtml(n.body || "")}</div></div>`).join("")
      : `<div class="card"><div class="meta">No alerts.</div></div>`;
  }

  getFeatureHooks().renderTasksRoutinesList();
  renderMorningBriefCard("tasks");
  renderStandingRulesSection();
  renderProactivePolicySection();
  renderCloudContinuityCard(getCachedCloudDigest());
}

function renderMissedActivityList(digest: CloudCatchupDigest | null): void {
  const listEl = domEl("tasksCloudMissedList");
  if (!listEl) return;
  while (listEl.firstChild) listEl.removeChild(listEl.firstChild);

  const items = buildMissedActivityBriefItems(digest, 4);
  if (!items.length) {
    listEl.classList.add("hidden");
    return;
  }

  for (const item of items) {
    const row = document.createElement("div");
    row.style.display = "flex";
    row.style.alignItems = "center";
    row.style.justifyContent = "space-between";
    row.style.gap = "10px";
    row.style.padding = "6px 0";
    row.style.borderTop = "1px solid var(--border, rgba(148,163,184,0.18))";

    const info = document.createElement("div");
    info.style.minWidth = "0";
    const title = document.createElement("div");
    title.className = "meta";
    title.style.fontWeight = "600";
    title.style.color = "var(--text, #e2e8f0)";
    title.textContent = item.badge;
    const desc = document.createElement("div");
    desc.className = "meta";
    desc.textContent = item.summary;
    info.appendChild(title);
    info.appendChild(desc);

    const link = document.createElement("a");
    link.className = "batch-btn";
    link.href = item.url.startsWith("/") ? item.url : "/?mode=tasks";
    link.style.textDecoration = "none";
    link.style.whiteSpace = "nowrap";
    link.textContent = item.actionLabel;

    row.appendChild(info);
    row.appendChild(link);
    listEl.appendChild(row);
  }
  listEl.classList.remove("hidden");
}

function updateCloudPushButton(digest: CloudCatchupDigest | null, canSync: boolean): void {
  const pushBtn = domEl("tasksCloudPushBtn") as HTMLButtonElement | null;
  if (!pushBtn) return;
  const permission = typeof window !== "undefined" && "Notification" in window
    ? Notification.permission
    : "unsupported";
  const serverHasSub = Boolean(digest?.cloud?.pushReady || (digest?.cloud?.pushSubscriptionCount || 0) > 0);
  const alertsArmed = permission === "granted" && serverHasSub;
  pushBtn.textContent = alertsArmed ? "Alerts On" : "Enable Alerts";
  pushBtn.disabled = !canSync;
}

function renderCloudContinuityCard(digest: CloudCatchupDigest | null): void {
  const summaryEl = domEl("tasksCloudContinuitySummary");
  const metaEl = domEl("tasksCloudContinuityMeta");
  const resumeBtn = domEl("tasksCloudResumeBtn") as HTMLButtonElement | null;
  if (!summaryEl || !metaEl) return;

  const canSync = canAccessCloudRuns();
  const runtimeLabel = digest?.cloud?.runtime === "worker" ? "Edge Worker" : "Cloud runtime";
  const wsLabel = appState.edgeWsStatus === "connected"
    ? "Live link connected"
    : appState.edgeWsStatus === "connecting"
      ? "Reconnecting live link…"
      : appState.edgeWorkspaceUnlocked
        ? "Auto-reconnect armed"
        : canSync
          ? `${runtimeLabel} active`
          : "Unlock workspace to sync";

  updateCloudPushButton(digest, canSync);

  if (!digest || !digest.ok) {
    summaryEl.textContent = `${wsLabel} · Cloud keeps running when your phone is off`;
    metaEl.textContent = "7-day retention · Graceful checkpointing · Auto-cascade (no weekly freeze)";
    if (resumeBtn) resumeBtn.disabled = !canSync;
    renderMissedActivityList(null);
    return;
  }

  const c = digest.counts || {};
  const cloud = digest.cloud || {};
  const uptimeLabel = formatRelativeDurationShort((cloud.uptimeSec || 0) * 1000);
  const parts: string[] = [];
  if (digest.offlineDurationLabel) parts.push(`Away ${digest.offlineDurationLabel}`);
  if ((c.completedSince || 0) > 0) parts.push(`${c.completedSince} finished`);
  if ((c.waitingApproval || 0) > 0) parts.push(`${c.waitingApproval} need approval`);
  if ((c.pausedResumable || 0) > 0) parts.push(`${c.pausedResumable} paused`);
  if ((c.running || 0) > 0) parts.push(`${c.running} running`);
  if ((c.queued || 0) > 0) parts.push(`${c.queued} queued`);
  if ((c.failedSince || 0) > 0) parts.push(`${c.failedSince} failed`);

  summaryEl.textContent = parts.length
    ? `${wsLabel} · ${parts.join(" · ")}`
    : `${wsLabel} · All quiet while away (up ${uptimeLabel})`;

  const retDays = cloud.retentionDays || 7;
  const maxJobs = cloud.maxJobs || 128;
  const schedLabel = cloud.schedulerActive === false ? "Scheduler paused" : "Scheduler active";
  const metaParts: string[] = [
    schedLabel,
    `${retDays}-day retention (${maxJobs} jobs)`,
  ];
  if (cloud.nextWakeLabel) metaParts.push(`Next wake ${cloud.nextWakeLabel}`);
  const keyCount = cloud.fallbackKeyCount || 0;
  metaParts.push(keyCount > 1 ? `No weekly freeze · ${keyCount}-key cascade` : "No weekly freeze · Auto-cascade");
  metaEl.textContent = metaParts.join(" · ");

  if (resumeBtn) {
    resumeBtn.disabled = !canSync;
  }
  renderMissedActivityList(digest);
}

function setCloudContinuityNotice(msg: string, isError = false): void {
  const el = domEl("tasksCloudContinuityNotice");
  if (!el) return;
  el.textContent = msg;
  el.classList.toggle("hidden", !msg);
  el.style.color = isError ? "var(--danger, #f87171)" : "var(--good, #34d399)";
}

function bindCloudContinuityControls(): void {
  const pushBtn = domEl("tasksCloudPushBtn") as HTMLButtonElement | null;
  if (pushBtn && !pushBtn.dataset.bound) {
    pushBtn.dataset.bound = "1";
    pushBtn.addEventListener("click", () => {
      void (async () => {
        pushBtn.disabled = true;
        setCloudContinuityNotice("Arming locked-screen push alerts…");
        const result = await enablePhonePushAlerts();
        pushBtn.disabled = !canAccessCloudRuns();
        setCloudContinuityNotice(result.message, !result.ok);
        updateCloudPushButton(getCachedCloudDigest(), canAccessCloudRuns());
      })();
    });
  }

  const catchupBtn = domEl("tasksCloudCatchupBtn") as HTMLButtonElement | null;
  if (catchupBtn && !catchupBtn.dataset.bound) {
    catchupBtn.dataset.bound = "1";
    catchupBtn.addEventListener("click", () => {
      void (async () => {
        catchupBtn.disabled = true;
        setCloudContinuityNotice("Syncing cloud activity…");
        const digest = await runPhoneWakeCatchup("manual", true);
        catchupBtn.disabled = false;
        if (digest) {
          renderCloudContinuityCard(digest);
          setCloudContinuityNotice("Synced latest cloud status.");
        } else {
          setCloudContinuityNotice(
            canAccessCloudRuns() ? "Could not reach cloud digest endpoint." : "Unlock workspace first to sync.",
            true
          );
        }
      })();
    });
  }

  const resumeBtn = domEl("tasksCloudResumeBtn") as HTMLButtonElement | null;
  if (resumeBtn && !resumeBtn.dataset.bound) {
    resumeBtn.dataset.bound = "1";
    resumeBtn.addEventListener("click", () => {
      void (async () => {
        resumeBtn.disabled = true;
        setCloudContinuityNotice("Checking for paused or queued cloud runs…");
        const digest = await triggerCloudWakeRecovery();
        resumeBtn.disabled = !canAccessCloudRuns();
        if (digest) {
          renderCloudContinuityCard(digest);
          const launched = digest.recovery?.launchedCount || 0;
          const resumable = digest.recovery?.resumableCount || 0;
          setCloudContinuityNotice(
            launched > 0
              ? `Resumed ${launched} cloud run${launched === 1 ? "" : "s"}.`
              : resumable > 0
                ? `Recovered ${resumable} checkpointed run${resumable === 1 ? "" : "s"}.`
                : "No paused runs waiting right now."
          );
        } else {
          setCloudContinuityNotice(
            canAccessCloudRuns() ? "Wake recovery unavailable." : "Unlock workspace first to resume runs.",
            true
          );
        }
      })();
    });
  }
}

export function initInspectorToggleBindings(): void {
  const standingTabs = domEl("tasksStandingFilterTabs");
  if (standingTabs && !standingTabs.dataset.bound) {
    standingTabs.dataset.bound = "1";
    standingTabs.querySelectorAll("button[data-standing-filter]").forEach((btn: any) => {
      btn.addEventListener("click", () => {
        standingFilterMode = btn.dataset.standingFilter || "all";
        standingTabs.querySelectorAll("button[data-standing-filter]").forEach((x: any) => {
          x.classList.toggle("active", x === btn);
          x.setAttribute("aria-selected", String(x === btn));
        });
        renderStandingRulesSection();
      });
    });
  }

  const inspectorTabBar = domEl("inspectorTabBar");
  if (inspectorTabBar && !inspectorTabBar.dataset.bound) {
    inspectorTabBar.dataset.bound = "1";
    const paneMap: Record<string, string> = {
      proactivity: "inspectorPaneProactivity",
      security: "inspectorPaneSecurity",
      retrieval: "inspectorPaneRetrieval",
      connectors: "inspectorPaneConnectors",
    };
    inspectorTabBar.querySelectorAll("button[data-inspector-tab]").forEach((btn: any) => {
      btn.addEventListener("click", () => {
        const nextTab = String(btn.dataset.inspectorTab || "proactivity");
        inspectorTabBar.querySelectorAll("button[data-inspector-tab]").forEach((x: any) => {
          const isActive = x === btn;
          x.classList.toggle("active", isActive);
          x.setAttribute("aria-selected", String(isActive));
        });
        for (const [key, paneId] of Object.entries(paneMap)) {
          domEl(paneId)?.classList.toggle("hidden", key !== nextTab);
        }
        if (nextTab === "proactivity") void refreshProactiveState();
      });
    });
  }

  const dndBtn = domEl("tasksProactiveDndBtn");
  if (dndBtn && !dndBtn.dataset.bound) {
    dndBtn.dataset.bound = "1";
    dndBtn.addEventListener("click", () => {
      const cal = loadLocalProactiveCalibration();
      cal.dndEnabled = !Boolean(cal.dndEnabled);
      saveLocalProactiveCalibration(cal);
      renderProactivePolicySection();
      renderBoundaryProactiveNudge();
    });
  }
  const postureSel = domEl("tasksProactivePostureSelect") as HTMLSelectElement | null;
  if (postureSel && !postureSel.dataset.bound) {
    postureSel.dataset.bound = "1";
    postureSel.addEventListener("change", () => {
      const cal = loadLocalProactiveCalibration();
      cal.posture = postureSel.value || "balanced";
      saveLocalProactiveCalibration(cal);
      renderProactivePolicySection();
      renderBoundaryProactiveNudge();
    });
  }

  const autoTriageChk = domEl("tasksWebhookAutoTriageChk") as HTMLInputElement | null;
  if (autoTriageChk && !autoTriageChk.dataset.bound) {
    autoTriageChk.dataset.bound = "1";
    autoTriageChk.checked = safeGet(WEBHOOK_AUTO_TRIAGE_KEY, "0") === "1";
    autoTriageChk.addEventListener("change", () => {
      safeSet(WEBHOOK_AUTO_TRIAGE_KEY, autoTriageChk.checked ? "1" : "0");
    });
  }

  const kgSourceWrap = domEl("tasksKgSourceFilters");
  if (kgSourceWrap && !kgSourceWrap.dataset.bound) {
    kgSourceWrap.dataset.bound = "1";
    kgSourceWrap.querySelectorAll("button[data-kg-source]").forEach((btn: any) => {
      btn.addEventListener("click", () => {
        kgSourceFilter = String(btn.dataset.kgSource || "all");
        kgSourceWrap.querySelectorAll("button[data-kg-source]").forEach((x: any) => {
          const isActive = x === btn;
          x.classList.toggle("active", isActive);
          x.setAttribute("aria-pressed", String(isActive));
        });
        const meta = domEl("tasksKgSummaryMeta");
        if (meta && !meta.textContent?.includes("Entities:")) {
          meta.textContent = `Filter: ${kgSourceFilter} · Window: ${kgWindowFilter}`;
        }
        void refreshKnowledgeGraphState({ quiet: true });
      });
    });
  }

  const kgTimeWrap = domEl("tasksKgTimeFilters");
  if (kgTimeWrap && !kgTimeWrap.dataset.bound) {
    kgTimeWrap.dataset.bound = "1";
    kgTimeWrap.querySelectorAll("button[data-kg-window]").forEach((btn: any) => {
      btn.addEventListener("click", () => {
        kgWindowFilter = String(btn.dataset.kgWindow || "all");
        kgTimeWrap.querySelectorAll("button[data-kg-window]").forEach((x: any) => {
          const isActive = x === btn;
          x.classList.toggle("active", isActive);
          x.setAttribute("aria-pressed", String(isActive));
        });
        domEl("tasksKgDateRange")?.classList.toggle("hidden", kgWindowFilter !== "custom");
        void refreshKnowledgeGraphState({ quiet: true });
      });
    });
  }

  const kgFromInp = domEl("tasksKgDateFrom") as HTMLInputElement | null;
  if (kgFromInp && !kgFromInp.dataset.bound) {
    kgFromInp.dataset.bound = "1";
    kgFromInp.addEventListener("change", () => {
      kgDateFrom = String(kgFromInp.value || "");
      void refreshKnowledgeGraphState({ quiet: true });
    });
  }

  const kgToInp = domEl("tasksKgDateTo") as HTMLInputElement | null;
  if (kgToInp && !kgToInp.dataset.bound) {
    kgToInp.dataset.bound = "1";
    kgToInp.addEventListener("change", () => {
      kgDateTo = String(kgToInp.value || "");
      void refreshKnowledgeGraphState({ quiet: true });
    });
  }

  const kgSearchInp = domEl("tasksKgSearchInput") as HTMLInputElement | null;
  if (kgSearchInp && !kgSearchInp.dataset.bound) {
    kgSearchInp.dataset.bound = "1";
    kgSearchInp.addEventListener("input", () => {
      kgSearchQuery = String(kgSearchInp.value || "");
      void refreshKnowledgeGraphState({ quiet: true });
    });
  }

  const kgRefreshBtn = domEl("tasksKgRefreshBtn");
  if (kgRefreshBtn && !kgRefreshBtn.dataset.bound) {
    kgRefreshBtn.dataset.bound = "1";
    kgRefreshBtn.addEventListener("click", () => void refreshKnowledgeGraphState());
  }

  const kgConsolidateBtn = domEl("tasksKgConsolidateBtn");
  if (kgConsolidateBtn && !kgConsolidateBtn.dataset.bound) {
    kgConsolidateBtn.dataset.bound = "1";
    kgConsolidateBtn.addEventListener("click", async () => {
      const notice = domEl("tasksKgNotice");
      if (!appState.edgeWorkspaceUnlocked) {
        if (notice) {
          notice.textContent = "Sign in to consolidate cross-session knowledge graph entries.";
          notice.classList.remove("hidden");
        }
        return;
      }
      try {
        const endpoints = getUnifiedEdgeEndpoints();
        const resp = await edgeRelayAwareFetch(`${endpoints.knowledgeGraphUrl}/consolidate`, {
          method: "POST",
          headers: edgeAuthHeaders({ "Content-Type": "application/json" }),
        });
        if (notice) {
          notice.textContent = resp.ok ? "Graph consolidation triggered." : "Graph consolidation unavailable.";
          notice.classList.remove("hidden");
        }
        if (resp.ok) void refreshKnowledgeGraphState();
      } catch (err) {
        if (notice) {
          notice.textContent = err instanceof Error ? err.message : "Graph consolidation unavailable.";
          notice.classList.remove("hidden");
        }
      }
    });
  }

  // Webhook source creation & ingest sync bindings
  const whNewBtn = domEl("tasksWebhookNewBtn");
  const whForm = domEl("tasksWebhookForm");
  const whCancelBtn = domEl("tasksWebhookCancelBtn");
  const whSaveBtn = domEl("tasksWebhookSaveBtn");
  const whCopyBtn = domEl("tasksWebhookCopySecretBtn");
  const whDismissBtn = domEl("tasksWebhookDismissSecretBtn");
  const ingestSyncBtn = domEl("tasksIngestSyncBtn");
  const setWhFormOpen = (open: boolean) => {
    whForm?.classList.toggle("hidden", !open);
    whNewBtn?.setAttribute("aria-expanded", String(open));
  };
  if (whNewBtn && !whNewBtn.dataset.bound) {
    whNewBtn.dataset.bound = "1";
    whNewBtn.addEventListener("click", () => {
      const isCurrentlyOpen = Boolean(whForm && !whForm.classList.contains("hidden"));
      setWhFormOpen(!isCurrentlyOpen);
    });
  }
  if (whCancelBtn && !whCancelBtn.dataset.bound) {
    whCancelBtn.dataset.bound = "1";
    whCancelBtn.addEventListener("click", () => setWhFormOpen(false));
  }
  if (whSaveBtn && !whSaveBtn.dataset.bound) {
    whSaveBtn.dataset.bound = "1";
    whSaveBtn.addEventListener("click", async () => {
      const label = String((domEl("tasksWebhookLabelInput") as HTMLInputElement | null)?.value || "").trim();
      const subject = String((domEl("tasksWebhookSubjectInput") as HTMLInputElement | null)?.value || "General").trim();
      const priority = String((domEl("tasksWebhookPrioritySelect") as HTMLSelectElement | null)?.value || "normal");
      const routineId = String((domEl("tasksWebhookRoutineSelect") as HTMLSelectElement | null)?.value || "");
      const autoTriage = Boolean(
        (domEl("tasksWebhookAutoTriageChk") as HTMLInputElement | null)?.checked ??
          (safeGet(WEBHOOK_AUTO_TRIAGE_KEY, "0") === "1")
      );
      const notice = domEl("tasksWebhookFormNotice");
      if (!label) {
        if (notice) {
          notice.textContent = "Enter a source label first.";
          notice.classList.remove("hidden");
        }
        return;
      }
      safeSet(WEBHOOK_AUTO_TRIAGE_KEY, autoTriage ? "1" : "0");
      const localId = `wh_${Date.now().toString(36)}`;
      const entry = {
        id: localId,
        label,
        subject,
        priority,
        routineId,
        autoTriage,
        enabled: true,
        createdAt: new Date().toISOString(),
      };
      let createdUrl = `${window.location.origin}/api/edge/webhooks/${encodeURIComponent(localId)}`;
      let createdSecret = "";
      if (appState.edgeWorkspaceUnlocked) {
        try {
          const endpoints = getUnifiedEdgeEndpoints();
          const resp = await edgeRelayAwareFetch(`${endpoints.origin}/api/edge/webhooks`, {
            method: "POST",
            headers: edgeAuthHeaders({ "Content-Type": "application/json" }),
            body: JSON.stringify(entry),
          });
          if (resp.ok) {
            const data = await resp.json().catch(() => ({}));
            if (data?.id) entry.id = String(data.id);
            if (data?.url) createdUrl = String(data.url);
            if (data?.secret) createdSecret = String(data.secret);
          }
        } catch (err) {
          if (notice) {
            notice.textContent = err instanceof Error ? err.message : "Saved locally.";
            notice.classList.remove("hidden");
          }
        }
      }
      const prevSources = Array.isArray(appState.edgeIngestState?.webhookSources)
        ? appState.edgeIngestState.webhookSources
        : [];
      appState.edgeIngestState = {
        ...appState.edgeIngestState,
        webhookSources: [entry, ...prevSources],
      };
      renderIngestSummaryAndLists();
      if (notice) {
        notice.textContent = appState.edgeWorkspaceUnlocked
          ? "Webhook source created."
          : "Saved locally (sign in to activate live endpoint).";
        notice.classList.remove("hidden");
      }
      if (createdSecret) {
        const banner = domEl("tasksWebhookSecretBanner");
        const urlEl = domEl("tasksWebhookSecretUrl");
        const valEl = domEl("tasksWebhookSecretValue");
        if (urlEl) urlEl.textContent = createdUrl;
        if (valEl) valEl.textContent = createdSecret;
        banner?.classList.remove("hidden");
      }
      const lblInp = domEl("tasksWebhookLabelInput") as HTMLInputElement | null;
      if (lblInp) lblInp.value = "";
      setWhFormOpen(false);
    });
  }
  if (whCopyBtn && !whCopyBtn.dataset.bound) {
    whCopyBtn.dataset.bound = "1";
    whCopyBtn.addEventListener("click", () => {
      const url = domEl("tasksWebhookSecretUrl")?.textContent || "";
      const sec = domEl("tasksWebhookSecretValue")?.textContent || "";
      if (url && sec && navigator.clipboard?.writeText) {
        void navigator.clipboard.writeText(`curl -X POST "${url}" -H "X-Webhook-Secret: ${sec}" -H "Content-Type: application/json" -d '{}'`).catch(() => {});
      }
    });
  }
  if (whDismissBtn && !whDismissBtn.dataset.bound) {
    whDismissBtn.dataset.bound = "1";
    whDismissBtn.addEventListener("click", () => domEl("tasksWebhookSecretBanner")?.classList.add("hidden"));
  }
  if (ingestSyncBtn && !ingestSyncBtn.dataset.bound) {
    ingestSyncBtn.dataset.bound = "1";
    ingestSyncBtn.addEventListener("click", () => void refreshIngestStatus());
  }

  // Proactive follow-up form toggle bindings
  const fuToggleBtn = domEl("tasksFollowupToggleBtn");
  const fuForm = domEl("tasksFollowupForm");
  const fuCancelBtn = domEl("tasksFollowupCancelBtn");
  const fuSubmitBtn = domEl("tasksFollowupSubmitBtn");
  const setFollowupFormOpen = (open: boolean) => {
    appState.tasksFollowupFormOpen = open;
    fuForm?.classList.toggle("hidden", !open);
    fuToggleBtn?.setAttribute("aria-expanded", String(open));
  };
  if (fuToggleBtn && !fuToggleBtn.dataset.bound) {
    fuToggleBtn.dataset.bound = "1";
    fuToggleBtn.addEventListener("click", () => setFollowupFormOpen(!appState.tasksFollowupFormOpen));
  }
  if (fuCancelBtn && !fuCancelBtn.dataset.bound) {
    fuCancelBtn.dataset.bound = "1";
    fuCancelBtn.addEventListener("click", () => setFollowupFormOpen(false));
  }
  if (fuSubmitBtn && !fuSubmitBtn.dataset.bound) {
    fuSubmitBtn.dataset.bound = "1";
    fuSubmitBtn.addEventListener("click", async () => {
      const reason = String((domEl("tasksFollowupReasonInput") as HTMLInputElement | null)?.value || "").trim();
      const delayMinutes = Math.max(1, Number((domEl("tasksFollowupDelayInput") as HTMLInputElement | null)?.value || 60));
      const role = String((domEl("tasksFollowupRoleSelect") as HTMLSelectElement | null)?.value || "coordinator");
      const prompt = String((domEl("tasksFollowupPromptInput") as HTMLTextAreaElement | null)?.value || "").trim();
      const notice = domEl("tasksFollowupNotice");
      if (!reason) {
        if (notice) {
          notice.textContent = "Enter a reason or check-in title first.";
          notice.classList.remove("hidden");
        }
        return;
      }
      const item = {
        id: `fu_${Date.now().toString(36)}`,
        reason,
        delayMinutes,
        role,
        prompt,
        dueAt: new Date(Date.now() + delayMinutes * 60_000).toISOString(),
        status: appState.edgeWorkspaceUnlocked ? "scheduled" : "local_queued",
      };
      if (appState.edgeWorkspaceUnlocked) {
        try {
          const endpoints = getUnifiedEdgeEndpoints();
          await edgeRelayAwareFetch(endpoints.followupsUrl, {
            method: "POST",
            headers: edgeAuthHeaders({ "Content-Type": "application/json" }),
            body: JSON.stringify(item),
          });
        } catch (err) {
          if (notice) {
            notice.textContent = err instanceof Error ? err.message : "Follow-up queued locally.";
            notice.classList.remove("hidden");
          }
        }
      }
      const prev = Array.isArray(appState.edgeFollowups) ? appState.edgeFollowups : [];
      appState.edgeFollowups = [item, ...prev];
      const reasonInp = domEl("tasksFollowupReasonInput") as HTMLInputElement | null;
      const promptInp = domEl("tasksFollowupPromptInput") as HTMLTextAreaElement | null;
      if (reasonInp) reasonInp.value = "";
      if (promptInp) promptInp.value = "";
      if (notice) {
        notice.textContent = "Follow-up scheduled.";
        notice.classList.remove("hidden");
      }
      setFollowupFormOpen(false);
      renderTasksView();
    });
  }

  const recallSel = domEl("qbatTargetRecallSelect") as HTMLSelectElement | null;
  const syncQbatModeUi = (mode: string, targetRecall?: string) => {
    const cleanMode = mode === "performance" || mode === "consistency" ? mode : "auto";
    const cleanRecall =
      targetRecall === "0.85" || targetRecall === "0.90" || targetRecall === "0.95" || targetRecall === "0.99"
        ? targetRecall
        : recallSel?.value || "0.95";
    document.querySelectorAll("button[data-qbat-mode]").forEach((b: Element) => {
      const btn = b as HTMLButtonElement;
      const isActive = String(btn.dataset.qbatMode || "") === cleanMode;
      btn.classList.toggle("active", isActive);
      btn.setAttribute("aria-pressed", String(isActive));
    });
    if (recallSel) recallSel.value = cleanRecall;
    const meta = domEl("qbatSearchHardnessMeta");
    if (meta) {
      meta.textContent =
        cleanMode === "performance"
          ? `Performance mode · Minimizes probe budget (target recall ${cleanRecall})`
          : cleanMode === "consistency"
            ? `Consistency mode · Holds target recall ${cleanRecall} across hard queries`
            : `Auto Consistency for search · D1/σ evaluated per query (target recall ${cleanRecall})`;
    }
  };

  let savedQbatMode = "auto";
  let savedQbatRecall = "0.95";
  try {
    const raw = JSON.parse(safeGet(PROJECT_QBAT_CONFIG_KEY, "{}"));
    if (raw?.mode) savedQbatMode = String(raw.mode);
    if (raw?.targetRecall) savedQbatRecall = String(raw.targetRecall);
  } catch (_err) { logSwallowed('tasks:L1740', _err); }
  syncQbatModeUi(savedQbatMode, savedQbatRecall);

  document.querySelectorAll("button[data-qbat-mode]").forEach((el: Element) => {
    const btn = el as HTMLButtonElement;
    if (btn.dataset.qbatBound) return;
    btn.dataset.qbatBound = "1";
    btn.addEventListener("click", () => {
      const mode = String(btn.dataset.qbatMode || "auto");
      let cfg: Record<string, string> = {};
      try {
        cfg = JSON.parse(safeGet(PROJECT_QBAT_CONFIG_KEY, "{}")) || {};
      } catch (_err) { logSwallowed('tasks:L1751', _err); }
      cfg.mode = mode;
      safeSet(PROJECT_QBAT_CONFIG_KEY, JSON.stringify(cfg));
      syncQbatModeUi(mode, cfg.targetRecall);
    });
  });

  if (recallSel && !recallSel.dataset.bound) {
    recallSel.dataset.bound = "1";
    recallSel.addEventListener("change", () => {
      const targetRecall = recallSel.value || "0.95";
      let cfg: Record<string, string> = {};
      try {
        cfg = JSON.parse(safeGet(PROJECT_QBAT_CONFIG_KEY, "{}")) || {};
      } catch (_err) { logSwallowed('tasks:L1766', _err); }
      cfg.targetRecall = targetRecall;
      safeSet(PROJECT_QBAT_CONFIG_KEY, JSON.stringify(cfg));
      syncQbatModeUi(cfg.mode || "auto", targetRecall);
    });
  }

  renderProactivePolicySection();
}

export async function refreshTasksData(): Promise<void> {
  const refreshBtn = domEl("tasksRefreshBtn");
  if (refreshBtn && !refreshBtn.dataset.bound) {
    refreshBtn.dataset.bound = "1";
    refreshBtn.addEventListener("click", () => void refreshTasksData());
  }
  const filterTabs = domEl("tasksFilterTabs");
  if (filterTabs && !filterTabs.dataset.bound) {
    filterTabs.dataset.bound = "1";
    filterTabs.querySelectorAll("button[data-tasks-filter]").forEach((btn: any) => {
      btn.addEventListener("click", () => {
        appState.tasksFilterMode = btn.dataset.tasksFilter || "all";
        filterTabs.querySelectorAll("button[data-tasks-filter]").forEach((x: any) => {
          x.classList.toggle("active", x === btn);
          x.setAttribute("aria-selected", String(x === btn));
        });
        renderTasksView();
      });
    });
  }
  initInspectorToggleBindings();
  bindCloudContinuityControls();

  const canQueryRemoteJobs =
    !appState.edgeAuthState?.checked ||
    Boolean(appState.edgeWorkspaceUnlocked) ||
    Boolean(appState.edgeAuthState?.needsBootstrap);
  if (canQueryRemoteJobs) {
    try {
      const endpoints = getUnifiedEdgeEndpoints();
      const jobsUrl = endpoints.isLocalExpress ? `${endpoints.origin}/api/project/jobs` : `${endpoints.origin}/api/edge/jobs`;
      const fetches: Promise<unknown>[] = [
        fetchPhoneOffCatchupDigest().catch(() => null),
        edgeRelayAwareFetch(jobsUrl, { headers: edgeAuthHeaders() })
          .then(async (resp) => {
            if (!resp?.ok) return;
            const data = await resp.json().catch(() => ({}));
            if (Array.isArray(data?.jobs)) appState.tasksServerJobs = data.jobs;
          })
          .catch(() => null),
      ];
      if (appState.edgeWorkspaceUnlocked) {
        fetches.push(
          edgeRelayAwareFetch(endpoints.outboxUrl, { headers: edgeAuthHeaders() })
            .then(async (resp) => {
              if (!resp?.ok) return;
              const data = await resp.json().catch(() => ({}));
              appState.edgeOutboxItems = Array.isArray(data?.items)
                ? data.items
                : Array.isArray(data?.outbox)
                  ? data.outbox
                  : [];
            })
            .catch(() => null),
          edgeRelayAwareFetch(endpoints.followupsUrl, { headers: edgeAuthHeaders() })
            .then(async (resp) => {
              if (!resp?.ok) return;
              const data = await resp.json().catch(() => ({}));
              appState.edgeFollowups = Array.isArray(data?.items)
                ? data.items
                : Array.isArray(data?.followups)
                  ? data.followups
                  : [];
            })
            .catch(() => null)
        );
      }
      await Promise.all(fetches);
    } catch (err) {
      console.warn("[tasks] refreshTasksData warning:", err);
    }
  }
  renderTasksView();
  void getTutorThreadsState;
}

if (typeof window !== "undefined" && !(window as unknown as { __aikbQueueSyncBound?: boolean }).__aikbQueueSyncBound) {
  (window as unknown as { __aikbQueueSyncBound?: boolean }).__aikbQueueSyncBound = true;
  window.addEventListener("ai-kb-cloud-catchup", (evt: Event) => {
    const customEvt = evt as CustomEvent<{ digest?: CloudCatchupDigest | null }>;
    renderCloudContinuityCard(customEvt?.detail?.digest ?? getCachedCloudDigest());
  });
  window.addEventListener("ai-kb-proactive-queue-updated", (evt: Event) => {
    const customEvt = evt as CustomEvent<{ type?: string }>;
    const kind = String(customEvt?.detail?.type || "");
    if (appState.edgeWorkspaceUnlocked) {
      if (kind === "outbox_updated") {
        void refreshTasksOutbox();
      } else if (kind === "followup_updated") {
        void refreshTasksFollowups();
      }
    }
    reconcileAndPruneProactiveQueues();
    if (appState.activeMode === "home") renderHomePriorityDeck();
  });
}

