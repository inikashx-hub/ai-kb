// Pure zero-dependency MCP 2026-07-28 Stateless Core & Async Tasks helpers
// Shared identically across Node Express, Cloudflare Worker, browser UI, and tests.

export const MCP_PROTOCOL_LATEST = "2026-07-28";
export const MCP_PROTOCOL_LEGACY = "2025-03-26";
export const MCP_SUPPORTED_PROTOCOL_VERSIONS = Object.freeze([
  MCP_PROTOCOL_LATEST,
  MCP_PROTOCOL_LEGACY,
]);

export const MCP_EXT_ASYNC_TASKS = "io.modelcontextprotocol/tasks";
export const MCP_EXT_UI_APPS = "io.modelcontextprotocol/ui";

export const MCP_TASK_TERMINAL_STATUSES = new Set(["completed", "failed", "cancelled"]);
export const MCP_TASK_ACTIVE_STATUSES = new Set(["working", "input_required"]);

const VALID_TASK_ID_RE = /^[a-zA-Z0-9._:-]{3,96}$/;

export function isValidMcpTaskId(taskId) {
  return VALID_TASK_ID_RE.test(String(taskId || "").trim());
}

export function normalizeMcpProtocolVersion(rawVersion = "", fallback = MCP_PROTOCOL_LEGACY) {
  const clean = String(rawVersion || "").trim();
  if (clean === MCP_PROTOCOL_LATEST) return MCP_PROTOCOL_LATEST;
  if (clean === MCP_PROTOCOL_LEGACY || clean === "2024-11-05" || clean === "2025-06-18" || clean === "2025-11-25") {
    return clean;
  }
  return fallback === MCP_PROTOCOL_LATEST ? MCP_PROTOCOL_LATEST : MCP_PROTOCOL_LEGACY;
}

export function buildMcpInitializeParams({
  clientName = "ai-kb-workspace",
  clientVersion = "1.0.0",
  preferVersion = MCP_PROTOCOL_LATEST,
  includeExtensions = true,
} = {}) {
  const version = normalizeMcpProtocolVersion(preferVersion, MCP_PROTOCOL_LATEST);
  const capabilities = {
    tools: {},
    resources: {},
  };
  if (includeExtensions && version === MCP_PROTOCOL_LATEST) {
    capabilities.extensions = {
      [MCP_EXT_ASYNC_TASKS]: {},
    };
  }
  return {
    protocolVersion: version,
    capabilities,
    clientInfo: {
      name: String(clientName || "ai-kb-workspace").slice(0, 64),
      version: String(clientVersion || "1.0.0").slice(0, 32),
    },
  };
}

export function parseInitializeProtocolProfile(
  initResult = {},
  {
    transport = "streamable_http",
    requestedVersion = MCP_PROTOCOL_LATEST,
    existingOptIn = false,
    attested = false,
    driftDetected = false,
    nowIso = new Date().toISOString(),
  } = {}
) {
  const res = initResult && typeof initResult === "object" ? initResult : {};
  const caps = res.capabilities && typeof res.capabilities === "object" ? res.capabilities : {};
  const exts = caps.extensions && typeof caps.extensions === "object" ? caps.extensions : {};

  const serverVersion = String(res.protocolVersion || "").trim();
  const negotiatedVersion = serverVersion
    ? normalizeMcpProtocolVersion(serverVersion, MCP_PROTOCOL_LEGACY)
    : normalizeMcpProtocolVersion(requestedVersion, MCP_PROTOCOL_LEGACY);

  const is2026 = negotiatedVersion === MCP_PROTOCOL_LATEST;
  const requiresStatefulSession = caps.sessions === true || caps.stateful === true;
  const explicitlyStateless = caps.stateless === true || (is2026 && !requiresStatefulSession);

  const stateless = transport === "builtin"
    ? true
    : transport === "stdio"
      ? false
      : Boolean(is2026 && explicitlyStateless);

  const asyncTasks = transport === "builtin"
    ? true
    : Boolean(
        caps.tasks ||
          exts[MCP_EXT_ASYNC_TASKS] ||
          exts.tasks
      );

  const mcpAppsAdvertised = transport === "builtin"
    ? false
    : Boolean(
        caps.apps ||
          caps.ui ||
          exts[MCP_EXT_UI_APPS] ||
          exts.apps
      );

  const mcpAppsOptIn = Boolean(existingOptIn && attested && !driftDetected && mcpAppsAdvertised);

  return {
    protocolVersion: negotiatedVersion,
    stateless,
    handshakeMode: stateless ? "stateless_direct" : "legacy_session",
    extensions: {
      asyncTasks,
      mcpAppsAdvertised,
      mcpAppsOptIn,
    },
    lastNegotiatedAt: String(nowIso || "").slice(0, 40),
  };
}

export function normalizeMcpProtocolProfile(
  raw = {},
  {
    transport = "streamable_http",
    attested = false,
    driftDetected = false,
  } = {}
) {
  const src = raw && typeof raw === "object" ? raw : {};
  if (transport === "builtin") {
    return {
      protocolVersion: MCP_PROTOCOL_LATEST,
      stateless: true,
      handshakeMode: "stateless_direct",
      extensions: {
        asyncTasks: true,
        mcpAppsAdvertised: false,
        mcpAppsOptIn: false,
      },
      lastNegotiatedAt: String(src.lastNegotiatedAt || "").slice(0, 40),
    };
  }

  const protocolVersion = normalizeMcpProtocolVersion(
    src.protocolVersion,
    MCP_PROTOCOL_LEGACY
  );
  const stateless = transport === "stdio"
    ? false
    : typeof src.stateless === "boolean"
      ? Boolean(src.stateless && protocolVersion === MCP_PROTOCOL_LATEST)
      : false;
  const rawExt = src.extensions && typeof src.extensions === "object" ? src.extensions : {};
  const asyncTasks = Boolean(rawExt.asyncTasks);
  const mcpAppsAdvertised = Boolean(rawExt.mcpAppsAdvertised);
  const mcpAppsOptIn = Boolean(rawExt.mcpAppsOptIn && attested && !driftDetected && mcpAppsAdvertised);

  return {
    protocolVersion,
    stateless,
    handshakeMode: stateless ? "stateless_direct" : "legacy_session",
    extensions: {
      asyncTasks,
      mcpAppsAdvertised,
      mcpAppsOptIn,
    },
    lastNegotiatedAt: String(src.lastNegotiatedAt || "").slice(0, 40),
  };
}

export function enforceAttestedExtensionPolicy(profile = {}, { attested = false, driftDetected = false } = {}) {
  const norm = normalizeMcpProtocolProfile(profile, {
    transport: "streamable_http",
    attested,
    driftDetected,
  });
  if (!attested || driftDetected) {
    norm.extensions.mcpAppsOptIn = false;
  }
  return norm;
}

export function shouldSkipInitializePerCall(connOrProfile = {}) {
  if (!connOrProfile || typeof connOrProfile !== "object") return false;
  const transport = String(connOrProfile.transport || "streamable_http");
  if (transport === "builtin") return true;
  if (transport !== "streamable_http") return false;
  const profile = connOrProfile.protocolProfile && typeof connOrProfile.protocolProfile === "object"
    ? connOrProfile.protocolProfile
    : connOrProfile;
  return Boolean(
    profile.protocolVersion === MCP_PROTOCOL_LATEST &&
      profile.stateless === true &&
      profile.handshakeMode !== "legacy_session"
  );
}

export function isProtocolVersionMismatchError(errOrMessage = "") {
  const msg = String(
    typeof errOrMessage === "string"
      ? errOrMessage
      : errOrMessage?.message || ""
  ).toLowerCase();
  if (!msg) return false;
  return (
    msg.includes("unsupported protocol") ||
    msg.includes("protocol version") ||
    msg.includes("protocolversion") ||
    msg.includes("version mismatch") ||
    (msg.includes("2026-07-28") && (msg.includes("unsupported") || msg.includes("invalid") || msg.includes("400") || msg.includes("-32602")))
  );
}

export function buildMcpRequestHeaders({
  protocolVersion = MCP_PROTOCOL_LEGACY,
  sessionId = "",
  customHeaders = {},
  authToken = "",
} = {}) {
  const headers = new Headers({
    "Content-Type": "application/json",
    "Accept": "application/json, text/event-stream",
    "MCP-Protocol-Version": normalizeMcpProtocolVersion(protocolVersion, MCP_PROTOCOL_LEGACY),
  });
  if (sessionId) {
    headers.set("Mcp-Session-Id", String(sessionId).slice(0, 256));
  }
  if (customHeaders && typeof customHeaders === "object") {
    for (const [k, v] of Object.entries(customHeaders)) {
      if (/^[a-zA-Z0-9-]+$/.test(k) && typeof v === "string" && v) {
        headers.set(k, v.slice(0, 2048));
      }
    }
  }
  if (authToken && !headers.has("Authorization")) {
    headers.set("Authorization", authToken.startsWith("Bearer ") ? authToken : `Bearer ${authToken}`);
  }
  return headers;
}

export function extractMcpTaskHandle(rawResult = {}) {
  if (!rawResult || typeof rawResult !== "object") return null;
  const taskObj =
    (rawResult.task && typeof rawResult.task === "object" && rawResult.task) ||
    (rawResult._meta?.task && typeof rawResult._meta.task === "object" && rawResult._meta.task) ||
    (rawResult.taskId ? rawResult : null);
  if (!taskObj) return null;

  const taskId = String(taskObj.taskId || taskObj.id || "").trim();
  if (!isValidMcpTaskId(taskId)) return null;

  const rawStatus = String(taskObj.status || "working").trim().toLowerCase();
  const status = MCP_TASK_TERMINAL_STATUSES.has(rawStatus) || MCP_TASK_ACTIVE_STATUSES.has(rawStatus)
    ? rawStatus
    : "working";
  const pollIntervalMs = Math.max(
    100,
    Math.min(5000, Math.round(Number(taskObj.pollInterval || taskObj.pollIntervalMs || 300) || 300))
  );
  const progressPctRaw = Number(taskObj.progressPct ?? taskObj.progress);
  const progressPct = Number.isFinite(progressPctRaw)
    ? Math.max(0, Math.min(100, Math.round(progressPctRaw)))
    : null;

  return {
    taskId,
    status,
    statusMessage: String(taskObj.statusMessage || taskObj.message || "").slice(0, 240),
    pollIntervalMs,
    progressPct,
    result: taskObj.result || rawResult.result || null,
  };
}

export function normalizeMcpTaskRecord(raw = {}, extra = {}) {
  const nowIso = new Date().toISOString();
  const taskId = String(raw?.taskId || extra?.taskId || "").trim();
  const statusRaw = String(raw?.status || extra?.status || "working").trim().toLowerCase();
  const status = MCP_TASK_TERMINAL_STATUSES.has(statusRaw) || MCP_TASK_ACTIVE_STATUSES.has(statusRaw)
    ? statusRaw
    : "working";
  const progressRaw = Number(raw?.progressPct ?? extra?.progressPct);
  return {
    taskId: isValidMcpTaskId(taskId) ? taskId : "",
    connectorId: String(raw?.connectorId || extra?.connectorId || "").slice(0, 40),
    connectorName: String(raw?.connectorName || extra?.connectorName || "").slice(0, 80),
    toolName: String(raw?.toolName || extra?.toolName || "").slice(0, 64),
    status,
    statusMessage: String(raw?.statusMessage || extra?.statusMessage || "").slice(0, 240),
    progressPct: Number.isFinite(progressRaw) ? Math.max(0, Math.min(100, Math.round(progressRaw))) : null,
    pollCount: Math.max(0, Math.round(Number(raw?.pollCount ?? extra?.pollCount ?? 0) || 0)),
    startedAt: String(raw?.startedAt || extra?.startedAt || nowIso).slice(0, 40),
    updatedAt: String(raw?.updatedAt || extra?.updatedAt || nowIso).slice(0, 40),
  };
}

function sleepWithAbort(ms, signal) {
  if (ms <= 0) return Promise.resolve();
  return new Promise((resolve, reject) => {
    if (signal?.aborted) {
      reject(new Error("MCP async task cancelled"));
      return;
    }
    const timer = setTimeout(() => {
      signal?.removeEventListener?.("abort", onAbort);
      resolve();
    }, ms);
    function onAbort() {
      clearTimeout(timer);
      signal?.removeEventListener?.("abort", onAbort);
      reject(new Error("MCP async task cancelled"));
    }
    signal?.addEventListener?.("abort", onAbort, { once: true });
  });
}

export async function executeWithAsyncTaskPolling({
  invokeInitial,
  pollTask,
  cancelTask = null,
  connectorId = "",
  connectorName = "",
  toolName = "",
  signal = null,
  maxPolls = 20,
  maxWallMs = 45_000,
  defaultIntervalMs = 300,
  onTaskUpdate = null,
}) {
  const initialRes = await invokeInitial();
  const initialHandle = extractMcpTaskHandle(initialRes);
  if (!initialHandle) {
    return { result: initialRes, taskRecord: null };
  }

  const startedAtMs = Date.now();
  const startedAtIso = new Date(startedAtMs).toISOString();
  let current = initialHandle;
  let pollCount = 0;

  let record = normalizeMcpTaskRecord({
    taskId: current.taskId,
    connectorId,
    connectorName,
    toolName,
    status: current.status,
    statusMessage: current.statusMessage,
    progressPct: current.progressPct,
    pollCount: 0,
    startedAt: startedAtIso,
    updatedAt: startedAtIso,
  });
  onTaskUpdate?.(record);

  if (current.status === "completed") {
    return {
      result: current.result || initialRes?.result || { content: [{ type: "text", text: current.statusMessage || "Task completed." }] },
      taskRecord: record,
    };
  }
  if (current.status === "failed" || current.status === "cancelled") {
    throw new Error(current.statusMessage || `MCP async task ${current.status}`);
  }

  const maxSteps = Math.max(1, Math.min(60, Number(maxPolls) || 20));
  const wallLimit = Math.max(1000, Math.min(180_000, Number(maxWallMs) || 45_000));

  while (pollCount < maxSteps && Date.now() - startedAtMs < wallLimit) {
    if (signal?.aborted) {
      if (typeof cancelTask === "function") {
        await cancelTask(current.taskId).catch(() => {});
      }
      record = normalizeMcpTaskRecord({
        ...record,
        status: "cancelled",
        statusMessage: "Cancelled by user or run abort",
        updatedAt: new Date().toISOString(),
      });
      onTaskUpdate?.(record);
      throw new Error("MCP async task cancelled.");
    }

    const waitMs = Math.max(25, Math.min(4000, current.pollIntervalMs || defaultIntervalMs));
    try {
      await sleepWithAbort(waitMs, signal);
    } catch {
      if (typeof cancelTask === "function") {
        await cancelTask(current.taskId).catch(() => {});
      }
      record = normalizeMcpTaskRecord({
        ...record,
        status: "cancelled",
        statusMessage: "Cancelled during wait interval",
        updatedAt: new Date().toISOString(),
      });
      onTaskUpdate?.(record);
      throw new Error("MCP async task cancelled.");
    }

    pollCount += 1;
    const pollRes = await pollTask(current.taskId);
    const nextHandle = extractMcpTaskHandle(pollRes);

    if (!nextHandle) {
      // Server returned direct final tool output on tasks/get
      record = normalizeMcpTaskRecord({
        ...record,
        status: "completed",
        pollCount,
        progressPct: 100,
        updatedAt: new Date().toISOString(),
      });
      onTaskUpdate?.(record);
      return { result: pollRes, taskRecord: record };
    }

    current = nextHandle;
    record = normalizeMcpTaskRecord({
      ...record,
      status: current.status,
      statusMessage: current.statusMessage,
      progressPct: current.progressPct ?? (current.status === "completed" ? 100 : record.progressPct),
      pollCount,
      updatedAt: new Date().toISOString(),
    });
    onTaskUpdate?.(record);

    if (current.status === "completed") {
      return {
        result: current.result || pollRes?.result || { content: [{ type: "text", text: current.statusMessage || "Task completed." }] },
        taskRecord: record,
      };
    }
    if (current.status === "failed" || current.status === "cancelled") {
      throw new Error(current.statusMessage || `MCP async task ${current.status}`);
    }
  }

  if (typeof cancelTask === "function") {
    await cancelTask(current.taskId).catch(() => {});
  }
  record = normalizeMcpTaskRecord({
    ...record,
    status: "failed",
    statusMessage: `Async task polling exceeded limit (${pollCount} polls)`,
    updatedAt: new Date().toISOString(),
  });
  onTaskUpdate?.(record);
  throw new Error(`MCP async task timed out after ${pollCount} poll(s).`);
}
