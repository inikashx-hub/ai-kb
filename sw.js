const CACHE_VERSION = "ai-kb-duet-v9";
const PRECACHE_URLS = [
  "/",
  "/manifest.webmanifest",
  "/web/styles.css",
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
  "/web/lib/security-core.mjs",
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
    (url.pathname.startsWith("/web/") && !url.pathname.startsWith("/web/icons/"));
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

self.addEventListener("push", event => {
  let payload = {
    title: "AI KB — SBI PO 2027",
    body: "A background study update is ready.",
    url: "/?mode=tasks",
    threadId: "",
    sessionId: "",
    runId: "",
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
  event.waitUntil(
    self.registration.showNotification(payload.title || "AI KB — SBI PO 2027", {
      body: payload.body || "Open workspace to review.",
      icon: "/web/icons/icon-192.png",
      badge: "/web/icons/icon-192.png",
      tag: payload.sessionId
        ? `aikb-takeover-${payload.sessionId}`
        : payload.threadId
          ? `aikb-${payload.threadId}`
          : `aikb-${payload.kind || "alert"}`,
      data: {
        url: payload.url || "/?mode=tasks",
        threadId: payload.threadId || "",
        sessionId: payload.sessionId || "",
        runId: payload.runId || "",
        kind: payload.kind || "info",
      },
    })
  );
});

self.addEventListener("notificationclick", event => {
  event.notification.close();
  const data = event.notification.data || {};
  const targetUrl = new URL(data.url || "/?mode=tasks", self.location.origin).toString();
  event.waitUntil(
    self.clients.matchAll({ type: "window", includeUncontrolled: true }).then(clientList => {
      for (const client of clientList) {
        if (client.url.startsWith(self.location.origin) && "focus" in client) {
          client.focus();
          client.postMessage({
            type: "duet_navigate",
            url: targetUrl,
            threadId: data.threadId || "",
            sessionId: data.sessionId || "",
            runId: data.runId || "",
            kind: data.kind || "",
          });
          return;
        }
      }
      if (self.clients.openWindow) {
        return self.clients.openWindow(targetUrl);
      }
    })
  );
});
