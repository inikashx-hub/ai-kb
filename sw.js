const CACHE_VERSION = "ai-kb-duet-v19";
const PRECACHE_URLS = [
  "/",
  "/manifest.webmanifest",
  "/web/styles.css",
  "/web/styles/01-base-and-studio.css",
  "/web/styles/02-projects-workspace.css",
  "/web/styles/03-artifacts-and-library.css",
  "/web/styles/04-tasks-auth-and-connectors.css",
  "/web/styles/05-security-deploy-and-vault.css",
  "/web/styles/06-make-studio-and-decks.css",
  "/web/styles/07-tenancy-and-mcp.css",
  "/web/app.js",
  "/web/lib/duet-core.mjs",
  "/web/lib/studio-core.mjs",
  "/web/lib/project-core.mjs",
  "/web/lib/search-core.mjs",
  "/web/lib/calc-core.mjs",
  "/web/lib/kb-tools-core.mjs",
  "/web/lib/mcp-core.mjs",
  "/web/lib/mcp-directory-core.mjs",
  "/web/lib/deploy-core.mjs",
  "/web/lib/standing-rules-core.mjs",
  "/web/lib/workspace-core.mjs",
  "/web/lib/workspace-vault-core.mjs",
  "/web/lib/web-runner-core.mjs",
  "/web/lib/sandbox-core.mjs",
  "/web/lib/sandbox-client.mjs",
  "/web/lib/sandbox-worker.mjs",
  "/web/lib/run-state-core.mjs",
  "/web/lib/agent-loop-core.mjs",
  "/web/lib/edge-storage-core.mjs",
  "/web/lib/agent-runtime-core.mjs",
  "/web/lib/security-core.mjs",
  "/web/lib/rac-lineage-core.mjs",
  "/web/lib/structural-policy-core.mjs",
  "/web/lib/phone-off-cloud-core.mjs",
  "/web/lib/firebase-workspace-auth.mjs",
  "/web/icons/icon-192.png",
  "/web/icons/icon-512.png",
];

self.addEventListener("install", event => {
  event.waitUntil(
    caches.open(CACHE_VERSION).then(cache =>
      Promise.allSettled(PRECACHE_URLS.map(url => cache.add(url)))
    )
  );
  self.skipWaiting();
});

self.addEventListener("activate", event => {
  event.waitUntil(
    caches.keys().then(keys =>
      Promise.all(
        keys
          .filter(k => k.startsWith("ai-kb-duet-") && k !== CACHE_VERSION)
          .map(k => caches.delete(k))
      )
    ).then(() => self.clients.claim())
  );
});

self.addEventListener("fetch", event => {
  const req = event.request;
  if (req.method !== "GET") return;
  const url = new URL(req.url);
  if (url.origin !== self.location.origin) return;

  // Never cache dynamic API, OAuth callback, healthz, auth, SSE, WebSocket, or push endpoints
  if (url.pathname.startsWith("/api/") || url.pathname.startsWith("/auth/") || url.pathname === "/healthz" || url.pathname === "/sw.js") {
    return;
  }

  // Network-first for HTML navigations and app JS/CSS modules so fresh updates arrive immediately
  const isAppShellAsset =
    req.mode === "navigate" ||
    url.pathname === "/" ||
    url.pathname.endsWith(".html") ||
    url.pathname === "/manifest.webmanifest" ||
    (url.pathname.startsWith("/web/") && !url.pathname.startsWith("/web/icons/")) ||
    url.pathname.startsWith("/code/");
  if (isAppShellAsset) {
    event.respondWith(
      fetch(req)
        .then(res => {
          if (res && res.ok) {
            const copy = res.clone();
            caches.open(CACHE_VERSION).then(c => c.put(req, copy)).catch(() => {});
          }
          return res;
        })
        .catch(() => caches.match(req).then(m => m || (req.mode === "navigate" ? caches.match("/") : undefined)))
    );
    return;
  }

  // Stale-while-revalidate for static icons & bundled KB shards
  event.respondWith(
    caches.match(req).then(cached => {
      const fetchPromise = fetch(req)
        .then(res => {
          if (res && res.ok) {
            const copy = res.clone();
            caches.open(CACHE_VERSION).then(c => c.put(req, copy)).catch(() => {});
          }
          return res;
        })
        .catch(() => cached);
      return cached || fetchPromise;
    })
  );
});

async function focusOrOpenWindowClient(targetUrl, navPayload = {}) {
  const clientList = await self.clients.matchAll({ type: "window", includeUncontrolled: true });
  for (const client of clientList) {
    if (client.url.startsWith(self.location.origin) && "focus" in client) {
      await client.focus();
      client.postMessage({
        type: "duet_navigate",
        url: targetUrl,
        ...navPayload,
      });
      return client;
    }
  }
  if (self.clients.openWindow) {
    return self.clients.openWindow(targetUrl);
  }
  return null;
}

self.addEventListener("push", event => {
  let payload = {
    title: "AI KB — SBI PO 2027",
    body: "A background study update is ready.",
    url: "/?mode=home",
    threadId: "",
    sessionId: "",
    runId: "",
    jobId: "",
    approvalId: "",
    toolName: "",
    requiresInput: false,
    resolveUrl: "",
    actionToken: "",
    actions: [],
    kind: "routine",
  };
  if (event.data) {
    try {
      const parsed = event.data.json();
      if (parsed && typeof parsed === "object") {
        payload = { ...payload, ...parsed };
      }
    } catch {
      try {
        const text = event.data.text();
        if (text) payload.body = text;
      } catch {}
    }
  }
  const maxPushActions = Math.min(4, Math.max(2, Number(self.Notification?.maxActions || 2)));
  const cleanActions = Array.isArray(payload.actions)
    ? payload.actions
        .filter(a => a && typeof a === "object" && a.action && a.title)
        .slice(0, maxPushActions)
        .map(a => ({ action: String(a.action), title: String(a.title) }))
    : [];
  const mustRequireInput = Boolean(
    payload.requiresInput ||
    payload.hardBlocked ||
    payload.tainted ||
    payload.requiresPasskey ||
    payload.dlpWarning
  );
  const notifOptions = {
    body: payload.previewDiffSummary || payload.body || "Open workspace to review.",
    icon: "/web/icons/icon-192.png",
    badge: "/web/icons/icon-192.png",
    requireInteraction:
      mustRequireInput || payload.kind === "worker_waiting" || payload.kind === "preference_choice" || payload.kind === "browser_takeover",
    tag: payload.sessionId
      ? `aikb-takeover-${payload.sessionId}`
      : payload.approvalId
        ? `aikb-approval-${payload.approvalId}`
        : payload.threadId
          ? `aikb-${payload.threadId}`
          : `aikb-${payload.kind || "alert"}`,
    data: {
      url: payload.url || "/?mode=home",
      threadId: payload.threadId || "",
      sessionId: payload.sessionId || "",
      runId: payload.runId || "",
      jobId: payload.jobId || "",
      approvalId: payload.approvalId || "",
      toolName: payload.toolName || "",
      requiresInput: mustRequireInput,
      hardBlocked: Boolean(payload.hardBlocked),
      tainted: Boolean(payload.tainted),
      requiresPasskey: Boolean(payload.requiresPasskey),
      dlpWarning: String(payload.dlpWarning || ""),
      argDigestSha256: String(payload.argDigestSha256 || ""),
      commitDigestSha256: String(payload.commitDigestSha256 || ""),
      previewDiffSummary: String(payload.previewDiffSummary || ""),
      choiceOptions: Array.isArray(payload.choiceOptions) ? payload.choiceOptions : [],
      resolveUrl: payload.resolveUrl || "",
      actionToken: payload.actionToken || "",
      kind: payload.kind || "info",
    },
  };
  if (cleanActions.length > 0) {
    notifOptions.actions = cleanActions;
  }
  event.waitUntil(
    self.registration.showNotification(payload.title || "AI KB — SBI PO 2027", notifOptions)
  );
});

self.addEventListener("notificationclick", event => {
  event.notification.close();
  const data = event.notification.data || {};
  const focusKey = data.approvalId || data.jobId || "";
  const defaultPath = data.url || (focusKey ? `/?mode=home&focusApproval=${encodeURIComponent(focusKey)}` : "/?mode=home");
  const targetUrl = new URL(defaultPath, self.location.origin).toString();
  const rawAction = String(event.action || "");
  const action = rawAction.toLowerCase();
  const isChoiceAction = action.startsWith("choice:");
  const selectedChoiceId = isChoiceAction ? rawAction.slice(7) : "";

  if (action === "approve" || action === "deny" || isChoiceAction) {
    const approved = action === "approve" || isChoiceAction;
    const blockOneTap = Boolean(
      data.requiresInput ||
      data.hardBlocked ||
      data.tainted ||
      data.requiresPasskey ||
      data.dlpWarning
    );
    if ((approved && blockOneTap) || (!data.jobId && !data.resolveUrl)) {
      event.waitUntil(
        focusOrOpenWindowClient(targetUrl, {
          mode: "home",
          threadId: data.threadId || "",
          sessionId: data.sessionId || "",
          runId: data.runId || "",
          jobId: data.jobId || "",
          approvalId: data.approvalId || "",
          focusApproval: focusKey,
          selectedChoiceId,
          kind: data.kind || "",
        })
      );
      return;
    }

    const resolveEndpoint = new URL(
      data.resolveUrl || `/api/project/jobs/${encodeURIComponent(data.jobId)}/resolve-tool`,
      self.location.origin
    ).toString();

    event.waitUntil(
      (async () => {
        try {
          const headers = { "Content-Type": "application/json" };
          if (data.actionToken) {
            headers["X-Push-Action-Token"] = data.actionToken;
          }
          const resp = await fetch(resolveEndpoint, {
            method: "POST",
            credentials: "include",
            headers,
            body: JSON.stringify({
              approvalId: data.approvalId || "",
              approved,
              ...(isChoiceAction ? { pushAction: rawAction, selectedChoiceId } : {}),
              ...(data.argDigestSha256 ? { argDigestSha256: data.argDigestSha256 } : {}),
              ...(data.commitDigestSha256 ? { commitDigestSha256: data.commitDigestSha256 } : {}),
              ...(data.actionToken ? { actionToken: data.actionToken } : {}),
            }),
          });
          if (resp.ok) {
            const clientList = await self.clients.matchAll({ type: "window", includeUncontrolled: true });
            for (const client of clientList) {
              if (client.url.startsWith(self.location.origin)) {
                client.postMessage({
                  type: "approval_resolved",
                  jobId: data.jobId || "",
                  approvalId: data.approvalId || "",
                  threadId: data.threadId || "",
                  approved,
                  ...(selectedChoiceId ? { selectedChoiceId } : {}),
                });
              }
            }
            const toolLabel = data.toolName ? ` (${data.toolName})` : "";
            const chosenOpt = isChoiceAction && Array.isArray(data.choiceOptions)
              ? data.choiceOptions.find(o => String(o?.id || "") === selectedChoiceId)
              : null;
            const choiceTitle = chosenOpt?.label || selectedChoiceId;
            await self.registration.showNotification(
              isChoiceAction
                ? "Choice Confirmed · Worker Resuming"
                : approved
                  ? "Approved · Worker Resuming"
                  : "Action Denied · Worker Notified",
              {
                body: isChoiceAction
                  ? `Selected "${choiceTitle}"${toolLabel}.`
                  : approved
                    ? `Confirmed background tool execution${toolLabel}.`
                    : `Denied background tool execution${toolLabel}.`,
                icon: "/web/icons/icon-192.png",
                badge: "/web/icons/icon-192.png",
                tag: data.threadId ? `aikb-${data.threadId}` : "aikb-approval-resolved",
                data: {
                  url: "/?mode=home",
                  mode: "home",
                  threadId: data.threadId || "",
                  kind: "info",
                },
              }
            );
            return;
          }
        } catch {}

        await focusOrOpenWindowClient(targetUrl, {
          mode: "home",
          threadId: data.threadId || "",
          sessionId: data.sessionId || "",
          runId: data.runId || "",
          jobId: data.jobId || "",
          approvalId: data.approvalId || "",
          focusApproval: focusKey,
          selectedChoiceId,
          kind: data.kind || "",
        });
      })()
    );
    return;
  }

  event.waitUntil(
    focusOrOpenWindowClient(targetUrl, {
      mode: "home",
      threadId: data.threadId || "",
      sessionId: data.sessionId || "",
      runId: data.runId || "",
      jobId: data.jobId || "",
      approvalId: data.approvalId || "",
      focusApproval: focusKey,
      kind: data.kind || "",
    })
  );
});

