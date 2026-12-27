// Unified Streamable HTTP / REST Proxy & JSON-RPC id Multiplexer (Step 1)
// Inspired by arXiv:2504.08999 (MCP Bridge: A Lightweight, LLM-Agnostic RESTful Proxy for MCP Servers).
// Collapses stdio stdout readers, Streamable HTTP, WebMCP webhooks, and reverse-RPC envelopes behind
// one canonical JSON-RPC `id` multiplexer paired with a 3-tier execution policy (`direct` | `confirm` | `sandbox`).

export const PROXY_EXECUTION_TIERS = ['direct', 'confirm', 'sandbox'] as const;
export type ProxyExecutionTier = (typeof PROXY_EXECUTION_TIERS)[number];

export function normalizeProxyExecutionTier(
  raw: unknown,
  connectorOrFallback?: { proxyExecutionTier?: unknown; writePolicy?: unknown; transport?: unknown } | ProxyExecutionTier | null
): ProxyExecutionTier {
  const clean = String(raw || '').trim().toLowerCase();
  if (clean === 'direct' || clean === 'confirm' || clean === 'sandbox') {
    return clean;
  }
  if (typeof connectorOrFallback === 'string') {
    const fb = connectorOrFallback.trim().toLowerCase();
    if (fb === 'direct' || fb === 'confirm' || fb === 'sandbox') {
      return fb;
    }
  } else if (connectorOrFallback && typeof connectorOrFallback === 'object') {
    const connTier = String(connectorOrFallback.proxyExecutionTier || '').trim().toLowerCase();
    if (connTier === 'direct' || connTier === 'confirm' || connTier === 'sandbox') {
      return connTier;
    }
  }
  return 'direct';
}

export interface ProxyExecutionPlanInput {
  connector?: Record<string, any> | null;
  method?: string;
  toolMeta?: Record<string, any> | null;
  rawToolName?: string;
  args?: Record<string, any>;
  requestedTier?: unknown;
  confirmed?: boolean;
  accessLevel?: 'read' | 'write';
}

export interface ProxyExecutionPlan {
  decision: 'execute' | 'confirm_required' | 'block';
  tier: ProxyExecutionTier;
  sandboxed: boolean;
  confirmed: boolean;
  reason: string;
  confirmChallenge: {
    tier: 'confirm';
    serverId: string;
    serverName: string;
    method: string;
    toolName: string;
    accessLevel: 'read' | 'write';
    args: Record<string, any>;
    message: string;
  } | null;
}

const NON_MUTATING_RPC_METHODS = new Set([
  'initialize',
  'ping',
  'tools/list',
  'resources/list',
  'prompts/list',
  'prompts/get',
  'notifications/initialized',
]);

export function resolveProxyExecutionPlan(input: ProxyExecutionPlanInput = {}): ProxyExecutionPlan {
  const conn = input.connector && typeof input.connector === 'object' ? input.connector : {};
  const method = String(input.method || 'tools/call').trim() || 'tools/call';
  const rawToolName = String(input.rawToolName || input.toolMeta?.name || '').trim();
  const args = input.args && typeof input.args === 'object' && !Array.isArray(input.args) ? input.args : {};
  const requestedTier = String(input.requestedTier || '').trim().toLowerCase();
  const tier: ProxyExecutionTier =
    requestedTier === 'direct' || requestedTier === 'confirm' || requestedTier === 'sandbox'
      ? requestedTier
      : normalizeProxyExecutionTier(conn.proxyExecutionTier, conn);

  const inferredAccess: 'read' | 'write' =
    input.accessLevel === 'write'
      ? 'write'
      : input.accessLevel === 'read'
        ? 'read'
        : input.toolMeta?.annotations?.readOnlyHint === false ||
            String(input.toolMeta?.accessLevel || '').toLowerCase() === 'write'
          ? 'write'
          : 'read';

  const confirmed = Boolean(input.confirmed);
  const serverId = String(conn.id || 'unknown');
  const serverName = String(conn.name || conn.id || 'MCP Server');

  // Read-only discovery/handshake methods always execute safely across tiers.
  if (NON_MUTATING_RPC_METHODS.has(method)) {
    return {
      decision: 'execute',
      tier,
      sandboxed: tier === 'sandbox',
      confirmed,
      reason: `Discovery/lifecycle RPC (${method}) permitted in ${tier} tier.`,
      confirmChallenge: null,
    };
  }

  // Enforce hard read-only policy if connector forbids writes cleanly.
  if (conn.writePolicy === 'deny' && method === 'tools/call' && inferredAccess === 'write') {
    return {
      decision: 'block',
      tier,
      sandboxed: tier === 'sandbox',
      confirmed: false,
      reason: `Write tool "${rawToolName}" is blocked because ${serverName} is configured as read-only.`,
      confirmChallenge: null,
    };
  }

  if (tier === 'confirm' && method === 'tools/call' && !confirmed) {
    return {
      decision: 'confirm_required',
      tier: 'confirm',
      sandboxed: false,
      confirmed: false,
      reason: `Confirmation required before executing "${rawToolName || method}" on ${serverName}.`,
      confirmChallenge: {
        tier: 'confirm',
        serverId,
        serverName,
        method,
        toolName: rawToolName,
        accessLevel: inferredAccess,
        args,
        message: `Confirm execution of ${serverName} -> ${rawToolName || method}?`,
      },
    };
  }

  if (tier === 'sandbox') {
    return {
      decision: 'execute',
      tier: 'sandbox',
      sandboxed: true,
      confirmed,
      reason: `Executing "${rawToolName || method}" inside isolated sandbox tier.`,
      confirmChallenge: null,
    };
  }

  return {
    decision: 'execute',
    tier,
    sandboxed: false,
    confirmed,
    reason:
      tier === 'confirm' && confirmed
        ? `Confirmed execution of "${rawToolName || method}" on ${serverName}.`
        : `Direct execution of "${rawToolName || method}" on ${serverName}.`,
    confirmChallenge: null,
  };
}

export interface JsonRpcPendingEntry<T = any> {
  idKey: string;
  rpcId: string | number;
  method: string;
  createdAtMs: number;
  resolve: (value: T) => void;
  reject: (err: Error) => void;
  timer: ReturnType<typeof setTimeout> | null;
  abortCleanup: (() => void) | null;
}

export interface JsonRpcMultiplexerOptions {
  defaultTimeoutMs?: number;
  maxLineBufferBytes?: number;
  onServerMessage?: (msg: Record<string, any>) => void;
  onMalformedLine?: (line: string, err: unknown) => void;
}

export interface JsonRpcMultiplexerStats {
  activeCount: number;
  allocatedCount: number;
  resolvedCount: number;
  timedOutCount: number;
  abortedCount: number;
  serverMessagesCount: number;
  outOfOrderCount: number;
}

export interface JsonRpcMultiplexer {
  readonly pendingMap: Map<string, JsonRpcPendingEntry>;
  allocateId: () => number;
  register: <T = any>(
    rpcId: string | number,
    opts?: { method?: string; timeoutMs?: number; signal?: AbortSignal | null }
  ) => Promise<T>;
  dispatch: <T = any>(
    writeFn: (wireJson: string, id: string | number) => void,
    req: {
      id?: string | number;
      method: string;
      params?: Record<string, any>;
      timeoutMs?: number;
      isNotification?: boolean;
      signal?: AbortSignal | null;
    }
  ) => Promise<T | null>;
  feedMessage: (msg: any) => boolean;
  feedLine: (line: string) => boolean;
  feedChunk: (chunk: string | { toString: (enc: string) => string }) => number;
  rejectAll: (reason?: string) => number;
  size: () => number;
  getStats: () => JsonRpcMultiplexerStats;
}

export function createJsonRpcIdMultiplexer(options: JsonRpcMultiplexerOptions = {}): JsonRpcMultiplexer {
  const defaultTimeoutMs = Math.max(100, Number(options.defaultTimeoutMs) || 12_000);
  const maxLineBufferBytes = Math.max(1024, Math.min(16 * 1024 * 1024, Number(options.maxLineBufferBytes) || 1_048_576));
  const pendingMap = new Map<string, JsonRpcPendingEntry>();
  let nextSeq = 1;
  let lineBuffer = '';

  const stats: JsonRpcMultiplexerStats = {
    activeCount: 0,
    allocatedCount: 0,
    resolvedCount: 0,
    timedOutCount: 0,
    abortedCount: 0,
    serverMessagesCount: 0,
    outOfOrderCount: 0,
  };

  const cleanupEntry = (idKey: string): JsonRpcPendingEntry | null => {
    const rec = pendingMap.get(idKey);
    if (!rec) return null;
    if (rec.timer) clearTimeout(rec.timer);
    try {
      rec.abortCleanup?.();
    } catch {}
    pendingMap.delete(idKey);
    stats.activeCount = pendingMap.size;
    return rec;
  };

  const allocateId = (): number => {
    const id = nextSeq;
    nextSeq += 1;
    stats.allocatedCount += 1;
    return id;
  };

  const register = <T = any>(
    rpcId: string | number,
    opts: { method?: string; timeoutMs?: number; signal?: AbortSignal | null } = {}
  ): Promise<T> => {
    const idKey = String(rpcId);
    const method = String(opts.method || 'rpc');
    const timeoutMs = Math.max(10, Number(opts.timeoutMs) || defaultTimeoutMs);
    const signal = opts.signal || null;

    if (pendingMap.has(idKey)) {
      return Promise.reject(new Error(`Duplicate JSON-RPC id in flight: ${idKey}`));
    }

    return new Promise<T>((resolve, reject) => {
      if (signal?.aborted) {
        stats.abortedCount += 1;
        reject(new Error(`MCP "${method}" aborted`));
        return;
      }

      const timer = setTimeout(() => {
        const rec = cleanupEntry(idKey);
        if (rec) {
          stats.timedOutCount += 1;
          rec.reject(new Error(`MCP "${method}" timed out after ${Math.round(timeoutMs / 1000)}s`));
        }
      }, timeoutMs);

      let abortCleanup: (() => void) | null = null;
      if (signal) {
        const onAbort = () => {
          const rec = cleanupEntry(idKey);
          if (rec) {
            stats.abortedCount += 1;
            rec.reject(new Error(`MCP "${method}" aborted`));
          }
        };
        signal.addEventListener('abort', onAbort, { once: true });
        abortCleanup = () => signal.removeEventListener('abort', onAbort);
      }

      pendingMap.set(idKey, {
        idKey,
        rpcId,
        method,
        createdAtMs: Date.now(),
        resolve: resolve as (v: any) => void,
        reject,
        timer,
        abortCleanup,
      });
      stats.activeCount = pendingMap.size;
    });
  };

  const dispatch = async <T = any>(
    writeFn: (wireJson: string, id: string | number) => void,
    req: {
      id?: string | number;
      method: string;
      params?: Record<string, any>;
      timeoutMs?: number;
      isNotification?: boolean;
      signal?: AbortSignal | null;
    }
  ): Promise<T | null> => {
    const method = String(req?.method || '').trim();
    const params = req?.params && typeof req.params === 'object' ? req.params : {};
    if (req?.isNotification) {
      writeFn(JSON.stringify({ jsonrpc: '2.0', method, params }), '');
      return null;
    }
    const rpcId = req?.id !== undefined && req?.id !== null ? req.id : allocateId();
    const idKey = String(rpcId);
    const pendingPromise = register<T>(rpcId, {
      method,
      timeoutMs: req?.timeoutMs,
      signal: req?.signal || null,
    });
    try {
      writeFn(JSON.stringify({ jsonrpc: '2.0', id: rpcId, method, params }), rpcId);
    } catch (writeErr: any) {
      cleanupEntry(idKey);
      throw writeErr instanceof Error ? writeErr : new Error(String(writeErr));
    }
    return pendingPromise;
  };

  const feedMessage = (msg: any): boolean => {
    if (!msg || typeof msg !== 'object') return false;
    const hasId = msg.id !== undefined && msg.id !== null;
    const hasResultOrError = Object.prototype.hasOwnProperty.call(msg, 'result') || Object.prototype.hasOwnProperty.call(msg, 'error');
    if (hasId && hasResultOrError) {
      const idKey = String(msg.id);
      const firstKey = pendingMap.keys().next().value;
      const rec = cleanupEntry(idKey);
      if (rec) {
        if (firstKey && firstKey !== idKey) {
          stats.outOfOrderCount += 1;
        }
        stats.resolvedCount += 1;
        rec.resolve(msg);
        return true;
      }
    }
    // Unmatched message or server-initiated notification / request (e.g. notifications/*, elicitation/create, sampling/createMessage)
    stats.serverMessagesCount += 1;
    try {
      options.onServerMessage?.(msg);
    } catch {}
    return false;
  };

  const feedLine = (line: string): boolean => {
    const clean = String(line || '').trim();
    if (!clean) return false;
    let parsed: any;
    try {
      parsed = JSON.parse(clean);
    } catch (err) {
      options.onMalformedLine?.(clean, err);
      return false;
    }
    if (Array.isArray(parsed)) {
      let matched = false;
      for (const item of parsed) {
        if (feedMessage(item)) matched = true;
      }
      return matched;
    }
    return feedMessage(parsed);
  };

  const feedChunk = (chunk: string | { toString: (enc: string) => string }): number => {
    lineBuffer += typeof chunk === 'string' ? chunk : chunk.toString('utf8');
    if (lineBuffer.length > maxLineBufferBytes && !lineBuffer.includes('\n')) {
      const overflowPreview = lineBuffer.slice(0, 256);
      lineBuffer = '';
      options.onMalformedLine?.(overflowPreview, new Error(`Line buffer exceeded ${maxLineBufferBytes} chars without newline delimiter.`));
      return 0;
    }
    const lines = lineBuffer.split(/\r?\n/);
    lineBuffer = lines.pop() || '';
    if (lineBuffer.length > maxLineBufferBytes) {
      const overflowPreview = lineBuffer.slice(0, 256);
      lineBuffer = '';
      options.onMalformedLine?.(overflowPreview, new Error(`Trailing line buffer exceeded ${maxLineBufferBytes} chars.`));
    }
    let resolvedInChunk = 0;
    for (const ln of lines) {
      if (feedLine(ln)) resolvedInChunk += 1;
    }
    return resolvedInChunk;
  };

  const rejectAll = (reason = 'MCP connection closed'): number => {
    let count = 0;
    for (const idKey of Array.from(pendingMap.keys())) {
      const rec = cleanupEntry(idKey);
      if (rec) {
        count += 1;
        rec.reject(new Error(reason));
      }
    }
    lineBuffer = '';
    return count;
  };

  return {
    pendingMap,
    allocateId,
    register,
    dispatch,
    feedMessage,
    feedLine,
    feedChunk,
    rejectAll,
    size: () => pendingMap.size,
    getStats: () => ({ ...stats, activeCount: pendingMap.size }),
  };
}

export interface NormalizedUnifiedProxyRequestItem {
  id: string | number | null;
  isNotification: boolean;
  isRestMode: boolean;
  serverId: string;
  method: string;
  params: Record<string, any>;
  executionTier: ProxyExecutionTier | '';
  confirmed: boolean;
  sessionId: string;
}

export interface ParsedUnifiedProxyPayload {
  ok: boolean;
  isBatch: boolean;
  items: NormalizedUnifiedProxyRequestItem[];
  error?: { code: number; message: string; id: string | number | null };
}

export function parseUnifiedProxyRequest(
  rawBody: any,
  context: {
    routeServerId?: string;
    queryServerId?: string;
    headerServerId?: string;
    headerExecutionTier?: string;
    headerConfirmed?: string | boolean;
    headerSessionId?: string;
  } = {}
): ParsedUnifiedProxyPayload {
  const defaultServerId = String(
    context.routeServerId || context.queryServerId || context.headerServerId || ''
  ).trim();
  const headerTierRaw = String(context.headerExecutionTier || '').trim().toLowerCase();
  const headerTier: ProxyExecutionTier | '' =
    headerTierRaw === 'direct' || headerTierRaw === 'confirm' || headerTierRaw === 'sandbox'
      ? headerTierRaw
      : '';
  const headerConfirmed =
    context.headerConfirmed === true || String(context.headerConfirmed || '').trim().toLowerCase() === 'true';
  const defaultSessionId = String(context.headerSessionId || '').trim().slice(0, 80);

  if (rawBody === null || rawBody === undefined || typeof rawBody !== 'object') {
    return {
      ok: false,
      isBatch: false,
      items: [],
      error: { code: -32600, message: 'Invalid Streamable Proxy request payload.', id: null },
    };
  }

  const isBatch = Array.isArray(rawBody);
  if (isBatch && rawBody.length === 0) {
    return {
      ok: false,
      isBatch: true,
      items: [],
      error: { code: -32600, message: 'Empty JSON-RPC batch request.', id: null },
    };
  }

  const rawItems = isBatch ? rawBody.slice(0, 20) : [rawBody];
  const items: NormalizedUnifiedProxyRequestItem[] = [];

  for (const entry of rawItems) {
    if (!entry || typeof entry !== 'object' || Array.isArray(entry)) {
      return {
        ok: false,
        isBatch,
        items: [],
        error: { code: -32600, message: 'Malformed entry in Streamable Proxy request.', id: null },
      };
    }

    const rawParams = entry.params && typeof entry.params === 'object' && !Array.isArray(entry.params) ? { ...entry.params } : {};
    const meta = rawParams._meta && typeof rawParams._meta === 'object' ? rawParams._meta : {};
    const entryServerId = String(
      entry.serverId || entry.connectorId || rawParams.serverId || rawParams.connectorId || meta.serverId || defaultServerId || ''
    ).trim();

    const tierRaw = String(
      entry.executionTier || entry.executionMode || meta.executionTier || meta.executionMode || headerTier || ''
    )
      .trim()
      .toLowerCase();
    const executionTier: ProxyExecutionTier | '' =
      tierRaw === 'direct' || tierRaw === 'confirm' || tierRaw === 'sandbox' ? tierRaw : '';

    const confirmed = Boolean(
      entry.confirmed === true ||
        rawParams.confirmed === true ||
        meta.confirmed === true ||
        headerConfirmed
    );

    const sessionId = String(entry.sessionId || rawParams.sessionId || meta.sessionId || defaultSessionId || '').trim().slice(0, 80);

    // JSON-RPC 2.0 native payload
    if (typeof entry.method === 'string' && entry.method.trim()) {
      const method = entry.method.trim();
      const hasId = entry.id !== undefined;
      const isNotification =
        method.startsWith('notifications/') && (entry.id === undefined || entry.id === null);
      const id = hasId ? entry.id : null;
      items.push({
        id,
        isNotification,
        isRestMode: false,
        serverId: entryServerId,
        method,
        params: rawParams,
        executionTier,
        confirmed,
        sessionId,
      });
      continue;
    }

    // RESTful proxy shorthand (arXiv:2504.08999): { serverId, toolName/action/name, args/arguments, uri }
    const toolName = String(entry.toolName || entry.action || entry.name || '').trim();
    const resourceUri = String(entry.uri || entry.resourceUri || '').trim();
    if (toolName) {
      const restId = entry.id !== undefined ? entry.id : `rest_${items.length + 1}`;
      const argsObj =
        entry.args && typeof entry.args === 'object' && !Array.isArray(entry.args)
          ? entry.args
          : entry.arguments && typeof entry.arguments === 'object' && !Array.isArray(entry.arguments)
            ? entry.arguments
            : {};
      items.push({
        id: restId,
        isNotification: false,
        isRestMode: true,
        serverId: entryServerId,
        method: 'tools/call',
        params: {
          ...rawParams,
          name: toolName,
          arguments: argsObj,
        },
        executionTier,
        confirmed,
        sessionId,
      });
      continue;
    }

    if (resourceUri) {
      const restId = entry.id !== undefined ? entry.id : `rest_${items.length + 1}`;
      items.push({
        id: restId,
        isNotification: false,
        isRestMode: true,
        serverId: entryServerId,
        method: 'resources/read',
        params: { ...rawParams, uri: resourceUri },
        executionTier,
        confirmed,
        sessionId,
      });
      continue;
    }

    // Inbound event shorthand: { kind: 'resource_updated' | 'elicitation_request', ... }
    if (typeof entry.kind === 'string' && entry.kind.trim()) {
      const restId = entry.id !== undefined ? entry.id : null;
      const mappedMethod =
        entry.kind === 'elicitation_request'
          ? 'elicitation/create'
          : entry.kind === 'resource_updated'
            ? 'notifications/resources/updated'
            : entry.kind === 'task_completed'
              ? 'notifications/tasks/status'
              : 'notifications/tools/list_changed';
      items.push({
        id: restId,
        isNotification: restId === null,
        isRestMode: true,
        serverId: entryServerId,
        method: mappedMethod,
        params: { ...entry, ...rawParams },
        executionTier,
        confirmed,
        sessionId,
      });
      continue;
    }

    return {
      ok: false,
      isBatch,
      items: [],
      error: {
        code: -32600,
        message: 'Provide JSON-RPC "method" or RESTful "toolName" / "uri".',
        id: entry.id !== undefined ? entry.id : null,
      },
    };
  }

  return {
    ok: true,
    isBatch,
    items,
  };
}

export function formatUnifiedProxyResponse({
  id = null,
  isRestMode = false,
  result = null,
  error = null,
  executionMeta = null,
}: {
  id?: string | number | null;
  isRestMode?: boolean;
  result?: any;
  error?: { code: number; message: string; data?: any } | null;
  executionMeta?: Record<string, any> | null;
}) {
  if (error) {
    const rpcErr = {
      jsonrpc: '2.0',
      id,
      error,
      ...(executionMeta ? { _meta: executionMeta } : {}),
    };
    return isRestMode ? { ok: false, ...rpcErr } : rpcErr;
  }

  const enrichedResult =
    result && typeof result === 'object' && !Array.isArray(result) && executionMeta
      ? {
          ...result,
          _meta: {
            ...(result._meta && typeof result._meta === 'object' ? result._meta : {}),
            ...executionMeta,
          },
        }
      : result;

  const rpcOk = {
    jsonrpc: '2.0',
    id,
    result: enrichedResult,
  };
  return isRestMode
    ? { ok: true, ...rpcOk, ...(executionMeta ? { _meta: executionMeta } : {}) }
    : rpcOk;
}
