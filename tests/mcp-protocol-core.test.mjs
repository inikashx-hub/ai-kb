import test from "node:test";
import assert from "node:assert/strict";
import {
  MCP_PROTOCOL_LATEST,
  MCP_PROTOCOL_LEGACY,
  MCP_EXT_ASYNC_TASKS,
  MCP_EXT_UI_APPS,
  isValidMcpTaskId,
  normalizeMcpProtocolVersion,
  buildMcpInitializeParams,
  parseInitializeProtocolProfile,
  normalizeMcpProtocolProfile,
  enforceAttestedExtensionPolicy,
  shouldSkipInitializePerCall,
  isProtocolVersionMismatchError,
  buildMcpRequestHeaders,
  extractMcpTaskHandle,
  normalizeMcpTaskRecord,
  executeWithAsyncTaskPolling,
} from "../web/lib/mcp-protocol-core.mjs";

test("mcp-protocol-core: version normalization and initialize capability negotiation", () => {
  assert.equal(normalizeMcpProtocolVersion("2026-07-28"), MCP_PROTOCOL_LATEST);
  assert.equal(normalizeMcpProtocolVersion("2025-03-26"), MCP_PROTOCOL_LEGACY);
  assert.equal(normalizeMcpProtocolVersion("unknown-ver", MCP_PROTOCOL_LEGACY), MCP_PROTOCOL_LEGACY);

  const initParams = buildMcpInitializeParams();
  assert.equal(initParams.protocolVersion, MCP_PROTOCOL_LATEST);
  assert.ok(initParams.capabilities?.extensions?.[MCP_EXT_ASYNC_TASKS]);

  // 2026-07-28 without stateful flag negotiates stateless_direct
  const p2026 = parseInitializeProtocolProfile(
    {
      protocolVersion: "2026-07-28",
      capabilities: {
        extensions: {
          [MCP_EXT_ASYNC_TASKS]: {},
          [MCP_EXT_UI_APPS]: {},
        },
      },
    },
    { transport: "streamable_http", existingOptIn: true, attested: true, driftDetected: false }
  );
  assert.equal(p2026.protocolVersion, MCP_PROTOCOL_LATEST);
  assert.equal(p2026.stateless, true);
  assert.equal(p2026.handshakeMode, "stateless_direct");
  assert.equal(p2026.extensions.asyncTasks, true);
  assert.equal(p2026.extensions.mcpAppsAdvertised, true);
  assert.equal(p2026.extensions.mcpAppsOptIn, true);
  assert.equal(shouldSkipInitializePerCall({ transport: "streamable_http", protocolProfile: p2026 }), true);

  // 2026-07-28 with sessions:true remains legacy_session
  const pStateful = parseInitializeProtocolProfile(
    { protocolVersion: "2026-07-28", capabilities: { sessions: true } },
    { transport: "streamable_http" }
  );
  assert.equal(pStateful.stateless, false);
  assert.equal(pStateful.handshakeMode, "legacy_session");
  assert.equal(shouldSkipInitializePerCall({ transport: "streamable_http", protocolProfile: pStateful }), false);

  // 2025-03-26 always uses legacy_session
  const pLegacy = parseInitializeProtocolProfile(
    { protocolVersion: "2025-03-26", capabilities: {} },
    { transport: "streamable_http" }
  );
  assert.equal(pLegacy.protocolVersion, MCP_PROTOCOL_LEGACY);
  assert.equal(pLegacy.stateless, false);
  assert.equal(pLegacy.handshakeMode, "legacy_session");

  // stdio stays stateful, builtin stays stateless
  assert.equal(shouldSkipInitializePerCall({ transport: "stdio", protocolProfile: p2026 }), false);
  assert.equal(shouldSkipInitializePerCall({ transport: "builtin" }), true);
});

test("mcp-protocol-core: AttestMCP fail-closed governance revokes mcpAppsOptIn on unattested or drifted state", () => {
  const unattested = enforceAttestedExtensionPolicy(
    {
      protocolVersion: "2026-07-28",
      stateless: true,
      extensions: { asyncTasks: true, mcpAppsAdvertised: true, mcpAppsOptIn: true },
    },
    { attested: false, driftDetected: false }
  );
  assert.equal(unattested.extensions.mcpAppsOptIn, false);

  const drifted = enforceAttestedExtensionPolicy(
    {
      protocolVersion: "2026-07-28",
      stateless: true,
      extensions: { asyncTasks: true, mcpAppsAdvertised: true, mcpAppsOptIn: true },
    },
    { attested: true, driftDetected: true }
  );
  assert.equal(drifted.extensions.mcpAppsOptIn, false);

  const valid = normalizeMcpProtocolProfile(
    {
      protocolVersion: "2026-07-28",
      stateless: true,
      extensions: { asyncTasks: true, mcpAppsAdvertised: true, mcpAppsOptIn: true },
    },
    { transport: "streamable_http", attested: true, driftDetected: false }
  );
  assert.equal(valid.extensions.mcpAppsOptIn, true);
});

test("mcp-protocol-core: mismatch detection, headers, task extraction, and bounded async polling/cancel", async () => {
  assert.equal(isProtocolVersionMismatchError("JSON-RPC -32602: Unsupported protocol version 2026-07-28"), true);
  assert.equal(
    isProtocolVersionMismatchError(
      'MCP server HTTP 400: {"jsonrpc":"2.0","error":{"code":-32020,"message":"Bad Request: the request headers and body disagree: an initialize request (legacy handshake) was sent with a modern MCP-Protocol-Version header"}}'
    ),
    true
  );
  assert.equal(
    isProtocolVersionMismatchError(
      `MCP server HTTP 400: {"jsonrpc":"2.0","id":1,"error":{"code":-32602,"message":"params._meta must be an object carrying the required 'io.modelcontextprotocol/protocolVersion' and 'io.modelcontextprotocol/clientCapabilities' envelope keys"}}`
    ),
    true
  );
  assert.equal(isProtocolVersionMismatchError("Network ECONNREFUSED"), false);

  const headers = buildMcpRequestHeaders({
    protocolVersion: "2026-07-28",
    sessionId: "sess-1",
    authToken: "secret-tok",
    customHeaders: {
      "X-Valid-Header": "ok\r\nInjected: bad",
      "Bad Header Name": "ignored",
    },
  });
  assert.equal(headers.get("MCP-Protocol-Version"), "2026-07-28");
  assert.equal(headers.get("Mcp-Session-Id"), "sess-1");
  assert.equal(headers.get("Authorization"), "Bearer secret-tok");
  assert.equal(headers.get("X-Valid-Header"), "ok Injected: bad");
  assert.equal(Array.from(headers.keys()).some(k => k.toLowerCase().includes("bad")), false);

  assert.equal(isValidMcpTaskId("task_123.abc:01"), true);
  assert.equal(isValidMcpTaskId("../bad"), false);

  const handle = extractMcpTaskHandle({
    task: { taskId: "task-run-1", status: "working", pollInterval: 100, statusMessage: "Indexing" },
  });
  assert.equal(handle.taskId, "task-run-1");
  assert.equal(handle.status, "working");
  assert.equal(handle.pollIntervalMs, 100);

  const normalizedMs = normalizeMcpTaskRecord({
    taskId: "task-ms-1",
    status: "working",
    pollIntervalMs: 55,
  });
  assert.equal(normalizedMs.pollInterval, 55);

  // 1. Async task polls until completed
  let polls = 0;
  const states = [];
  const okRun = await executeWithAsyncTaskPolling({
    connectorId: "srv-1",
    connectorName: "Srv",
    toolName: "build_index",
    invokeInitial: async () => ({
      task: { taskId: "task-run-2", status: "working", pollInterval: 100, statusMessage: "Started" },
    }),
    pollTask: async () => {
      polls += 1;
      if (polls < 2) {
        return { task: { taskId: "task-run-2", status: "working", pollInterval: 100, progressPct: 50 } };
      }
      return {
        task: {
          taskId: "task-run-2",
          status: "completed",
          progressPct: 100,
          result: { content: [{ type: "text", text: "Async index finished" }] },
        },
      };
    },
    onTaskUpdate: rec => states.push(rec.status),
  });
  assert.equal(okRun.result.content[0].text, "Async index finished");
  assert.equal(okRun.taskRecord.pollCount, 2);
  assert.deepEqual(states, ["working", "working", "completed"]);

  // 2. AbortSignal cancels cooperatively via cancelTask
  const ac = new AbortController();
  let cancelledId = "";
  setTimeout(() => ac.abort(), 30);
  await assert.rejects(
    () =>
      executeWithAsyncTaskPolling({
        connectorId: "srv-1",
        toolName: "long_task",
        signal: ac.signal,
        invokeInitial: async () => ({
          task: { taskId: "task-abort-1", status: "working", pollInterval: 400 },
        }),
        pollTask: async () => ({ task: { taskId: "task-abort-1", status: "working" } }),
        cancelTask: async tid => { cancelledId = tid; },
      }),
    /cancelled/i
  );
  assert.equal(cancelledId, "task-abort-1");

  // 3. Max poll bound triggers timeout + cancelTask
  let timedOutCancelId = "";
  await assert.rejects(
    () =>
      executeWithAsyncTaskPolling({
        connectorId: "srv-1",
        toolName: "stuck_task",
        maxPolls: 2,
        invokeInitial: async () => ({
          task: { taskId: "task-stuck-1", status: "working", pollInterval: 100 },
        }),
        pollTask: async () => ({ task: { taskId: "task-stuck-1", status: "working", pollInterval: 100 } }),
        cancelTask: async tid => { timedOutCancelId = tid; },
      }),
    /timed out after 2 poll/i
  );
  assert.equal(timedOutCancelId, "task-stuck-1");
});
