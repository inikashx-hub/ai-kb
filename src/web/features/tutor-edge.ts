import { appState, edgeClientId, memStore, safeDel, safeGet, safeSet } from "../core/state.js";
import { domEl } from "../core/helpers.js";
import { mergeCloudAndLocalWorkspaceState } from "../../lib/project-core.mjs";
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

export function connectEdgeWs(): void {
  if (typeof window === "undefined" || !appState.edgeWorkspaceUnlocked) return;
  try {
    if (appState.edgeWs) {
      appState.edgeWs.close();
      appState.edgeWs = null;
    }
  } catch {}

  const endpoints = getUnifiedEdgeEndpoints();
  void (async () => {
    try {
      const resp = await edgeRelayAwareFetch(endpoints.wsTicketUrl, {
        method: "POST",
        headers: edgeAuthHeaders(),
      });
      if (!resp.ok) return;
      const data = await resp.json().catch(() => ({}));
      const ticket = data?.ticket;
      if (!ticket) return;
      const ws = new WebSocket(endpoints.wsUrl(ticket, edgeClientId));
      appState.edgeWs = ws;
      appState.edgeWsStatus = "connecting";
      updateTopbarAuthBadge();

      ws.addEventListener("open", () => {
        appState.edgeWsStatus = "connected";
        appState.edgeWsReconnectDelay = 1500;
        updateTopbarAuthBadge();
      });
      ws.addEventListener("close", () => {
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
          } else if (msg?.type === "sleep_compute_updated") {
            window.dispatchEvent(new CustomEvent("ai-kb-sleep-compute-updated", { detail: msg }));
          } else if (msg?.type === "outbox_updated" || msg?.type === "followup_updated" || msg?.type === "proactive_updated") {
            window.dispatchEvent(new CustomEvent("ai-kb-proactive-queue-updated", { detail: msg }));
          }
        } catch {}
      });
    } catch {}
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
        const merged = mergeCloudAndLocalWorkspaceState(
          {
            instructions: loadProjectInstructions(),
            memory: loadProjectMemory(),
            threads: loadProjectThreads(),
          },
          remote
        );
        if (merged?.instructions) saveProjectInstructions(merged.instructions);
        if (merged?.memory) saveProjectMemory(merged.memory);
        if (Array.isArray(merged?.threads) && merged.threads.length) {
          saveProjectThreads(merged.threads, appState.activeThreadId);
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
      threads: loadProjectThreads(),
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
  try {
    appState.edgeWs?.close();
  } catch {}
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
        if (!appState.edgeWs) connectEdgeWs();
        void refreshWorkspaceVaultStatuses({ quiet: true });
        void refreshWorkspaceOauthStatus();
        void getFeatureHooks().loadMcpConnectors({ quiet: true });
        if (typeof window !== "undefined") {
          window.dispatchEvent(new CustomEvent("ai-kb-sleep-compute-updated", { detail: { type: "auth_unlocked" } }));
        }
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
