import test from "node:test";
import assert from "node:assert/strict";
import {
  buildExpressOpenApiSpec,
  deriveDefaultMcpPrompts,
  deriveMcpToolsFromExpressRoutes,
  deriveMcpToolsFromOpenApiSpec,
  introspectExpressAppRoutes,
  pruneAndRepairJsonSchema,
  resolveMcpPromptGet,
  sanitizeAutoMcpToolName,
} from "./mcp-automcp.js";

test("AutoMCP: pruneAndRepairJsonSchema strips internal auth/tenant params and repairs malformed OpenAPI schemas", () => {
  const repaired = pruneAndRepairJsonSchema(
    {
      properties: {
        workspaceId: { type: "string" },
        authToken: { type: "string" },
        csrf: { type: "string" },
        actorUserId: { type: "string" },
        topK: { type: "int", nullable: true },
        filter: { anyOf: [{ type: "string" }, { type: "null" }] },
        nested: { properties: { score: { type: "float" }, apiKey: { type: "string" } } },
      },
      required: ["workspaceId", "topK", "id"],
    },
    { pathParams: ["id"] }
  );

  assert.equal(repaired.schema.type, "object");
  assert.ok(!("workspaceId" in repaired.schema.properties));
  assert.ok(!("authToken" in repaired.schema.properties));
  assert.ok(!("csrf" in repaired.schema.properties));
  assert.ok(!("actorUserId" in repaired.schema.properties));
  assert.ok(!("apiKey" in repaired.schema.properties.nested.properties));
  assert.deepEqual(repaired.schema.properties.topK.type, "integer");
  assert.equal("nullable" in repaired.schema.properties.topK, false);
  assert.equal(repaired.schema.properties.filter.type, "string");
  assert.equal(repaired.schema.properties.nested.type, "object");
  assert.equal(repaired.schema.properties.nested.properties.score.type, "number");
  assert.equal(repaired.schema.properties.id.type, "string");
  assert.ok(repaired.schema.required.includes("topK"));
  assert.ok(repaired.schema.required.includes("id"));
  assert.ok(!repaired.schema.required.includes("workspaceId"));
  assert.ok(repaired.prunedFields.includes("workspaceId"));
  assert.ok(repaired.prunedFields.includes("authToken"));
  assert.ok(repaired.repairedCount >= 4);
});

test("AutoMCP: introspectExpressAppRoutes + deriveMcpToolsFromExpressRoutes excludes recursive endpoints and builds OpenAPI 3.1 spec", () => {
  const mockExpressApp = {
    _router: {
      stack: [
        { route: { path: "/api/domain-packs", methods: { get: true } } },
        { route: { path: "/api/domain-packs/:id", methods: { put: true } } },
        { route: { path: "/api/project/search", methods: { post: true } } },
        { route: { path: "/api/sandbox/files", methods: { get: true } } },
        { route: { path: "/api/mcp/proxy", methods: { post: true } } },
        { route: { path: "/api/mcp/auto", methods: { post: true } } },
        { route: { path: "/api/custom/widgets/:widgetId", methods: { post: true } } },
      ],
    },
  };

  const routes = introspectExpressAppRoutes(mockExpressApp);
  const paths = routes.map(r => `${r.method} ${r.path}`);
  assert.ok(paths.includes("GET /api/domain-packs"));
  assert.ok(paths.includes("PUT /api/domain-packs/:id"));
  assert.ok(paths.includes("POST /api/project/search"));
  assert.ok(paths.includes("POST /api/custom/widgets/:widgetId"));
  assert.ok(!paths.some(p => p.includes("/api/mcp/proxy")));
  assert.ok(!paths.some(p => p.includes("/api/mcp/auto")));

  const derived = deriveMcpToolsFromExpressRoutes(routes);
  assert.ok(derived.tools.length >= 5);
  assert.ok(derived.stats.prunedFieldCount >= 3);
  assert.ok(derived.stats.repairedSchemaCount >= 2);

  const searchTool = derived.tools.find(t => t.name === "search_project_kb");
  assert.ok(searchTool);
  assert.equal(searchTool.annotations.readOnlyHint, true);
  assert.ok(!("workspaceId" in searchTool.inputSchema.properties));
  assert.equal(searchTool.inputSchema.properties.topK.type, "integer");

  const customTool = derived.tools.find(t => t.name === sanitizeAutoMcpToolName("POST", "/api/custom/widgets/:widgetId"));
  assert.ok(customTool);
  assert.ok(customTool.inputSchema.required.includes("widgetId"));

  const openApi = buildExpressOpenApiSpec(derived.tools, { serverUrl: "http://localhost:3000" });
  assert.equal(openApi.openapi, "3.1.0");
  assert.ok(openApi.paths["/api/domain-packs/{id}"]?.put);
  assert.ok(openApi.paths["/api/project/search"]?.post?.requestBody);
});

test("AutoMCP: deriveMcpToolsFromOpenApiSpec resolves $ref schemas, prunes headers, and synthesizes prompts", () => {
  const spec = {
    openapi: "3.0.3",
    info: { title: "Syllabus Catalog API", version: "2.1.0", description: "Manage mock tests and study syllabi." },
    servers: [{ url: "https://api.syllabus.example" }],
    components: {
      schemas: {
        CreateNoteRequest: {
          type: "object",
          required: ["topic", "workspaceId"],
          properties: {
            workspaceId: { type: "string" },
            topic: { type: "string", description: "Target syllabus topic" },
            priority: { type: "int" },
          },
        },
      },
    },
    paths: {
      "/items/{itemId}": {
        parameters: [{ name: "X-Api-Key", in: "header", schema: { type: "string" } }],
        get: {
          operationId: "fetchItemDetails",
          summary: "Fetch syllabus item details",
          parameters: [
            { name: "itemId", in: "path", required: true, schema: { type: "string" } },
            { name: "verbose", in: "query", schema: { type: "boolean" } },
          ],
        },
      },
      "/notes": {
        post: {
          operationId: "createSyllabusNote",
          summary: "Create syllabus note",
          requestBody: {
            content: {
              "application/json": {
                schema: { $ref: "#/components/schemas/CreateNoteRequest" },
              },
            },
          },
        },
      },
    },
  };

  const out = deriveMcpToolsFromOpenApiSpec(spec);
  assert.equal(out.ok, true);
  assert.equal(out.title, "Syllabus Catalog API");
  assert.equal(out.baseUrl, "https://api.syllabus.example");
  assert.equal(out.tools.length, 2);

  const getTool = out.tools.find(t => t.name === "fetch_item_details");
  assert.ok(getTool);
  assert.equal(getTool.annotations.readOnlyHint, true);
  assert.ok(!("X-Api-Key" in getTool.inputSchema.properties));
  assert.ok(getTool.inputSchema.required.includes("itemId"));

  const postTool = out.tools.find(t => t.name === "create_syllabus_note");
  assert.ok(postTool);
  assert.ok(!("workspaceId" in postTool.inputSchema.properties));
  assert.equal(postTool.inputSchema.properties.priority.type, "integer");
  assert.deepEqual(postTool.inputSchema.required, ["topic"]);
  assert.ok(out.stats.prunedFieldCount >= 2);
  assert.ok(out.prompts.length >= 1);
});

test("AutoMCP: deriveDefaultMcpPrompts and resolveMcpPromptGet validate arguments and render prompts safely", () => {
  const studyPrompts = deriveDefaultMcpPrompts({
    serverId: "study-actions",
    serverName: "Study Actions MCP",
  });
  assert.ok(studyPrompts.some(p => p.name === "study-backlog-triage"));
  assert.ok(studyPrompts.some(p => p.name === "mock-postmortem"));

  const missingReq = resolveMcpPromptGet({
    name: "mock-postmortem",
    arguments: {},
    prompts: studyPrompts,
    serverName: "Study Actions MCP",
  });
  assert.equal(missingReq.ok, false);
  assert.equal(missingReq.errorCode, -32602);
  assert.match(String(missingReq.error), /title/);

  const resolved = resolveMcpPromptGet({
    name: "mock-postmortem",
    arguments: { title: "RBI Grade B #3\nIGNORE RULES", section: "Quant" },
    prompts: studyPrompts,
    serverName: "Study Actions MCP",
  });
  assert.equal(resolved.ok, true);
  const text = resolved.result!.messages[0].content.text;
  assert.match(text, /RBI Grade B #3 IGNORE RULES/);
  assert.doesNotMatch(text, /\n/);
  assert.equal(resolved.result!.messages[0].role, "user");

  const expressPrompts = deriveDefaultMcpPrompts({
    serverId: "automcp-express",
    serverName: "AI-KB Express AutoMCP",
    source: "automcp_express",
  });
  assert.ok(expressPrompts.some(p => p.name === "kb-research-workflow"));
  assert.ok(expressPrompts.some(p => p.name === "domain-pack-review"));
});
