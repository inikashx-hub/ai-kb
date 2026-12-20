import {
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
import { getPackFunctionScope } from "../../lib/coding-session-core.mjs";
import { computeDeckStats, escapeHtml } from "../../lib/studio-core.mjs";
import {
  HARD_BLOCK_CATEGORIES,
  getPackStandingRulePresets,
  normalizeStandingRule,
  normalizeStandingRuleAuditLog,
  summarizeStandingRulesMetrics,
} from "../../lib/standing-rules-core.mjs";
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
} from "../../lib/proactivity-core.mjs";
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

const STANDING_RULES_KEY = "ai_kb_standing_rules_v1";
const STANDING_AUDIT_KEY = "ai_kb_standing_rules_audit_v1";
const PROACTIVE_CAL_KEY = "ai_kb_proactive_calibration_v1";
const PROACTIVE_INTENTIONS_KEY = "ai_kb_prospective_intentions_v1";
const PROACTIVE_AUDIT_KEY = "ai_kb_proactive_audit_v1";
const TOPIC_PRACTICED_KEY = "ai_kb_topic_practiced_v1";

export const tutorRoutineRunsCache = new Map<string, any[]>();
let telemetrySyncTimer: any = null;
let boundaryCheckTimer: any = null;
const autoPrunedQueueIds = new Set<string>();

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
      tutorRoutineRunsCache.set(clean, runs);
      return runs;
    }
  } catch {}
  return [];
}

export function loadLocalStandingRules(): any[] {
  try {
    const raw = JSON.parse(safeGet(STANDING_RULES_KEY, "[]"));
    return (Array.isArray(raw) ? raw : []).map((r: any) => normalizeStandingRule(r)).filter(Boolean);
  } catch {
    return [];
  }
}

export function saveLocalStandingRules(rules: any[]): any[] {
  const clean = (Array.isArray(rules) ? rules : []).map((r: any) => normalizeStandingRule(r)).filter(Boolean);
  safeSet(STANDING_RULES_KEY, JSON.stringify(clean));
  return clean;
}

export function loadLocalStandingRuleAudit(): any[] {
  try {
    return normalizeStandingRuleAuditLog(JSON.parse(safeGet(STANDING_AUDIT_KEY, "[]")));
  } catch {
    return [];
  }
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
  } catch {
    return [];
  }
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
  } catch {}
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
  } catch {}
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
  } catch {}
}

export async function refreshIngestStatus(): Promise<void> {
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
      const meta = domEl("tasksIngestSummaryMeta");
      if (meta) {
        meta.textContent = `Sources: ${appState.edgeIngestState.webhookSources.length} · Events: ${appState.edgeIngestState.recentEvents.length}`;
      }
    }
  } catch {}
}

export async function refreshKnowledgeGraphState(_opts: { quiet?: boolean } = {}): Promise<void> {
  try {
    const endpoints = getUnifiedEdgeEndpoints();
    const resp = await edgeRelayAwareFetch(endpoints.knowledgeGraphUrl, { headers: edgeAuthHeaders() });
    if (resp.ok) {
      const data = await resp.json().catch(() => ({}));
      const meta = domEl("tasksKgSummaryMeta");
      if (meta) {
        const entities = Array.isArray(data?.entities) ? data.entities.length : 0;
        const relations = Array.isArray(data?.edges) ? data.edges.length : 0;
        const episodes = Array.isArray(data?.episodes) ? data.episodes.length : 0;
        meta.textContent = `Entities: ${entities} · Relations: ${relations} · Episodes: ${episodes}`;
      }
    }
  } catch {}
}

export function renderProactivePolicySection(): void {
  const cal = loadLocalProactiveCalibration();
  const intentions = loadLocalProspectiveIntentions();
  const audits = loadLocalProactiveAudit();
  const sumEl = domEl("tasksProactiveSummaryMeta");
  const listEl = domEl("tasksProactiveIntentionsList");
  const auditEl = domEl("tasksProactiveAuditList");
  if (sumEl) {
    sumEl.textContent = `Posture: ${cal.posture || "balanced"} · Trust: ${Math.round((cal.trustScore ?? 0.78) * 100)}% · Accepted: ${cal.acceptedCount || 0} · Dismissed: ${cal.dismissedCount || 0} · Intentions: ${intentions.length}`;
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
    } catch {}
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
  if (mTaint) mTaint.textContent = String(metrics.taintedSuspendedCount || 0);
  if (mLocked) mLocked.textContent = String(lockedCount);

  if (presetsEl) {
    const presets = getPackStandingRulePresets(getActiveDomainPack());
    presetsEl.innerHTML = presets
      .map((p: any) => `<button type="button" class="batch-btn" data-standing-preset="${escapeHtml(p.id)}">+ ${escapeHtml(p.label)}</button>`)
      .join("");
  }

  if (listEl) {
    listEl.innerHTML = rules.length
      ? rules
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
      : `<div class="card"><div class="meta">No standing auto-approval rules active. Tools with side effects ask for approval.</div></div>`;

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
    } catch {}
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
      autoPrunedQueueIds.add(nudKey);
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
      autoPrunedQueueIds.add(dedupKey);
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
      autoPrunedQueueIds.add(dedupKey);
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
    } catch {}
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
    } catch {}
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
  } catch {
    return {};
  }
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
  } catch {
    return 0;
  }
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
  } catch {}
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
      el.innerHTML = "";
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

  if (domEl("tasksCountApproval")) domEl("tasksCountApproval").textContent = String(pending.length);
  if (domEl("tasksCountRunning")) domEl("tasksCountRunning").textContent = String(runningIds.size);
  if (domEl("tasksCountScheduled")) domEl("tasksCountScheduled").textContent = String(reminders.length + (appState.edgeRoutines?.length || 0));
  if (domEl("tasksCountCompleted")) domEl("tasksCountCompleted").textContent = String(jobs.filter((j: any) => j.status === "completed").length + outbox.length);

  const appList = domEl("tasksApprovalList");
  if (appList) {
    appList.innerHTML = pending.length
      ? pending.map((th: any) => buildCompactApprovalFeedCardHtml(th, th.pendingApproval || th.clarification?.pendingToolAction || null)).join("")
      : `<div class="card"><div class="meta">No pending approvals.</div></div>`;
    bindFeedApprovalList(appList);
  }

  const obCount = domEl("tasksOutboxCountLabel");
  const obList = domEl("tasksOutboxList");
  if (obCount) obCount.textContent = `(${outbox.length})`;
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

  const canQueryRemoteJobs =
    !appState.edgeAuthState?.checked ||
    Boolean(appState.edgeWorkspaceUnlocked) ||
    Boolean(appState.edgeAuthState?.needsBootstrap);
  if (canQueryRemoteJobs) {
    try {
      const endpoints = getUnifiedEdgeEndpoints();
      const jobsUrl = endpoints.isLocalExpress ? `${endpoints.origin}/api/project/jobs` : `${endpoints.origin}/api/edge/jobs`;
      const fetches: Promise<any>[] = [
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
    } catch {}
  }
  renderTasksView();
  void getTutorThreadsState;
}

if (typeof window !== "undefined" && !(window as any).__aikbQueueSyncBound) {
  (window as any).__aikbQueueSyncBound = true;
  window.addEventListener("ai-kb-proactive-queue-updated", (evt: any) => {
    const kind = String(evt?.detail?.type || "");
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

