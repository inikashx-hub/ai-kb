import { appState, edgeClientId, memStore, safeDel, safeGet, safeSet } from "../core/state.js";
import { domEl } from "../core/helpers.js";
import { filterPersistableThreads, mergeCloudAndLocalWorkspaceState } from "../../lib/project-core.mjs";
import {
  computeReconnectBackoffMs,
  shouldTriggerWakeCatchup,
} from "../../lib/phone-off-cloud-core.mjs";
import {
  edgeAuthHeaders,
  edgeRelayAwareFetch,
  getUnifiedEdgeEndpoints,
  loadProjectInstructions,
  loadProjectMemory,
  loadProjectThreads,
  replaceThreadInCache,
  saveProjectInstructions,
  saveProjectMemory,
  saveProjectThreads,
  setEdgeAuthNotice,
  updateTopbarAuthBadge,
  refreshWorkspaceVaultStatuses,
} from "./tutor-storage.js";
import { getFeatureHooks } from "../core/feature-hooks.js";
import { handleApprovalResolvedEvent } from "./navigation.js";
import { refreshWorkspaceOauthStatus } from "./google-workspace.js";

const WORKSPACE_TOKEN_CACHE_KEY = "ai_kb_edge_workspace_token_v1";
const LAST_PHONE_ACTIVE_KEY = "ai_kb_last_phone_active_ms_v1";
const LAST_CLOUD_DIGEST_KEY = "ai_kb_last_cloud_digest_v1";

export interface CloudCatchupDigest {
  ok: boolean;
  checkedAt?: string;
  checkedAtMs?: number;
  sinceMs?: number;
  offlineDurationMs?: number;
  offlineDurationLabel?: string;
  needsAttention?: boolean;
  cloud?: {
    runtime?: string;
    alwaysOn?: boolean;
    schedulerActive?: boolean;
    checkpointing?: boolean;
    uptimeSec?: number;
    retentionDays?: number;
    maxJobs?: number;
    nextWakeAtMs?: number;
    nextWakeLabel?: string;
    pushSubscriptionCount?: number;
    pushReady?: boolean;
    fallbackKeyCount?: number;
    quotaCascadeReady?: boolean;
    noWeeklyFreeze?: boolean;
  };
  reaper?: {
    reapedCount?: number;
    resumableCount?: number;
    launchedCount?: number;
    checkedAt?: string;
  } | null;
  recovery?: {
    reapedCount?: number;
    resumableCount?: number;
    launchedCount?: number;
    checkedAt?: string;
  } | null;
  counts?: {
    running?: number;
    queued?: number;
    pausedResumable?: number;
    waitingApproval?: number;
    completedSince?: number;
    failedSince?: number;
    totalCompleted?: number;
    totalFailed?: number;
  };
  recentHighlights?: Array<{
    id?: string;
    kind?: string;
    status?: string;
    threadId?: string;
    modelUsed?: string;
    updatedAt?: string;
    updatedAtMs?: number;
    error?: string;
    badge?: string;
    summary?: string;
    actionLabel?: string;
    url?: string;
    priority?: number;
  }>;
}

let edgeWsReconnectTimer: number | null = null;
let edgeWsReconnectAttempt = 0;
let edgeWsIntentionalClose = false;
let wakeLifecycleBound = false;
let lastWakeCatchupAtMs = 0;

function clearScheduledReconnect(): void {
  if (edgeWsReconnectTimer !== null) {
    window.clearTimeout(edgeWsReconnectTimer);
    edgeWsReconnectTimer = null;
  }
}

function scheduleEdgeWsReconnect(): void {
  if (typeof window === "undefined" || edgeWsIntentionalClose || !appState.edgeWorkspaceUnlocked) return;
  if (typeof navigator !== "undefined" && navigator.onLine === false) return;
  clearScheduledReconnect();
  const delayMs = computeReconnectBackoffMs(edgeWsReconnectAttempt);
  edgeWsReconnectAttempt = Math.min(12, edgeWsReconnectAttempt + 1);
  appState.edgeWsReconnectDelay = delayMs;
  edgeWsReconnectTimer = window.setTimeout(() => {
    edgeWsReconnectTimer = null;
    if (!edgeWsIntentionalClose && appState.edgeWorkspaceUnlocked) {
      connectEdgeWs();
    }
  }, delayMs);
}

function recordPhoneActiveTimestamp(tsMs = Date.now()): void {
  safeSet(LAST_PHONE_ACTIVE_KEY, String(Math.trunc(tsMs)));
}

export function getLastPhoneActiveTimestampMs(): number {
  const raw = Number(safeGet(LAST_PHONE_ACTIVE_KEY, "0"));
  return Number.isFinite(raw) && raw > 0 ? raw : 0;
}

export function getCachedCloudDigest(): CloudCatchupDigest | null {
  try {
    const raw = safeGet(LAST_CLOUD_DIGEST_KEY, "");
    if (!raw) return null;
    const parsed = JSON.parse(raw) as CloudCatchupDigest;
    return parsed && typeof parsed === "object" && parsed.ok ? parsed : null;
  } catch (err) {
    console.warn("[cloud-continuity] failed to parse cached digest:", err);
    return null;
  }
}

function emitCloudCatchupEvent(digest: CloudCatchupDigest | null, reason = "wake"): void {
  if (typeof window === "undefined") return;
  window.dispatchEvent(
    new CustomEvent("ai-kb-cloud-catchup", {
      detail: { reason, digest },
    })
  );
}

export function canAccessCloudRuns(): boolean {
  return Boolean(
    appState.edgeWorkspaceUnlocked ||
    appState.edgeAuthState?.needsBootstrap ||
    !appState.edgeAuthState?.checked
  );
}

function getCloudRunsApiBase(): string {
  const endpoints = getUnifiedEdgeEndpoints();
  return endpoints.isLocalExpress
    ? `${endpoints.origin}/api/runs`
    : `${endpoints.origin}/api/edge/runs`;
}

function urlBase64ToUint8Array(base64Url: string): Uint8Array {
  const clean = String(base64Url || "").trim();
  const padding = "=".repeat((4 - (clean.length % 4)) % 4);
  const b64 = (clean + padding).replace(/-/g, "+").replace(/_/g, "/");
  const raw = window.atob(b64);
  const out = new Uint8Array(raw.length);
  for (let i = 0; i < raw.length; i += 1) {
    out[i] = raw.charCodeAt(i);
  }
  return out;
}

export async function enablePhonePushAlerts(): Promise<{ ok: boolean; message: string }> {
  if (typeof window === "undefined" || !("Notification" in window) || !("serviceWorker" in navigator)) {
    return { ok: false, message: "Push alerts require installing this app in a supported mobile browser." };
  }
  if (!canAccessCloudRuns()) {
    return { ok: false, message: "Unlock workspace first to enable push alerts." };
  }
  try {
    const permission = Notification.permission === "granted"
      ? "granted"
      : await Notification.requestPermission();
    if (permission !== "granted") {
      return { ok: false, message: "Notification permission was not granted." };
    }
    const endpoints = getUnifiedEdgeEndpoints();
    const vapidResp = await edgeRelayAwareFetch(endpoints.pushVapidUrl, {
      headers: edgeAuthHeaders(),
    });
    if (!vapidResp.ok) {
      return { ok: false, message: "Could not fetch cloud push key." };
    }
    const vapidData = (await vapidResp.json().catch(() => ({}))) as { publicKey?: string };
    const publicKey = String(vapidData?.publicKey || "").trim();
    if (!publicKey) {
      return { ok: false, message: "Cloud push key is unavailable." };
    }
    const reg = await navigator.serviceWorker.ready;
    if (!reg.pushManager) {
      return { ok: false, message: "Add this app to your Home Screen to enable push alerts." };
    }
    const existing = await reg.pushManager.getSubscription();
    const sub = existing || await reg.pushManager.subscribe({
      userVisibleOnly: true,
      applicationServerKey: urlBase64ToUint8Array(publicKey) as BufferSource,
    });
    const saveResp = await edgeRelayAwareFetch(endpoints.pushSubscribeUrl, {
      method: "POST",
      headers: edgeAuthHeaders({ "Content-Type": "application/json" }),
      body: JSON.stringify({
        subscription: sub.toJSON(),
        label: /mobile|android|iphone|ipad/i.test(navigator.userAgent) ? "Mobile Phone" : "Browser Device",
      }),
    });
    if (!saveResp.ok) {
      return { ok: false, message: "Could not register push subscription with cloud." };
    }
    void fetchPhoneOffCatchupDigest();
    return { ok: true, message: "Locked-screen push alerts enabled on this device." };
  } catch (err) {
    console.warn("[cloud-continuity] push subscribe error:", err);
    return { ok: false, message: "Could not enable push alerts on this browser." };
  }
}

export async function fetchPhoneOffCatchupDigest(opts: { sinceMs?: number } = {}): Promise<CloudCatchupDigest | null> {
  if (!canAccessCloudRuns()) return null;
  const sinceMs = typeof opts.sinceMs === "number" && opts.sinceMs > 0
    ? opts.sinceMs
    : getLastPhoneActiveTimestampMs();
  const qs = sinceMs > 0 ? `?since=${encodeURIComponent(String(Math.trunc(sinceMs)))}` : "";
  try {
    const resp = await edgeRelayAwareFetch(`${getCloudRunsApiBase()}/phone-off-digest${qs}`, {
      headers: edgeAuthHeaders(),
    });
    if (!resp.ok) return null;
    const data = (await resp.json()) as CloudCatchupDigest;
    if (data && data.ok) {
      safeSet(LAST_CLOUD_DIGEST_KEY, JSON.stringify(data));
      recordPhoneActiveTimestamp(Date.now());
      emitCloudCatchupEvent(data, "digest");
      return data;
    }
    return null;
  } catch (err) {
    console.warn("[cloud-continuity] catch-up digest fetch failed:", err);
    return null;
  }
}

export async function triggerCloudWakeRecovery(): Promise<CloudCatchupDigest | null> {
  if (!canAccessCloudRuns()) return null;
  const sinceMs = getLastPhoneActiveTimestampMs();
  try {
    const resp = await edgeRelayAwareFetch(`${getCloudRunsApiBase()}/wake-recovery`, {
      method: "POST",
      headers: edgeAuthHeaders({ "Content-Type": "application/json" }),
      body: JSON.stringify({ since: sinceMs > 0 ? sinceMs : undefined }),
    });
    if (!resp.ok) return null;
    const data = (await resp.json()) as CloudCatchupDigest;
    if (data && data.ok) {
      safeSet(LAST_CLOUD_DIGEST_KEY, JSON.stringify(data));
      recordPhoneActiveTimestamp(Date.now());
      emitCloudCatchupEvent(data, "recovery");
      void getFeatureHooks().refreshTasksData();
      return data;
    }
    return null;
  } catch (err) {
    console.warn("[cloud-continuity] wake recovery request failed:", err);
    return null;
  }
}

export async function runPhoneWakeCatchup(reason = "wake", force = false): Promise<CloudCatchupDigest | null> {
  if (typeof window === "undefined" || !canAccessCloudRuns()) return null;
  const nowMs = Date.now();
  if (!force && !shouldTriggerWakeCatchup({ lastCatchupAtMs: lastWakeCatchupAtMs, nowMs })) {
    return getCachedCloudDigest();
  }
  lastWakeCatchupAtMs = nowMs;
  if (appState.edgeWorkspaceUnlocked && (!appState.edgeWs || appState.edgeWs.readyState !== WebSocket.OPEN)) {
    connectEdgeWs();
  }
  const digest = await fetchPhoneOffCatchupDigest();
  if (appState.edgeWorkspaceUnlocked) {
    void syncEdgeWorkspaceState({ pullOnly: true, quiet: true });
  }
  void getFeatureHooks().refreshTasksData();
  if (!digest) {
    emitCloudCatchupEvent(getCachedCloudDigest(), reason);
  }
  return digest;
}

export function initPhoneWakeLifecycleListeners(): void {
  if (typeof window === "undefined" || wakeLifecycleBound) return;
  wakeLifecycleBound = true;
  if (!getLastPhoneActiveTimestampMs()) {
    recordPhoneActiveTimestamp(Date.now());
  }
  document.addEventListener("visibilitychange", () => {
    if (document.visibilityState === "hidden") {
      recordPhoneActiveTimestamp(Date.now());
    } else if (document.visibilityState === "visible") {
      void runPhoneWakeCatchup("visibility");
    }
  });
  window.addEventListener("online", () => {
    edgeWsReconnectAttempt = 0;
    void runPhoneWakeCatchup("online", true);
  });
  window.addEventListener("pagehide", () => {
    recordPhoneActiveTimestamp(Date.now());
  });
  window.addEventListener("pageshow", (evt: PageTransitionEvent) => {
    if (evt.persisted) {
      void runPhoneWakeCatchup("pageshow", true);
    }
  });
}

export function connectEdgeWs(): void {
  if (typeof window === "undefined" || !appState.edgeWorkspaceUnlocked) return;
  edgeWsIntentionalClose = false;
  clearScheduledReconnect();
  try {
    if (appState.edgeWs) {
      appState.edgeWs.close();
      appState.edgeWs = null;
    }
  } catch (err) {
    console.warn("[edge-ws] previous close warning:", err);
  }

  const endpoints = getUnifiedEdgeEndpoints();
  void (async () => {
    try {
      const resp = await edgeRelayAwareFetch(endpoints.wsTicketUrl, {
        method: "POST",
        headers: edgeAuthHeaders(),
      });
      if (!resp.ok) {
        scheduleEdgeWsReconnect();
        return;
      }
      const data = await resp.json().catch(() => ({}));
      const ticket = data?.ticket;
      if (!ticket) {
        scheduleEdgeWsReconnect();
        return;
      }
      const ws = new WebSocket(endpoints.wsUrl(ticket, edgeClientId));
      appState.edgeWs = ws;
      appState.edgeWsStatus = "connecting";
      updateTopbarAuthBadge();

      ws.addEventListener("open", () => {
        appState.edgeWsStatus = "connected";
        edgeWsReconnectAttempt = 0;
        appState.edgeWsReconnectDelay = 1500;
        updateTopbarAuthBadge();
        emitCloudCatchupEvent(getCachedCloudDigest(), "ws_open");
      });
      ws.addEventListener("close", () => {
        appState.edgeWsStatus = "disconnected";
        updateTopbarAuthBadge();
        scheduleEdgeWsReconnect();
      });
      ws.addEventListener("error", () => {
        appState.edgeWsStatus = "disconnected";
        updateTopbarAuthBadge();
      });
      ws.addEventListener("message", (evt: MessageEvent) => {
        try {
          const msg = JSON.parse(String(evt.data || "{}"));
          if (msg?.revision && Number(msg.revision) > Number(appState.edgeRevision || 0)) {
            appState.edgeRevision = Number(msg.revision);
            updateTopbarAuthBadge();
          }
          if (msg?.type === "job_waiting_approval") {
            const threads = loadProjectThreads();
            const target = threads.find(
              (t: any) =>
                (msg.threadId && t.id === msg.threadId) ||
                (msg.jobId && t.bgJobId === msg.jobId)
            );
            const pending = msg.pendingApproval || msg.pendingToolAction || null;
            if (target && pending) {
              const isCheckpoint = pending.kind === "mcp_reverse_checkpoint" || msg.clarification?.kind === "mcp_reverse_checkpoint";
              const isPref = !isCheckpoint && (pending.kind === "preference_choice" || (pending.choiceOptions?.length >= 2));
              target.pendingApproval = pending;
              target.clarification = msg.clarification || {
                kind: isCheckpoint ? "mcp_reverse_checkpoint" : isPref ? "preference_choice" : "mcp_write_approval",
                ...(pending.checkpointKind ? { checkpointKind: pending.checkpointKind } : {}),
                ...(pending.requestedSchema ? { requestedSchema: pending.requestedSchema } : {}),
                ...(Array.isArray(pending.requestedFields) ? { requestedFields: pending.requestedFields } : {}),
                question: pending.question || `Approve action "${pending.toolName || "tool"}"?`,
                detail: pending.detail || pending.summary || "",
                ...(Array.isArray(pending.choiceOptions) ? { choiceOptions: pending.choiceOptions } : {}),
                pendingToolAction: pending,
              };
              target.status = "waiting";
              if (msg.jobId) target.bgJobId = String(msg.jobId);
              replaceThreadInCache(target);
              window.renderAllModes?.();
            }
          } else if (msg?.type === "approval_resolved") {
            const threads = loadProjectThreads();
            const target = threads.find(
              (t: any) =>
                (msg.threadId && t.id === msg.threadId) ||
                (msg.jobId && t.bgJobId === msg.jobId) ||
                (msg.approvalId && t.pendingApproval?.approvalId === msg.approvalId)
            );
            if (target) {
              target.pendingApproval = null;
              target.clarification = null;
              target.status = msg.status === "running" ? "running" : "idle";
              replaceThreadInCache(target);
            }
            handleApprovalResolvedEvent(msg);
            window.renderAllModes?.();
          } else if (msg?.type === "job_completed" || msg?.type === "job_failed" || msg?.type === "job_error" || msg?.type === "job_cancelled") {
            const threads = loadProjectThreads();
            const target = threads.find(
              (t: Record<string, unknown>) =>
                (Boolean(msg.threadId) && t.id === msg.threadId) ||
                (Boolean(msg.jobId) && t.bgJobId === msg.jobId)
            );
            if (target) {
              const isErr = msg.type === "job_failed" || msg.type === "job_error";
              target.status = isErr ? "error" : "idle";
              if (msg.type !== "job_cancelled") {
                target.bgJobId = "";
              }
              replaceThreadInCache(target);
            }
            void fetchPhoneOffCatchupDigest();
            void getFeatureHooks().refreshTasksData();
            window.renderAllModes?.();
          } else if (msg?.type === "bg_task_auto_wake" || msg?.type === "run_recovered") {
            void fetchPhoneOffCatchupDigest();
            void getFeatureHooks().refreshTasksData();
          } else if (msg?.type === "sleep_compute_updated") {
            window.dispatchEvent(new CustomEvent("ai-kb-sleep-compute-updated", { detail: msg }));
          } else if (msg?.type === "outbox_updated" || msg?.type === "followup_updated" || msg?.type === "proactive_updated") {
            window.dispatchEvent(new CustomEvent("ai-kb-proactive-queue-updated", { detail: msg }));
          }
        } catch (err) {
          console.warn("[edge-ws] message parse warning:", err);
        }
      });
    } catch (err) {
      console.warn("[edge-ws] connect error:", err);
      scheduleEdgeWsReconnect();
    }
  })();
}

export async function syncEdgeWorkspaceState(opts: { pullOnly?: boolean; quiet?: boolean } = {}): Promise<boolean> {
  if (!appState.edgeWorkspaceUnlocked) return false;
  if (appState.edgeSyncInFlight) {
    appState.edgeSyncPending = true;
    return false;
  }
  appState.edgeSyncInFlight = true;
  try {
    const endpoints = getUnifiedEdgeEndpoints();
    if (opts.pullOnly) {
      const resp = await edgeRelayAwareFetch(endpoints.stateUrl, { headers: edgeAuthHeaders() });
      if (resp.ok) {
        const remote = await resp.json().catch(() => ({}));
        const allLocal = loadProjectThreads();
        const inMemTemps = allLocal.filter((t: any) => Boolean(t?.temporary));
        const merged = mergeCloudAndLocalWorkspaceState(
          {
            instructions: loadProjectInstructions(),
            memory: loadProjectMemory(),
            threads: filterPersistableThreads(allLocal),
          },
          remote
        );
        if (merged?.instructions) saveProjectInstructions(merged.instructions);
        if (merged?.memory) saveProjectMemory(merged.memory);
        if (Array.isArray(merged?.threads) && merged.threads.length) {
          saveProjectThreads([...merged.threads, ...inMemTemps], appState.activeThreadId);
        }
        if (remote?.revision !== undefined) appState.edgeRevision = Number(remote.revision);
        updateTopbarAuthBadge();
        window.renderAllModes?.();
        return true;
      }
      return false;
    }

    const payload = {
      instructions: loadProjectInstructions(),
      memory: loadProjectMemory(),
      threads: filterPersistableThreads(loadProjectThreads()),
      clientId: edgeClientId,
      baseRevision: appState.edgeRevision || 0,
    };
    const resp = await edgeRelayAwareFetch(endpoints.syncUrl, {
      method: "POST",
      headers: edgeAuthHeaders({ "Content-Type": "application/json" }),
      body: JSON.stringify(payload),
    });
    if (resp.ok) {
      const data = await resp.json().catch(() => ({}));
      if (data?.revision !== undefined) appState.edgeRevision = Number(data.revision);
      updateTopbarAuthBadge();
      if (!opts.quiet) setEdgeAuthNotice("Synced with Cloud Workspace.", "ok");
      return true;
    }
  } catch (err: any) {
    if (!opts.quiet) setEdgeAuthNotice(err?.message || "Sync failed", "err");
  } finally {
    appState.edgeSyncInFlight = false;
    if (appState.edgeSyncPending) {
      appState.edgeSyncPending = false;
      void syncEdgeWorkspaceState({ quiet: true });
    }
  }
  return false;
}

export async function lockEdgeWorkspaceSession(): Promise<void> {
  try {
    const endpoints = getUnifiedEdgeEndpoints();
    await edgeRelayAwareFetch(endpoints.authLogoutUrl, {
      method: "POST",
      headers: edgeAuthHeaders(),
    });
  } catch {}
  edgeWsIntentionalClose = true;
  clearScheduledReconnect();
  try {
    appState.edgeWs?.close();
  } catch (err) {
    console.warn("[edge-ws] lock close warning:", err);
  }
  appState.edgeWs = null;
  appState.edgeWsStatus = "locked";
  appState.edgeWorkspaceToken = "";
  appState.edgeWorkspaceUnlocked = false;
  appState.mcpConnectors = [];
  appState.mcpGatewaySummary = null;
  appState.mcpGatewayDelegationResult = null;
  safeDel(WORKSPACE_TOKEN_CACHE_KEY);
  delete memStore[WORKSPACE_TOKEN_CACHE_KEY];
  updateTopbarAuthBadge();
  await refreshEdgeAuthStatus();
  void getFeatureHooks().loadMcpConnectors({ quiet: true });
}

export async function refreshEdgeAuthStatus(): Promise<any> {
  const endpoints = getUnifiedEdgeEndpoints();
  try {
    const cachedToken = safeGet(WORKSPACE_TOKEN_CACHE_KEY, "");
    if (cachedToken && !appState.edgeWorkspaceToken) {
      appState.edgeWorkspaceToken = cachedToken;
    }
    const resp = await edgeRelayAwareFetch(endpoints.authStatusUrl, { headers: edgeAuthHeaders() });
    if (resp.ok) {
      const data = await resp.json().catch(() => ({}));
      appState.edgeAuthState = {
        ...appState.edgeAuthState,
        ...data,
        checked: true,
        authenticated: Boolean(data?.authenticated),
        needsBootstrap: Boolean(data?.needsBootstrap),
        passkeyCount: Number(data?.passkeyCount || 0),
        runtime: data?.runtime || (endpoints.isLocalExpress ? "express" : "cloudflare"),
      };
      appState.edgeWorkspaceUnlocked = Boolean(data?.authenticated);
      if (appState.edgeWorkspaceUnlocked) {
        appState.mcpLoadError = "";
        initPhoneWakeLifecycleListeners();
        if (!appState.edgeWs) connectEdgeWs();
        void fetchPhoneOffCatchupDigest();
        void refreshWorkspaceVaultStatuses({ quiet: true });
        void refreshWorkspaceOauthStatus();
        void getFeatureHooks().loadMcpConnectors({ quiet: true });
        if (typeof window !== "undefined") {
          window.dispatchEvent(new CustomEvent("ai-kb-sleep-compute-updated", { detail: { type: "auth_unlocked" } }));
        }
      } else if (data?.needsBootstrap) {
        initPhoneWakeLifecycleListeners();
        void fetchPhoneOffCatchupDigest();
      }
      updateTopbarAuthBadge();
      const syncBtn = domEl("tutorEdgeSyncNowBtn");
      const lockBtn = domEl("tutorEdgeLockBtn");
      if (syncBtn && !syncBtn.dataset.bound) {
        syncBtn.dataset.bound = "1";
        syncBtn.addEventListener("click", () => void syncEdgeWorkspaceState());
      }
      if (lockBtn && !lockBtn.dataset.bound) {
        lockBtn.dataset.bound = "1";
        lockBtn.addEventListener("click", () => void lockEdgeWorkspaceSession());
      }
      return appState.edgeAuthState;
    }
  } catch {}
  appState.edgeAuthState = {
    ...appState.edgeAuthState,
    checked: true,
    authenticated: false,
  };
  appState.edgeWorkspaceUnlocked = false;
  updateTopbarAuthBadge();
  return appState.edgeAuthState;
}
