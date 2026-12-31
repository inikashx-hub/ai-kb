// Pure zero-dependency MCP 2026-07-28 & 2025-03-26 protocol helpers
// shared across Express, Cloudflare Workers, browser UI, and tests.
import { logSwallowed } from "../error-log.js";

export const MCP_PROTOCOL_LATEST = "2026-07-28";
export const MCP_PROTOCOL_LEGACY = "2025-03-26";
export const MCP_EXT_ASYNC_TASKS = "io.modelcontextprotocol/tasks";
export const MCP_EXT_UI_APPS = "io.modelcontextprotocol/ui";
export const MIN_MCP_POLL_INTERVAL_MS = 25;
export const MAX_MCP_POLL_INTERVAL_MS = 30_000;

export function clampMcpPollIntervalMs(raw: unknown, fallback = 150): number {
  const num = Number(raw);
  const base = Number.isFinite(num) && num > 0 ? num : fallback;
  return Math.max(MIN_MCP_POLL_INTERVAL_MS, Math.min(MAX_MCP_POLL_INTERVAL_MS, Math.round(base)));
}

const VALID_TASK_ID_RE = /^[a-zA-Z0-9._:-]{3,96}$/;
const TERMINAL_TASK_STATUSES = new Set(["completed", "failed", "cancelled"]);
const VALID_TASK_STATUSES = new Set(["working", "input_required", "completed", "failed", "cancelled"]);

export function normalizeMcpProtocolVersion(rawVer?: string, fallback = MCP_PROTOCOL_LATEST): string {
  const clean = String(rawVer || "").trim();
  if (clean === MCP_PROTOCOL_LATEST) return MCP_PROTOCOL_LATEST;
  if (clean === MCP_PROTOCOL_LEGACY) return MCP_PROTOCOL_LEGACY;
  return fallback;
}

export interface McpProtocolExtensions {
  asyncTasks?: boolean;
  mcpAppsAdvertised?: boolean;
  mcpAppsOptIn?: boolean;
  [key: string]: unknown;
}

export interface McpProtocolProfileInput {
  protocolVersion?: string;
  stateless?: boolean;
  handshakeMode?: string;
  extensions?: McpProtocolExtensions;
  negotiatedAt?: string;
  [key: string]: unknown;
}

export interface McpInitializeResultInput {
  protocolVersion?: string;
  capabilities?: {
    stateless?: boolean;
    sessions?: boolean;
    stateful?: boolean;
    tasks?: unknown;
    ui?: unknown;
    extensions?: Record<string, unknown>;
    [key: string]: unknown;
  };
  [key: string]: unknown;
}

export interface McpTaskPayloadInput {
  taskId?: string;
  id?: string;
  connectorId?: string;
  connectorName?: string;
  toolName?: string;
  status?: string;
  statusMessage?: string;
  message?: string;
  pollIntervalMs?: number;
  pollInterval?: number;
  requestedSchema?: Record<string, unknown>;
  requestedFields?: unknown[];
  elicitation?: { requestedSchema?: Record<string, unknown>; [key: string]: unknown };
  samplingRequest?: Record<string, unknown>;
  pollCount?: number;
  _scs?: Record<string, unknown>;
  createdAt?: string;
  updatedAt?: string;
  result?: unknown;
  [key: string]: unknown;
}

export interface McpAsyncInvokeResult {
  task?: McpTaskPayloadInput;
  result?: unknown;
  content?: unknown[];
  requestedSchema?: Record<string, unknown>;
  message?: string;
  [key: string]: unknown;
}

export interface McpTaskScsOutcome {
  pointer?: {
    uri: string;
    versionedUri: string;
    revision: number;
    [key: string]: unknown;
  };
  unchanged?: boolean;
  delta?: { summary?: string; [key: string]: unknown };
  bytesOriginal?: number;
  bytesPointer?: number;
  bytesSaved?: number;
  compactStatusMessage?: string;
  [key: string]: unknown;
}

export function enforceAttestedExtensionPolicy(
  profile: McpProtocolProfileInput = {},
  { attested = false, driftDetected = false }: { attested?: boolean; driftDetected?: boolean } = {}
) {
  const base: McpProtocolProfileInput = profile && typeof profile === "object" ? profile : {};
  const ext: McpProtocolExtensions = base.extensions && typeof base.extensions === "object" ? base.extensions : {};
  const mcpAppsAdvertised = Boolean(ext.mcpAppsAdvertised);
  const canOptIn = Boolean(attested && !driftDetected && mcpAppsAdvertised);
  return {
    ...base,
    extensions: {
      asyncTasks: Boolean(ext.asyncTasks),
      mcpAppsAdvertised,
      mcpAppsOptIn: canOptIn ? Boolean(ext.mcpAppsOptIn) : false,
    },
  };
}

export function normalizeMcpProtocolProfile(
  raw: McpProtocolProfileInput = {},
  {
    transport = "streamable_http",
    attested = false,
    driftDetected = false,
    nowIso = "",
  }: { transport?: string; attested?: boolean; driftDetected?: boolean; nowIso?: string } = {}
) {
  const cleanTransport = String(transport || "streamable_http").trim().toLowerCase();
  const isBuiltin = cleanTransport === "builtin";
  const src: McpProtocolProfileInput = raw && typeof raw === "object" ? raw : {};
  const rawVer = String(src.protocolVersion || "").trim();
  const protocolVersion = isBuiltin
    ? MCP_PROTOCOL_LATEST
    : rawVer === MCP_PROTOCOL_LEGACY
      ? MCP_PROTOCOL_LEGACY
      : MCP_PROTOCOL_LATEST;

  const stateless = isBuiltin
    ? true
    : cleanTransport === "streamable_http" && protocolVersion === MCP_PROTOCOL_LATEST && Boolean(src.stateless);

  const handshakeMode = isBuiltin
    ? "stateless_direct"
    : src.handshakeMode === "stateless_direct" && stateless
      ? "stateless_direct"
      : stateless
        ? "stateless_direct"
        : "legacy_session";

  const srcExt: McpProtocolExtensions = src.extensions && typeof src.extensions === "object" ? src.extensions : {};
  const profile = {
    protocolVersion,
    stateless,
    handshakeMode,
    extensions: {
      asyncTasks: isBuiltin ? true : Boolean(protocolVersion === MCP_PROTOCOL_LATEST && srcExt.asyncTasks),
      mcpAppsAdvertised: isBuiltin ? false : Boolean(protocolVersion === MCP_PROTOCOL_LATEST && srcExt.mcpAppsAdvertised),
      mcpAppsOptIn: Boolean(srcExt.mcpAppsOptIn),
    },
    negotiatedAt: String(src.negotiatedAt || nowIso || ""),
  };

  return enforceAttestedExtensionPolicy(profile, {
    attested: isBuiltin ? true : Boolean(attested),
    driftDetected: isBuiltin ? false : Boolean(driftDetected),
  });
}

export function parseInitializeProtocolProfile(
  initResult: McpInitializeResultInput = {},
  {
    transport = "streamable_http",
    requestedVersion = MCP_PROTOCOL_LATEST,
    existingOptIn = false,
    attested = false,
    driftDetected = false,
    nowIso = "",
  }: {
    transport?: string;
    requestedVersion?: string;
    existingOptIn?: boolean;
    attested?: boolean;
    driftDetected?: boolean;
    nowIso?: string;
  } = {}
) {
  const cleanTransport = String(transport || "streamable_http").trim().toLowerCase();
  const res = initResult && typeof initResult === "object" ? initResult : {};
  const serverVer = String(res.protocolVersion || requestedVersion || MCP_PROTOCOL_LEGACY).trim();
  const protocolVersion = serverVer === MCP_PROTOCOL_LATEST ? MCP_PROTOCOL_LATEST : MCP_PROTOCOL_LEGACY;
  const caps = res.capabilities && typeof res.capabilities === "object" ? res.capabilities : {};
  const exts = caps.extensions && typeof caps.extensions === "object" ? caps.extensions : {};

  const supportsStateless =
    cleanTransport === "streamable_http" &&
    protocolVersion === MCP_PROTOCOL_LATEST &&
    caps.stateless !== false &&
    !Boolean(caps.sessions || caps.stateful);

  const asyncTasks =
    protocolVersion === MCP_PROTOCOL_LATEST &&
    Boolean(exts["io.modelcontextprotocol/tasks"] || caps.tasks);

  const mcpAppsAdvertised =
    protocolVersion === MCP_PROTOCOL_LATEST &&
    Boolean(exts["io.modelcontextprotocol/ui"] || caps.ui);

  return normalizeMcpProtocolProfile(
    {
      protocolVersion,
      stateless: supportsStateless,
      handshakeMode: supportsStateless ? "stateless_direct" : "legacy_session",
      extensions: {
        asyncTasks,
        mcpAppsAdvertised,
        mcpAppsOptIn: Boolean(existingOptIn),
      },
      negotiatedAt: nowIso || new Date().toISOString(),
    },
    { transport: cleanTransport, attested, driftDetected, nowIso }
  );
}

export function buildMcpInitializeParams({
  clientName = "ai-kb-workspace",
  clientVersion = "1.0.0",
  preferVersion = MCP_PROTOCOL_LATEST,
  includeExtensions = true,
}: {
  clientName?: string;
  clientVersion?: string;
  preferVersion?: string;
  includeExtensions?: boolean;
} = {}) {
  const protocolVersion = preferVersion === MCP_PROTOCOL_LEGACY ? MCP_PROTOCOL_LEGACY : MCP_PROTOCOL_LATEST;
  const capabilities =
    includeExtensions && protocolVersion === MCP_PROTOCOL_LATEST
      ? {
          extensions: {
            "io.modelcontextprotocol/tasks": {},
            "io.modelcontextprotocol/ui": {},
          },
        }
      : {};
  return {
    protocolVersion,
    capabilities,
    clientInfo: {
      name: String(clientName || "ai-kb-workspace").slice(0, 64),
      version: String(clientVersion || "1.0.0").slice(0, 32),
    },
  };
}

export function buildMcpRequestHeaders({
  protocolVersion = MCP_PROTOCOL_LEGACY,
  sessionId = "",
  customHeaders = {},
  authToken = "",
}: {
  protocolVersion?: string;
  sessionId?: string;
  customHeaders?: Record<string, unknown>;
  authToken?: string;
} = {}): Headers {
  const headers: Record<string, string> = {
    "Content-Type": "application/json",
    Accept: "application/json, text/event-stream",
    "MCP-Protocol-Version": protocolVersion === MCP_PROTOCOL_LATEST ? MCP_PROTOCOL_LATEST : MCP_PROTOCOL_LEGACY,
  };
  if (customHeaders && typeof customHeaders === "object" && !Array.isArray(customHeaders)) {
    for (const [k, v] of Object.entries(customHeaders)) {
      const key = String(k || "").trim();
      if (!key || !/^[!#$%&'*+.^_`|~0-9A-Za-z-]+$/.test(key) || v === undefined || v === null || v === "") continue;
      if (/^(?:content-type|mcp-protocol-version|mcp-session-id)$/i.test(key)) continue;
      const cleanVal = String(v).replace(/[\r\n]+/g, " ").trim();
      if (cleanVal) headers[key] = cleanVal;
    }
  }
  const cleanToken = String(authToken || "").replace(/[\r\n]+/g, " ").trim();
  if (cleanToken && !Object.keys(headers).some(k => k.toLowerCase() === "authorization")) {
    headers.Authorization = /^Bearer\s+/i.test(cleanToken) ? cleanToken : `Bearer ${cleanToken}`;
  }
  const cleanSession = String(sessionId || "").replace(/[\r\n]+/g, " ").trim();
  if (cleanSession) {
    headers["Mcp-Session-Id"] = cleanSession;
  }
  return new Headers(headers);
}

export function isProtocolVersionMismatchError(errOrMsg: unknown): boolean {
  const msg = String(
    errOrMsg && typeof errOrMsg === "object" && "message" in errOrMsg
      ? (errOrMsg as { message?: unknown }).message || ""
      : errOrMsg || ""
  );
  if (!msg) return false;
  return /unsupported\s+protocol\s+version|protocol\s*version.*(?:mismatch|unsupported|not\s+supported|invalid)|2026-07-28.*(?:unsupported|not\s+supported|invalid)|(?:unsupported|not\s+supported|invalid).*2026-07-28|headers\s+and\s+body\s+disagree|legacy\s+handshake|-32020|params\._meta\s+must\s+be\s+an\s+object|io\.modelcontextprotocol\/protocolVersion/i.test(
    msg
  );
}

export function shouldSkipInitializePerCall(
  conn: { transport?: string; protocolProfile?: McpProtocolProfileInput | null } = {}
): boolean {
  const transport = String(conn?.transport || "").trim().toLowerCase();
  if (transport === "builtin") return true;
  const prof = conn?.protocolProfile && typeof conn.protocolProfile === "object" ? conn.protocolProfile : {};
  return Boolean(
    transport === "streamable_http" &&
      prof.stateless === true &&
      prof.protocolVersion === MCP_PROTOCOL_LATEST
  );
}

export function isValidMcpTaskId(taskId = ""): boolean {
  return VALID_TASK_ID_RE.test(String(taskId || "").trim());
}

export function extractMcpTaskHandle(payload: McpTaskPayloadInput & { task?: McpTaskPayloadInput } = {}) {
  const t: McpTaskPayloadInput = payload?.task && typeof payload.task === "object" ? payload.task : payload;
  const taskId = String(t?.taskId || t?.id || "").trim();
  const rawStatus = String(t?.status || "working").trim().toLowerCase();
  const status = VALID_TASK_STATUSES.has(rawStatus) ? rawStatus : "working";
  const pollIntervalMs = clampMcpPollIntervalMs(t?.pollIntervalMs ?? t?.pollInterval, 150);
  return {
    taskId,
    status,
    pollIntervalMs,
    statusMessage: String(t?.statusMessage || t?.message || "").slice(0, 240),
  };
}

export function normalizeMcpTaskRecord(raw: McpTaskPayloadInput = {}) {
  const src: McpTaskPayloadInput = raw && typeof raw === "object" ? raw : {};
  const taskId = String(src.taskId || src.id || "").trim().slice(0, 96);
  const rawStatus = String(src.status || "working").trim().toLowerCase();
  const status = VALID_TASK_STATUSES.has(rawStatus) ? rawStatus : "working";
  const pollInterval = clampMcpPollIntervalMs(src.pollIntervalMs ?? src.pollInterval, 150);
  const nowIso = new Date().toISOString();
  const requestedSchema =
    src.requestedSchema && typeof src.requestedSchema === "object" && !Array.isArray(src.requestedSchema)
      ? src.requestedSchema
      : src.elicitation?.requestedSchema &&
          typeof src.elicitation.requestedSchema === "object" &&
          !Array.isArray(src.elicitation.requestedSchema)
        ? src.elicitation.requestedSchema
        : undefined;
  return {
    taskId,
    connectorId: String(src.connectorId || "").trim().slice(0, 48),
    connectorName: String(src.connectorName || "").trim().slice(0, 80),
    toolName: String(src.toolName || "").trim().slice(0, 80),
    status,
    statusMessage: String(src.statusMessage || src.message || "").slice(0, 240),
    pollInterval,
    ...(requestedSchema ? { requestedSchema } : {}),
    ...(Array.isArray(src.requestedFields) ? { requestedFields: src.requestedFields } : {}),
    ...(src.elicitation && typeof src.elicitation === "object" ? { elicitation: src.elicitation } : {}),
    ...(src.samplingRequest && typeof src.samplingRequest === "object" ? { samplingRequest: src.samplingRequest } : {}),
    ...(Number.isFinite(Number(src.pollCount)) ? { pollCount: Math.max(0, Math.round(Number(src.pollCount))) } : {}),
    ...(src._scs && typeof src._scs === "object" ? { _scs: src._scs } : {}),
    createdAt: String(src.createdAt || nowIso),
    updatedAt: String(src.updatedAt || nowIso),
  };
}

function sleepAbortable(ms: number, signal?: AbortSignal | null): Promise<void> {
  return new Promise((resolve, reject) => {
    if (signal?.aborted) {
      reject(new Error("Async MCP task cancelled."));
      return;
    }
    const timer = setTimeout(() => {
      signal?.removeEventListener?.("abort", onAbort);
      resolve();
    }, ms);
    const onAbort = () => {
      clearTimeout(timer);
      reject(new Error("Async MCP task cancelled."));
    };
    signal?.addEventListener?.("abort", onAbort, { once: true });
  });
}

export async function executeWithAsyncTaskPolling({
  connectorId = "",
  connectorName = "",
  toolName = "",
  signal = null,
  maxPolls = 20,
  maxWallMs = 45_000,
  defaultIntervalMs = 120,
  onTaskUpdate = null,
  invokeInitial,
  pollTask,
  cancelTask = null,
  onError = null,
  sharedContextStore = null,
  scsThresholdBytes = 384,
}: {
  connectorId?: string;
  connectorName?: string;
  toolName?: string;
  signal?: AbortSignal | null;
  maxPolls?: number;
  maxWallMs?: number;
  defaultIntervalMs?: number;
  onTaskUpdate?: ((record: ReturnType<typeof normalizeMcpTaskRecord>) => void) | null;
  invokeInitial: () => Promise<McpAsyncInvokeResult>;
  pollTask: (taskId: string) => Promise<McpAsyncInvokeResult & McpTaskPayloadInput>;
  cancelTask?: ((taskId: string) => Promise<unknown>) | null;
  onError?: ((stage: "offload_poll" | "cancel_task", err: unknown, taskId: string) => void) | null;
  sharedContextStore?: { offloadPollUpdate?: (opts: Record<string, unknown>) => McpTaskScsOutcome } | null;
  scsThresholdBytes?: number;
}) {
  if (signal?.aborted) {
    throw new Error("Async MCP task cancelled.");
  }
  const reportError = (stage: "offload_poll" | "cancel_task", err: unknown, taskId = "") => {
    logSwallowed(`mcp-protocol.${stage}`, err);
    if (typeof onError === "function") {
      try {
        onError(stage, err, taskId);
      } catch (cbErr) {
        logSwallowed("mcp-protocol.on_error", cbErr);
      }
    }
  };
  const initialResult = await invokeInitial();
  const rawTask = initialResult && typeof initialResult === "object" ? initialResult.task : null;
  if (!rawTask || !isValidMcpTaskId(rawTask.taskId || rawTask.id || "")) {
    return { result: initialResult, task: null };
  }

  const scsState: { last: McpTaskScsOutcome | null } = { last: null };
  const applyPollScs = (
    rec: ReturnType<typeof normalizeMcpTaskRecord>,
    payloadObj: unknown,
    pollNumber: number
  ): ReturnType<typeof normalizeMcpTaskRecord> => {
    if (!sharedContextStore || typeof sharedContextStore.offloadPollUpdate !== "function") return rec;
    try {
      const scs = sharedContextStore.offloadPollUpdate({
        taskId: rec.taskId,
        connectorId,
        connectorName,
        toolName,
        status: rec.status,
        pollNumber,
        statusMessage: rec.statusMessage || "",
        payload: payloadObj,
        thresholdBytes: scsThresholdBytes,
      });
      scsState.last = scs;
      return normalizeMcpTaskRecord({
        ...rec,
        pollCount: pollNumber,
        statusMessage: scs?.compactStatusMessage || rec.statusMessage,
        _scs: scs?.pointer
          ? {
              uri: scs.pointer.uri,
              versionedUri: scs.pointer.versionedUri,
              revision: scs.pointer.revision,
              unchanged: Boolean(scs.unchanged),
              deltaSummary: scs.delta?.summary || "",
              bytesOriginal: scs.bytesOriginal,
              bytesPointer: scs.bytesPointer,
              bytesSaved: scs.bytesSaved,
            }
          : undefined,
      });
    } catch (err) {
      reportError("offload_poll", err, rec.taskId);
      return rec;
    }
  };

  const startedAtMs = Date.now();
  const nowIso = new Date(startedAtMs).toISOString();
  let record = normalizeMcpTaskRecord({
    ...rawTask,
    connectorId,
    connectorName,
    toolName,
    pollCount: 0,
    createdAt: rawTask.createdAt || nowIso,
    updatedAt: nowIso,
  });
  record = applyPollScs(record, initialResult, 0);
  onTaskUpdate?.(record);

  if (record.status === "input_required") {
    const schema = record.requestedSchema || initialResult?.requestedSchema;
    const msg = record.statusMessage || initialResult?.message || `Async task "${record.taskId}" requires user input.`;
    return {
      result: {
        ...(initialResult && typeof initialResult === "object" ? initialResult : {}),
        content: Array.isArray(initialResult?.content) && initialResult.content.length
          ? initialResult.content
          : [{ type: "text", text: msg }],
        task: { ...rawTask, ...record },
        inputRequired: true,
        ...(schema ? { requestedSchema: schema } : {}),
        ...(scsState.last?.pointer ? { _scs: scsState.last.pointer } : {}),
        message: msg,
      },
      task: record,
      taskRecord: record,
      inputRequired: true,
      ...(scsState.last?.pointer ? { scsPointer: scsState.last.pointer } : {}),
    };
  }
  if (record.status === "completed") {
    return {
      result: rawTask.result || initialResult.result || { content: [{ type: "text", text: "Async task completed." }] },
      task: record,
      ...(scsState.last?.pointer ? { scsPointer: scsState.last.pointer } : {}),
    };
  }
  if (record.status === "failed") {
    throw new Error(record.statusMessage || `Async MCP task "${record.taskId}" failed.`);
  }
  if (record.status === "cancelled") {
    throw new Error(record.statusMessage || `Async MCP task "${record.taskId}" cancelled.`);
  }

  const maxAttempts = Math.max(1, Math.min(120, Number(maxPolls) || 20));
  const wallBudgetMs = Math.max(500, Number(maxWallMs) || 45_000);

  for (let poll = 1; poll <= maxAttempts; poll += 1) {
    const waitMs = clampMcpPollIntervalMs(record.pollInterval, defaultIntervalMs);
    try {
      await sleepAbortable(waitMs, signal);
    } catch {
      if (typeof cancelTask === "function") {
        await Promise.resolve(cancelTask(record.taskId)).catch(err => reportError("cancel_task", err, record.taskId));
      }
      record = normalizeMcpTaskRecord({
        ...record,
        status: "cancelled",
        statusMessage: "Cancelled by user",
        updatedAt: new Date().toISOString(),
      });
      onTaskUpdate?.(record);
      throw new Error(`Async MCP task "${record.taskId}" cancelled.`);
    }

    if (Date.now() - startedAtMs > wallBudgetMs) {
      if (typeof cancelTask === "function") {
        await Promise.resolve(cancelTask(record.taskId)).catch(err => reportError("cancel_task", err, record.taskId));
      }
      record = normalizeMcpTaskRecord({
        ...record,
        status: "failed",
        statusMessage: "Async MCP task timed out.",
        updatedAt: new Date().toISOString(),
      });
      onTaskUpdate?.(record);
      throw new Error(`Async MCP task "${record.taskId}" timed out.`);
    }

    let polled: McpAsyncInvokeResult & McpTaskPayloadInput;
    try {
      polled = await pollTask(record.taskId);
    } catch (err) {
      if (signal?.aborted) {
        if (typeof cancelTask === "function") {
          await Promise.resolve(cancelTask(record.taskId)).catch(cancelErr => reportError("cancel_task", cancelErr, record.taskId));
        }
        record = normalizeMcpTaskRecord({
          ...record,
          status: "cancelled",
          statusMessage: "Cancelled by user",
          updatedAt: new Date().toISOString(),
        });
        onTaskUpdate?.(record);
        throw new Error(`Async MCP task "${record.taskId}" cancelled.`);
      }
      throw err;
    }

    const nextRaw = polled?.task && typeof polled.task === "object" ? polled.task : (polled || {});
    record = normalizeMcpTaskRecord({
      ...record,
      ...nextRaw,
      taskId: nextRaw.taskId || record.taskId,
      connectorId,
      connectorName,
      toolName,
      pollCount: poll,
      updatedAt: new Date().toISOString(),
    });
    record = applyPollScs(record, polled || nextRaw, poll);
    onTaskUpdate?.(record);

    if (record.status === "input_required") {
      const taskRecord = { ...record, pollCount: poll };
      const schema = record.requestedSchema || polled?.requestedSchema;
      const msg = record.statusMessage || polled?.message || `Async task "${record.taskId}" requires user input.`;
      return {
        result: {
          ...(polled && typeof polled === "object" ? polled : {}),
          content: Array.isArray(polled?.content) && polled.content.length
            ? polled.content
            : [{ type: "text", text: msg }],
          task: { ...nextRaw, ...taskRecord },
          inputRequired: true,
          ...(schema ? { requestedSchema: schema } : {}),
          ...(scsState.last?.pointer ? { _scs: scsState.last.pointer } : {}),
          message: msg,
        },
        task: taskRecord,
        taskRecord,
        inputRequired: true,
        ...(scsState.last?.pointer ? { scsPointer: scsState.last.pointer } : {}),
      };
    }

    if (TERMINAL_TASK_STATUSES.has(record.status)) {
      if (record.status === "completed") {
        const taskRecord = { ...record, pollCount: poll };
        return {
          result: nextRaw.result || polled?.result || { content: [{ type: "text", text: "Async task completed." }] },
          task: taskRecord,
          taskRecord,
          ...(scsState.last?.pointer ? { scsPointer: scsState.last.pointer } : {}),
        };
      }
      if (record.status === "cancelled") {
        throw new Error(record.statusMessage || `Async MCP task "${record.taskId}" cancelled.`);
      }
      throw new Error(record.statusMessage || `Async MCP task "${record.taskId}" failed.`);
    }
  }

  if (typeof cancelTask === "function") {
    await Promise.resolve(cancelTask(record.taskId)).catch(err => reportError("cancel_task", err, record.taskId));
  }
  record = normalizeMcpTaskRecord({
    ...record,
    status: "failed",
    statusMessage: `Async MCP task "${record.taskId}" timed out after ${maxAttempts} polls.`,
    updatedAt: new Date().toISOString(),
  });
  onTaskUpdate?.(record);
  throw new Error(`Async MCP task "${record.taskId}" timed out after ${maxAttempts} polls.`);
}

export * from './mcp-apps-ui.js';

