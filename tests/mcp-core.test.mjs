import test from "node:test";
import assert from "node:assert/strict";
import {
  MCP_MAX_TOOLS_PER_TURN,
  sanitizeMcpServerId,
  buildMcpToolQualifiedName,
  parseMcpToolQualifiedName,
  classifyMcpToolAccess,
  validateMcpEndpointUrl,
  validateStdioCommand,
  convertJsonSchemaToGeminiParameters,
  buildMcpGeminiToolDeclarations,
  parseStreamableHttpMcpBody,
  formatMcpToolResultAsCitation,
  buildMcpWriteApprovalRequest,
  normalizeMcpConnectorPublic,
} from "../web/lib/mcp-core.mjs";

test("MCP IDs, qualified tool names, and access classification behave safely", () => {
  assert.equal(sanitizeMcpServerId("Study Actions!!"), "study-actions");
  const qn = buildMcpToolQualifiedName("study-actions", "log_mock_scorecard");
  assert.equal(qn, "mcp__study-actions__log_mock_scorecard");
  assert.deepEqual(parseMcpToolQualifiedName(qn), {
    isMcp: true,
    serverId: "study-actions",
    toolName: "log_mock_scorecard",
  });
  assert.deepEqual(parseMcpToolQualifiedName("search_kb_hybrid"), {
    isMcp: false,
    serverId: "",
    toolName: "search_kb_hybrid",
  });

  // Annotations + verb fallbacks
  assert.equal(classifyMcpToolAccess({ name: "list_events", annotations: { readOnlyHint: true } }), "read");
  assert.equal(classifyMcpToolAccess({ name: "create_event", annotations: { readOnlyHint: true } }), "write");
  assert.equal(classifyMcpToolAccess({ name: "inspect_thing", annotations: { readOnlyHint: false } }), "write");
  assert.equal(classifyMcpToolAccess({ name: "wipe_cache", annotations: { destructiveHint: true } }), "write");
  assert.equal(classifyMcpToolAccess({ name: "fetch_notes" }), "read");
  assert.equal(classifyMcpToolAccess({ name: "update_notes" }), "write");
});

test("validateMcpEndpointUrl blocks SSRF private/loopback targets unless allowLocalhost is true", () => {
  assert.equal(validateMcpEndpointUrl("https://mcp.example.com/rpc").ok, true);
  assert.equal(validateMcpEndpointUrl("http://mcp.example.com/rpc").ok, false);
  assert.equal(validateMcpEndpointUrl("https://user:pass@mcp.example.com/rpc").ok, false);
  assert.equal(validateMcpEndpointUrl("https://169.254.169.254/latest/meta-data").ok, false);
  assert.equal(validateMcpEndpointUrl("https://192.168.1.10/mcp").ok, false);
  assert.equal(validateMcpEndpointUrl("https://10.0.0.5/mcp").ok, false);
  assert.equal(validateMcpEndpointUrl("http://127.0.0.1:8787/mcp").ok, false);
  assert.equal(validateMcpEndpointUrl("http://127.0.0.1:8787/mcp", { allowLocalhost: true }).ok, true);
  assert.equal(validateMcpEndpointUrl("http://localhost:9000/mcp", { allowLocalhost: true }).ok, true);
});

test("validateStdioCommand restricts binaries to safe allowlist and blocks shell metacharacters", () => {
  assert.equal(validateStdioCommand("npx", ["-y", "@modelcontextprotocol/server-memory"]).ok, true);
  assert.equal(validateStdioCommand("node", ["./server.mjs"]).ok, true);
  assert.equal(validateStdioCommand("bash", ["-c", "ls"]).ok, false);
  assert.equal(validateStdioCommand("sh", ["-c", "echo hi"]).ok, false);
  assert.equal(validateStdioCommand("node", ["--eval", "x; rm -rf /"]).ok, false);
  assert.equal(validateStdioCommand("npx && whoami", []).ok, false);
});

test("convertJsonSchemaToGeminiParameters & buildMcpGeminiToolDeclarations respect roles, writePolicy, and cap", () => {
  const params = convertJsonSchemaToGeminiParameters({
    type: "object",
    properties: {
      title: { type: "string", description: "Mock title" },
      score: { anyOf: [{ type: "number" }, { type: "null" }], description: "Numeric score" },
      tags: { type: "array", items: { type: "string" } },
      level: { type: "string", enum: ["Prelims", "Mains"] },
    },
    required: ["title", "score", "missingProp"],
  });
  assert.equal(params.type, "OBJECT");
  assert.equal(params.properties.score.type, "NUMBER");
  assert.deepEqual(params.required, ["title", "score"]);
  assert.deepEqual(params.properties.level.enum, ["Prelims", "Mains"]);

  const manyTools = Array.from({ length: 24 }, (_, idx) => ({
    name: idx % 2 === 0 ? `read_item_${idx}` : `write_item_${idx}`,
    description: `Tool ${idx}`,
    inputSchema: { type: "object", properties: { q: { type: "string" } } },
  }));

  // Side threads get zero MCP declarations
  assert.equal(buildMcpGeminiToolDeclarations([{ id: "srv", name: "Srv", enabled: true, tools: manyTools }], "side").declarations.length, 0);

  // writePolicy: "deny" excludes write tools
  const readOnlyDecls = buildMcpGeminiToolDeclarations(
    [{ id: "srv", name: "Srv", enabled: true, writePolicy: "deny", enabledRoles: ["worker"], tools: manyTools }],
    "worker"
  );
  assert.equal(readOnlyDecls.declarations.every(d => d.name.includes("read_item_")), true);

  // Default cap is MCP_MAX_TOOLS_PER_TURN (16)
  const capped = buildMcpGeminiToolDeclarations(
    [{ id: "srv", name: "Srv", enabled: true, writePolicy: "ask", enabledRoles: ["coordinator", "worker"], tools: manyTools }],
    "coordinator"
  );
  assert.equal(capped.declarations.length, MCP_MAX_TOOLS_PER_TURN);
  const writeDecl = capped.declarations.find(d => d.name.includes("write_item_"));
  assert.match(writeDecl.description, /^\[WRITE — requires user approval\]/);
});

test("parseStreamableHttpMcpBody, formatMcpToolResultAsCitation, buildMcpWriteApprovalRequest, and normalizeMcpConnectorPublic", () => {
  // JSON response
  const jsonOk = parseStreamableHttpMcpBody("application/json", JSON.stringify({ jsonrpc: "2.0", id: 2, result: { tools: [] } }), 2);
  assert.equal(jsonOk.ok, true);
  assert.deepEqual(jsonOk.result, { tools: [] });

  // SSE response
  const sseRaw = [
    "event: message",
    'data: {"jsonrpc":"2.0","id":1,"result":{"ignored":true}}',
    "",
    'data: {"jsonrpc":"2.0","id":2,"result":{"content":[{"type":"text","text":"Repo rate is 6.5%."}]}}',
    "",
  ].join("\n");
  const sseOk = parseStreamableHttpMcpBody("text/event-stream", sseRaw, 2);
  assert.equal(sseOk.ok, true);
  assert.equal(sseOk.result.content[0].text, "Repo rate is 6.5%.");

  // Citation formatting preserves sequential S-index
  const cited = formatMcpToolResultAsCitation(
    "Study Actions MCP",
    "read_study_log",
    sseOk.result,
    [{ citeKey: "S1", id: "existing-1", title: "Pin 1", text: "Base rule" }]
  );
  assert.equal(cited.citeKey, "S2");
  assert.equal(cited.allSources.length, 2);
  assert.match(cited.allSources[1].category, /^MCP · Study Actions MCP/);

  // Approval payload
  const appr = buildMcpWriteApprovalRequest({
    serverId: "study-actions",
    serverName: "Study Actions MCP",
    toolName: "mcp__study-actions__log_mock_scorecard",
    rawToolName: "log_mock_scorecard",
    args: { title: "SBI Prelims 1", score: 68.5, maxScore: 100 },
    runtime: "express",
  });
  assert.equal(appr.kind, "mcp_write_approval");
  assert.deepEqual(appr.options, ["Approve & Run", "Deny"]);
  assert.equal(appr.pendingToolAction.rawToolName, "log_mock_scorecard");

  // Secret redaction in public normalization
  const pub = normalizeMcpConnectorPublic({
    id: "notion-mcp",
    name: "Notion",
    transport: "streamable_http",
    endpoint: "https://mcp.notion.com/mcp",
    authToken: "secret_token_never_leak",
    headers: { Authorization: "Bearer secret_token_never_leak" },
    tools: [{ name: "create_page", inputSchema: { type: "object", properties: {} } }],
  });
  assert.equal(pub.hasAuth, true);
  assert.equal("authToken" in pub, false);
  assert.equal("headers" in pub, false);
  assert.equal(pub.tools[0].accessLevel, "write");
});
