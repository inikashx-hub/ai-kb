import {
  DEFAULT_PROJECT_INST,
  DATA,
  PROJECT_ARTIFACT_STATES_KEY,
  PROJECT_CUSTOM_NOTES_KEY,
  PROJECT_EDGE_RELAY_KEY,
  PROJECT_INST_KEY,
  PROJECT_MEMORY_ENTRIES_KEY,
  PROJECT_MEMORY_KEY,
  PROJECT_PINS_KEY,
  PROJECT_ROLE_ROUTING_KEY,
  PROJECT_STUDY_CHAT_ARCHIVE_KEY,
  PROJECT_THREADS_KEY,
  PROJECT_ARTIFACTS_KEY,
  appState,
  getActiveDomainPack,
  safeDel,
  safeGet,
  safeSet,
  todayIso,
} from "../core/state.js";
import { domEl, resolveSiteUrl, setBannerNotice } from "../core/helpers.js";
import { escapeHtml } from "../../research/studio/studio-core.js";
import {
  buildRoleFallbackModels,
  buildSeedArtifacts,
  ensureCoordinatorThread,
  ensureThreadSchema,
  filterPersistableThreads,
  getActiveThreadNodes,
  getThreadHashropeStats,
  normalizeArtifactType,
  normalizeCustomLibraryNote,
  normalizeEdgeRelayUrl,
  normalizeMemoryEntries,
  normalizeRoleRouting,
  resolveEdgeApiEndpoints,
  resolveRoleExecutionRoute,
  validateEdgeRelayTargetUrl,
} from "../../research/studio/project-core.js";
import { summarizeVaultSlotStatuses } from "../../research/workspace/workspace-vault.js";
import { formatBytesCompact, formatHash61Hex } from "../../research/data/hashrope.js";
import { logSwallowed } from '../core/error-log.js';

const PROJECT_ACTIVE_THREAD_KEY = "ai_kb_project_active_thread_v1";

export function loadEdgeRelayUrl(): string {
  return normalizeEdgeRelayUrl(safeGet(PROJECT_EDGE_RELAY_KEY, ""));
}

export function saveEdgeRelayUrl(rawUrl: string): { ok: boolean; url: string; error?: string } {
  const trimmed = String(rawUrl || "").trim();
  if (!trimmed) {
    safeDel(PROJECT_EDGE_RELAY_KEY);
    return { ok: true, url: "" };
  }
  const check = validateEdgeRelayTargetUrl(trimmed);
  if (!check.ok) {
    return { ok: false, url: "", error: check.error || "Invalid Cloudflare Worker URL." };
  }
  const clean = normalizeEdgeRelayUrl(check.url || trimmed);
  safeSet(PROJECT_EDGE_RELAY_KEY, clean);
  return { ok: true, url: clean };
}

export function getEdgeEndpoints(baseOverride = ""): any {
  const locOrigin = typeof window !== "undefined" ? window.location.origin : "http://localhost:3000";
  const candidate = String(baseOverride || loadEdgeRelayUrl() || "").trim();
  if (!candidate) return null;
  return resolveEdgeApiEndpoints(candidate, locOrigin);
}

export function getUnifiedEdgeEndpoints(baseOverride = ""): any {
  const locOrigin = typeof window !== "undefined" ? window.location.origin : "http://localhost:3000";
  const explicit = normalizeEdgeRelayUrl(baseOverride || loadEdgeRelayUrl());
  const baseEndpoints = resolveEdgeApiEndpoints(explicit || locOrigin, locOrigin);
  const origin = baseEndpoints?.origin || locOrigin;
  const wsOrigin = baseEndpoints?.wsOrigin || origin.replace(/^http/i, "ws");
  const isLocalExpress = Boolean(!explicit || origin === locOrigin);

  const authBase = isLocalExpress ? `${origin}/api/edge` : `${origin}/api/edge`;
  const apiRoot = isLocalExpress ? `${origin}/api` : `${origin}/api/edge`;

  return {
    ...(baseEndpoints || {}),
    origin,
    wsOrigin,
    apiBase: explicit && origin !== locOrigin ? origin : "",
    isLocalExpress,
    autoDetected: Boolean(baseEndpoints?.autoDetected && !explicit),
    stateUrl: `${authBase}/state`,
    syncUrl: `${authBase}/sync`,
    wsTicketUrl: `${authBase}/ws-ticket`,
    wsUrl: (ticket?: string, clientId = "") => {
      if (!ticket) return `${wsOrigin}/ws`;
      const qs = new URLSearchParams({ ticket: String(ticket) });
      if (clientId) qs.set("clientId", String(clientId));
      return isLocalExpress ? `${wsOrigin}/ws?${qs.toString()}` : `${wsOrigin}/api/edge/ws?${qs.toString()}`;
    },
    authStatusUrl: `${authBase}/auth/status`,
    authBootstrapUrl: `${authBase}/auth/bootstrap`,
    passkeyBootOptsUrl: `${authBase}/auth/passkey/bootstrap-options`,
    passkeyBootVerifyUrl: `${authBase}/auth/passkey/bootstrap-verify`,
    authPasscodeUrl: `${authBase}/auth/passcode`,
    authLoginUrl: `${authBase}/auth/login`,
    authLogoutUrl: `${authBase}/auth/logout`,
    passkeysUrl: `${authBase}/auth/passkeys`,
    passkeyRegOptsUrl: `${authBase}/auth/passkey/register-options`,
    passkeyRegVerifyUrl: `${authBase}/auth/passkey/register-verify`,
    passkeyLoginOptsUrl: `${authBase}/auth/passkey/login-options`,
    passkeyLoginVerifyUrl: `${authBase}/auth/passkey/login-verify`,
    passkeyDeleteUrl: (id: string) => `${authBase}/auth/passkeys/${encodeURIComponent(String(id || ""))}`,
    pushVapidUrl: `${authBase}/push/vapid-public-key`,
    pushSubscribeUrl: `${authBase}/push/subscribe`,
    pushUnsubscribeUrl: `${authBase}/push/unsubscribe`,
    pushTestUrl: `${authBase}/push/test`,
    vaultNotesUrl: `${authBase}/vault/notes`,
    vaultTracksUrl: `${authBase}/vault/tracks`,
    vaultSnapshotUrl: `${authBase}/vault/snapshot`,
    routinesUrl: `${authBase}/routines`,
    routineItemUrl: (id: string) => `${authBase}/routines/${encodeURIComponent(String(id || ""))}`,
    routineRunUrl: (id: string) => `${authBase}/routines/${encodeURIComponent(String(id || ""))}/run`,
    routineRunsUrl: (id: string) => `${authBase}/routines/${encodeURIComponent(String(id || ""))}/runs`,
    routineWebhookSecretUrl: (id: string) => `${authBase}/routines/${encodeURIComponent(String(id || ""))}/webhook-secret`,
    routineWebhookRotateUrl: (id: string) => `${authBase}/routines/${encodeURIComponent(String(id || ""))}/webhook-secret/rotate`,
    webhookUrl: (id: string) => `${authBase}/webhooks/${encodeURIComponent(String(id || ""))}`,
    sharesUrl: `${authBase}/shares`,
    shareDeleteUrl: (token: string) => `${authBase}/shares/${encodeURIComponent(String(token || ""))}`,
    outboxUrl: `${authBase}/outbox`,
    outboxItemUrl: (id: string) => `${authBase}/outbox/${encodeURIComponent(String(id || ""))}`,
    followupsUrl: `${authBase}/followups`,
    followupItemUrl: (id: string) => `${authBase}/followups/${encodeURIComponent(String(id || ""))}`,
    nodeStatusUrl: `${origin}/api/node/status`,
    nodePairUrl: `${origin}/api/node/pair`,
    nodeRenewUrl: `${origin}/api/node/renew-lease`,
    nodeRevokeUrl: `${origin}/api/node/revoke`,
    nodeValidateUrl: `${origin}/api/node/validate-command`,
    domainPacksUrl: isLocalExpress ? `${origin}/api/domain-packs` : `${authBase}/domain-packs`,
    domainPackActiveUrl: isLocalExpress ? `${origin}/api/domain-packs/active` : `${authBase}/domain-packs/active`,
    domainPackItemUrl: (id: string) =>
      `${isLocalExpress ? `${origin}/api/domain-packs` : `${authBase}/domain-packs`}/${encodeURIComponent(String(id || ""))}`,
    domainPackImportUrl: isLocalExpress ? `${origin}/api/domain-packs/import` : `${authBase}/domain-packs/import`,
    browserTakeoverUrl: (sub = "") => {
      const clean = String(sub || "").replace(/^\/+/, "");
      return `${apiRoot}/browser/takeover${clean ? `/${clean}` : ""}`;
    },
    jobResumeUrl: (jobId: string) =>
      isLocalExpress
        ? `${origin}/api/project/jobs/${encodeURIComponent(String(jobId || ""))}/resume`
        : `${authBase}/jobs/${encodeURIComponent(String(jobId || ""))}/resume`,
    jobResolveToolUrl: (jobId: string) =>
      isLocalExpress
        ? `${origin}/api/project/jobs/${encodeURIComponent(String(jobId || ""))}/resolve-tool`
        : `${authBase}/jobs/${encodeURIComponent(String(jobId || ""))}/resolve-tool`,
    chatResumeToolUrl: `${origin}/api/project/chat/resume-tool`,
    approvalsChallengeUrl: `${authBase}/approvals/challenge`,
    credApprovalChallengeUrl: `${authBase}/credentials/approval-challenge`,
    standingRulesUrl: `${authBase}/standing-rules`,
    standingRuleItemUrl: (id: string) => `${authBase}/standing-rules/${encodeURIComponent(String(id || ""))}`,
    standingRulesEvaluateUrl: `${authBase}/standing-rules/evaluate`,
    proactiveUrl: `${authBase}/proactive`,
    ingestStatusUrl: `${authBase}/ingest/status`,
    knowledgeGraphUrl: `${authBase}/knowledge-graph`,
    sleepComputeUrl: isLocalExpress ? `${origin}/api/project/sleep-compute` : `${authBase}/sleep-compute`,
    sleepComputeRunUrl: isLocalExpress ? `${origin}/api/project/sleep-compute/run` : `${authBase}/sleep-compute/run`,
  };
}

export function resolveBackgroundJobEndpointBase(baseOverride = ""): string {
  const override = normalizeEdgeRelayUrl(baseOverride || "");
  if (override) return override;
  const relay = loadEdgeRelayUrl();
  if (relay) return relay;
  return typeof window !== "undefined" ? window.location.origin : "";
}

export function resolveWorkspaceApiUrl(subPath = ""): string {
  const clean = String(subPath || "").replace(/^\/+/, "");
  const endpoints = getUnifiedEdgeEndpoints();
  if (endpoints && !endpoints.isLocalExpress && endpoints.origin) {
    return `${endpoints.origin}/api/edge/workspace/${clean.replace(/^sandbox-/, "")}`;
  }
  const normalized = clean.startsWith("sandbox-")
    ? `/api/sandbox/${clean.slice("sandbox-".length)}`
    : clean.startsWith("coding")
      ? `/api/${clean}`
      : `/api/sandbox/${clean}`;
  return resolveSiteUrl(normalized.replace(/^\/+/, ""));
}

export function edgeAuthHeaders(baseHeaders: Record<string, string> = {}): Record<string, string> {
  const out: Record<string, string> = { ...(baseHeaders || {}) };
  const token = String(appState.edgeWorkspaceToken || "").trim();
  if (token) {
    out.Authorization = `Bearer ${token}`;
  }
  const activePackId = String(appState.activeDomainPackId || "").trim();
  if (activePackId && !out["X-Domain-Pack-Id"]) {
    out["X-Domain-Pack-Id"] = activePackId;
  }
  return out;
}

export function edgeWorkspaceHeaders(baseHeaders: Record<string, string> = {}): Record<string, string> {
  const out = edgeAuthHeaders(baseHeaders);
  const pack = getActiveDomainPack();
  if (pack?.id) out["X-Domain-Pack-Id"] = pack.id;
  if (appState.activeWorkspaceId) out["X-Workspace-Id"] = String(appState.activeWorkspaceId);
  try {
    const rawWs = appState.workspaceTokensMap || {};
    if (rawWs && typeof rawWs === "object" && Object.keys(rawWs).length > 0) {
      out["X-Google-Workspace-Tokens"] = JSON.stringify(rawWs);
    }
  } catch (_err) { logSwallowed('tutor-storage:L209', _err); }
  return out;
}

export async function edgeRelayAwareFetch(urlOrPath: string, init: RequestInit = {}): Promise<Response> {
  const raw = String(urlOrPath || "").trim();
  const locOrigin = typeof window !== "undefined" ? window.location.origin : "http://localhost:3000";
  let isCrossOrigin = false;
  try {
    const parsed = new URL(raw, locOrigin);
    isCrossOrigin = parsed.origin !== locOrigin && /^https?:/i.test(raw);
  } catch (_err) { logSwallowed('tutor-storage:L220', _err); }
  const mergedHeaders = isCrossOrigin
    ? { ...((init.headers as Record<string, string>) || {}) }
    : {
        ...edgeAuthHeaders(),
        ...((init.headers as Record<string, string>) || {}),
      };

  if (isCrossOrigin) {
    const method = String(init.method || "GET").toUpperCase();
    return fetch(resolveSiteUrl("api/edge-relay"), {
      method: "POST",
      credentials: "same-origin",
      headers: edgeAuthHeaders({ "Content-Type": "application/json" }),
      body: JSON.stringify({
        url: raw,
        method,
        headers: mergedHeaders,
        body: init.body || null,
      }),
      signal: init.signal,
    });
  }

  return fetch(raw, {
    credentials: "same-origin",
    ...init,
    headers: mergedHeaders,
  });
}

export function setEdgeAuthNotice(notice: string, tone = "info"): void {
  setBannerNotice("tutorEdgeAuthNotice", notice, tone);
}

export function updateTopbarAuthBadge(): void {
  const btn = domEl("topbarAuthBtn");
  const wsStatusEl = domEl("tutorEdgeWsStatus");
  const syncBtn = domEl("tutorEdgeSyncNowBtn");
  const snapBtn = domEl("tutorEdgeVaultSnapBtn");
  const lockBtn = domEl("tutorEdgeLockBtn");
  const unlocked = Boolean(appState.edgeWorkspaceUnlocked);

  if (btn) {
    btn.textContent = unlocked ? `Cloud Sync (${appState.edgeRevision || 0})` : "Sign In";
    btn.classList.toggle("good-btn", unlocked);
  }
  if (syncBtn) syncBtn.classList.toggle("hidden", !unlocked);
  if (snapBtn) snapBtn.classList.toggle("hidden", !unlocked);
  if (lockBtn) lockBtn.classList.toggle("hidden", !unlocked);
  if (wsStatusEl) {
    wsStatusEl.textContent = unlocked
      ? `Cloud sync active (${appState.edgeWsStatus || "connected"}) · Rev ${appState.edgeRevision || 0}`
      : "Cloud sync locked · Local workspace active";
  }
}

export function applyWorkspaceVaultStatuses(slots: any[] = [], opts: { packId?: string } = {}): void {
  const map: Record<string, any> = {};
  for (const s of Array.isArray(slots) ? slots : []) {
    if (s?.slot) map[String(s.slot)] = s;
  }
  const packId = opts.packId || appState.activeDomainPackId || getActiveDomainPack()?.id || "sbi-po-2027";
  if (!appState.workspaceVaultStatusByPack) appState.workspaceVaultStatusByPack = {};
  appState.workspaceVaultStatusByPack[packId] = map;
  appState.workspaceVaultSlots = Array.isArray(slots) ? slots : [];
}

export async function refreshWorkspaceVaultStatuses(
  opts: { quiet?: boolean; packId?: string } = {}
): Promise<any[]> {
  try {
    const endpoints = getUnifiedEdgeEndpoints();
    const packId = opts.packId || appState.activeDomainPackId || getActiveDomainPack()?.id || "";
    const url = `${endpoints.origin}/api/edge/workspace/tokens/status?packId=${encodeURIComponent(packId)}`;
    const resp = await edgeRelayAwareFetch(url, { headers: edgeAuthHeaders() });
    if (!resp.ok) return [];
    const data = await resp.json().catch(() => ({}));
    const list = Array.isArray(data?.slots) ? data.slots : [];
    applyWorkspaceVaultStatuses(list, { packId });
    return list;
  } catch (err: any) {
    if (!opts.quiet) setEdgeAuthNotice(err?.message || "Could not refresh Workspace vault status", "err");
    return [];
  }
}

export async function syncWorkspaceTokensToEdgeVault(
  tokensInput?: Record<string, any> | any[],
  opts: { packId?: string; triggerDigestRefresh?: boolean } = {}
): Promise<boolean> {
  try {
    const endpoints = getUnifiedEdgeEndpoints();
    const pack = getActiveDomainPack();
    const packId = opts.packId || pack?.id || "sbi-po-2027";
    let entries: any[] = [];
    if (Array.isArray(tokensInput)) {
      entries = tokensInput.filter((e: any) => Boolean(e && e.slot));
    } else {
      const tokens = tokensInput || appState.workspaceTokensMap || {};
      entries = Object.entries(tokens)
        .filter(([, val]) => Boolean(val))
        .map(([slot, val]) => (typeof val === "string" ? { slot, accessToken: val } : { slot, ...(val as any) }));
    }
    if (!entries.length) return false;
    const resp = await edgeRelayAwareFetch(`${endpoints.origin}/api/edge/workspace/tokens`, {
      method: "POST",
      headers: edgeAuthHeaders({ "Content-Type": "application/json" }),
      body: JSON.stringify({
        packId,
        entries,
        triggerDigestRefresh: opts.triggerDigestRefresh !== false,
      }),
    });
    if (resp.ok) {
      const data = await resp.json().catch(() => ({}));
      if (Array.isArray(data?.slots)) applyWorkspaceVaultStatuses(data.slots, { packId });
      else void summarizeVaultSlotStatuses;
      return true;
    }
  } catch (_err) { logSwallowed('tutor-storage:L340', _err); }
  return false;
}

export function getRunningThreadIdSet(threads?: any[]): Set<string> {
  const running = new Set<string>();
  const list = Array.isArray(threads) ? threads : loadProjectThreads();
  for (const th of list) {
    if (!th?.id) continue;
    const activeNodes = getActiveThreadNodes(th);
    if (
      th.isStreaming ||
      (th.bgJobId && (th.bgJobStatus === "running" || th.bgJobStatus === "queued")) ||
      activeNodes.some((n: any) => n?.isStreaming || n?.pendingJobId || n?.bgJobId)
    ) {
      running.add(String(th.id));
    }
  }
  if (appState.runningThreadIds instanceof Set) {
    for (const id of appState.runningThreadIds) running.add(String(id));
  }
  return running;
}

export function loadProjectThreads(): any[] {
  if (Array.isArray(appState.tutorThreadsCache) && appState.tutorThreadsCache.length) {
    return appState.tutorThreadsCache;
  }
  try {
    const raw = JSON.parse(safeGet(PROJECT_THREADS_KEY, "[]"));
    const pack = getActiveDomainPack();
    const normalized = ensureCoordinatorThread(
      (Array.isArray(raw) ? raw : []).map((t: any) => ensureThreadSchema(t)),
      todayIso(),
      { coordinatorTitle: pack?.persona?.coordinatorRoleLabel || "Project Coordinator" }
    );
    appState.tutorThreadsCache = normalized;
    if (!appState.activeThreadId) {
      const savedActive = safeGet(PROJECT_ACTIVE_THREAD_KEY, "");
      appState.activeThreadId = normalized.some((t: any) => t.id === savedActive)
        ? savedActive
        : normalized[0]?.id || "thread-coordinator";
    }
    return normalized;
  } catch {
    const fallback = ensureCoordinatorThread([], todayIso());
    appState.tutorThreadsCache = fallback;
    appState.activeThreadId = fallback[0]?.id || "thread-coordinator";
    return fallback;
  }
}

export function saveProjectThreads(threads: any[], activeId?: string): void {
  const pack = getActiveDomainPack();
  const clean = ensureCoordinatorThread(
    (Array.isArray(threads) ? threads : []).map((t: any) => ensureThreadSchema(t)),
    todayIso(),
    { coordinatorTitle: pack?.persona?.coordinatorRoleLabel || "Project Coordinator" }
  ).slice(0, 24);
  appState.tutorThreadsCache = clean;
  if (typeof activeId === "string" && activeId) {
    appState.activeThreadId = clean.some((t: any) => t.id === activeId) ? activeId : clean[0]?.id || "";
  } else if (!clean.some((t: any) => t.id === appState.activeThreadId)) {
    appState.activeThreadId = clean[0]?.id || "";
  }
  const activeObj = clean.find((t: any) => t.id === appState.activeThreadId);
  if (activeObj && !activeObj.temporary) {
    appState.tutorLastSavedThreadId = activeObj.id;
    safeSet(PROJECT_ACTIVE_THREAD_KEY, activeObj.id);
  }
  const persistable = filterPersistableThreads(clean);
  safeSet(PROJECT_THREADS_KEY, JSON.stringify(persistable));
  renderTutorHashropeMeta();
}

export function replaceThreadInCache(thread: any): void {
  if (!thread?.id) return;
  const list = [...loadProjectThreads()];
  const clean = ensureThreadSchema(thread);
  const idx = list.findIndex((t: any) => t.id === clean.id);
  if (idx >= 0) list[idx] = clean;
  else list.push(clean);
  saveProjectThreads(list, appState.activeThreadId || clean.id);
}

export function loadProjectMemory(): string {
  return String(safeGet(PROJECT_MEMORY_KEY, "") || "");
}

export function saveProjectMemory(mem: string): void {
  safeSet(PROJECT_MEMORY_KEY, String(mem || "").slice(0, 8000));
}

export function loadProjectMemoryEntries(): any[] {
  try {
    const raw = JSON.parse(safeGet(PROJECT_MEMORY_ENTRIES_KEY, "[]"));
    return normalizeMemoryEntries(Array.isArray(raw) ? raw : []);
  } catch (_err) { logSwallowed('tutor-storage:L437', _err); return []; }
}

export function saveProjectMemoryEntries(entries: any[]): any[] {
  const clean = normalizeMemoryEntries(entries);
  safeSet(PROJECT_MEMORY_ENTRIES_KEY, JSON.stringify(clean));
  return clean;
}

export function loadProjectInstructions(): string {
  const saved = safeGet(PROJECT_INST_KEY, "");
  return saved ? String(saved) : DEFAULT_PROJECT_INST;
}

export function saveProjectInstructions(text: string): void {
  const clean = String(text || "").trim();
  if (!clean) safeDel(PROJECT_INST_KEY);
  else safeSet(PROJECT_INST_KEY, clean.slice(0, 8000));
}

export function loadPinnedSourceIds(): Set<string> {
  try {
    const raw = JSON.parse(safeGet(PROJECT_PINS_KEY, "[]"));
    return new Set<string>(Array.isArray(raw) ? raw.map((x: any) => String(x || "")).filter(Boolean) : []);
  } catch {
    return new Set<string>();
  }
}

export function savePinnedSourceIds(ids: Set<string> | string[]): void {
  const arr = Array.from(ids instanceof Set ? ids : new Set(Array.isArray(ids) ? ids : []));
  safeSet(PROJECT_PINS_KEY, JSON.stringify(arr.slice(0, 80)));
}

export function loadCustomLibraryNotes(): any[] {
  try {
    const raw = JSON.parse(safeGet(PROJECT_CUSTOM_NOTES_KEY, "[]"));
    return (Array.isArray(raw) ? raw : []).map((n: any) => normalizeCustomLibraryNote(n)).filter(Boolean);
  } catch (_err) { logSwallowed('tutor-storage:L477', _err); return []; }
}

export function saveCustomLibraryNotes(notes: any[]): any[] {
  const clean = (Array.isArray(notes) ? notes : []).map((n: any) => normalizeCustomLibraryNote(n)).filter(Boolean).slice(0, 60);
  safeSet(PROJECT_CUSTOM_NOTES_KEY, JSON.stringify(clean));
  return clean;
}

export function loadCustomArtifacts(): any[] {
  try {
    const raw = JSON.parse(safeGet(PROJECT_ARTIFACTS_KEY, "[]"));
    if (!Array.isArray(raw)) return [];
    return raw
      .filter((a: any) => a && a.id)
      .map((a: any) => ({
        ...a,
        type: normalizeArtifactType(a.type, a.content || ""),
        isCustom: a.isCustom !== false,
      }));
  } catch (_err) { logSwallowed('tutor-storage:L499', _err); return []; }
}

export function saveCustomArtifacts(artifacts: any[]): void {
  const clean = (Array.isArray(artifacts) ? artifacts : []).filter((a: any) => a && a.id).slice(0, 80);
  safeSet(PROJECT_ARTIFACTS_KEY, JSON.stringify(clean));
}

export function refreshSeedArtifactsFromData(): any[] {
  appState.SEED_ARTIFACTS = buildSeedArtifacts({
    masteryDocs: DATA.mastery_docs || [],
    dailyBriefMd: appState.dailyBriefOverrideMd || DATA.daily_brief_md || "",
  });
  return appState.SEED_ARTIFACTS;
}

export function loadArtifactStates(): Record<string, any> {
  try {
    const raw = JSON.parse(safeGet(PROJECT_ARTIFACT_STATES_KEY, "{}"));
    return raw && typeof raw === "object" && !Array.isArray(raw) ? raw : {};
  } catch (_err) { logSwallowed('tutor-storage:L521', _err); return {}; }
}

export function getArtifactState(id: string): any {
  if (!id) return null;
  const states = loadArtifactStates();
  return states[id] || null;
}

export function setArtifactState(id: string, updates: any): void {
  if (!id) return;
  const states = loadArtifactStates();
  states[id] = { ...(states[id] || {}), ...(updates || {}), updatedAt: new Date().toISOString() };
  safeSet(PROJECT_ARTIFACT_STATES_KEY, JSON.stringify(states));
}

export function getAllWorkspaceArtifacts(): any[] {
  const seeds = Array.isArray(appState.SEED_ARTIFACTS) ? appState.SEED_ARTIFACTS : [];
  const custom = loadCustomArtifacts();
  const byId = new Map<string, any>();
  for (const a of [...seeds, ...custom]) {
    if (a?.id) byId.set(String(a.id), a);
  }
  return Array.from(byId.values());
}

export function loadRoleRouting(): any {
  try {
    const raw = JSON.parse(safeGet(PROJECT_ROLE_ROUTING_KEY, "{}"));
    return normalizeRoleRouting(raw);
  } catch {
    return normalizeRoleRouting({});
  }
}

export function saveRoleRouting(nextRouting: any): any {
  const clean = normalizeRoleRouting(nextRouting);
  safeSet(PROJECT_ROLE_ROUTING_KEY, JSON.stringify(clean));
  return clean;
}

export function renderTutorHashropeMeta(): void {
  const metaBtn = domEl("tutorHashropeMetaBtn");
  const grid = domEl("tutorHashropeGrid");
  const sub = domEl("tutorHashropePopoverSub");
  const threads = loadProjectThreads();
  const activeId = appState.activeThreadId || threads[0]?.id || "";
  const active = threads.find((t: any) => t.id === activeId) || threads[0];
  if (!active) return;
  const stats = getThreadHashropeStats(active, threads);
  const activeNodes = getActiveThreadNodes(active);
  const rawHash = stats?.subtreeHash || stats?.prefixHash || "";
  const hashLabel = rawHash && rawHash !== "0000000000000000" && rawHash !== "00000000" ? formatHash61Hex(rawHash).slice(0, 10) : "new";
  const byteLen = Number(stats?.byteLength ?? 0);
  const dedupSaved = Number(stats?.dedupedBytes ?? 0);
  const sharedPrefix = Number(stats?.sharedPrefixTurns ?? stats?.sharedNodes ?? 0);
  if (metaBtn) {
    const fullLabel = `${hashLabel} · ${activeNodes.length} turns · ${formatBytesCompact(byteLen)}`;
    const shortLabel = `${activeNodes.length} ${activeNodes.length === 1 ? "turn" : "turns"}`;
    const fullSpan = document.createElement("span");
    fullSpan.className = "tutor-meta-full";
    fullSpan.textContent = fullLabel;
    const shortSpan = document.createElement("span");
    shortSpan.className = "tutor-meta-short";
    shortSpan.textContent = shortLabel;
    metaBtn.replaceChildren(fullSpan, shortSpan);
  }
  if (sub) {
    sub.textContent = `61-bit Mersenne Hashrope · ${stats?.uniqueNodes || 0} rope nodes · Deduped ${formatBytesCompact(dedupSaved)}`;
  }
  if (grid) {
    grid.innerHTML = `
      <div class="stat-card"><div class="stat-label">Subtree Hash</div><div class="stat-num tabular" style="font-size:0.95rem;">${escapeHtml(hashLabel)}</div></div>
      <div class="stat-card"><div class="stat-label">Rope Nodes</div><div class="stat-num tabular">${stats?.uniqueNodes || 0}</div></div>
      <div class="stat-card"><div class="stat-label">Dedup Saved</div><div class="stat-num tabular">${escapeHtml(formatBytesCompact(dedupSaved))}</div></div>
      <div class="stat-card"><div class="stat-label">Shared Prefix</div><div class="stat-num tabular">${sharedPrefix} turns</div></div>
    `;
  }
}

export function renderTutorRoutingPopover(): void {
  const routing = loadRoleRouting();
  const roles = ["coordinator", "worker", "side", "filter", "quant", "reasoning", "english", "synthesizer", "critic", "coder"];
  for (const role of roles) {
    const resolved = resolveRoleExecutionRoute(routing, role);
    const modelSel = domEl(`tutorRouteModel_${role}`) as HTMLSelectElement | null;
    const depthSel = domEl(`tutorRouteDepth_${role}`) as HTMLSelectElement | null;
    const modelValue = role === "filter" ? (!resolved.enabled ? "off" : resolved.primaryModel) : "gemini-helium";
    if (modelSel && modelValue) {
      modelSel.value = modelValue;
      if (role !== "filter") {
        modelSel.disabled = true;
        modelSel.title = "Locked to Gemini Helium across API keys without fallback";
      }
    }
    if (depthSel && resolved.thinkingLevel) depthSel.value = resolved.thinkingLevel;
  }
  const relayInput = domEl("tutorEdgeRelayInput") as HTMLInputElement | null;
  const relayStatus = domEl("tutorEdgeRelayStatus");
  const relayUrl = loadEdgeRelayUrl();
  if (relayInput && document.activeElement !== relayInput) {
    relayInput.value = relayUrl;
  }
  if (relayStatus) {
    relayStatus.textContent = relayUrl
      ? `Relaying to Cloudflare Edge: ${relayUrl}`
      : "Using local Express /api/project/jobs when server AI is active";
  }
  void buildRoleFallbackModels;
  updateTopbarAuthBadge();
}

export function loadStudyChatArchiveMap(): Record<string, any> {
  try {
    const raw = JSON.parse(safeGet(PROJECT_STUDY_CHAT_ARCHIVE_KEY, "{}"));
    return raw && typeof raw === "object" && !Array.isArray(raw) ? raw : {};
  } catch (_err) { logSwallowed('tutor-storage:L625', _err); return {}; }
}

export function saveStudyChatArchiveMap(map: Record<string, any>): void {
  safeSet(PROJECT_STUDY_CHAT_ARCHIVE_KEY, JSON.stringify(map || {}));
}

export function getArchivedStudyChatsForSync(limit = 40): any[] {
  const map = loadStudyChatArchiveMap();
  return Object.values(map)
    .sort((a: any, b: any) => String(b?.updatedAt || "").localeCompare(String(a?.updatedAt || "")))
    .slice(0, Math.max(1, limit));
}
