import test from "node:test";
import assert from "node:assert/strict";
import { buildMcpGeminiToolDeclarations } from "../web/lib/mcp-core.mjs";
import {
  MCP_INTERFACE_PROFILES,
  normalizeInterfaceDesignConfig,
  auditMcpToolDesignSmells,
  augmentMcpToolDefinition,
  selectMcpGraniteToolSubset,
  analyzeMcpInterfaceDesign,
} from "../web/lib/mcp-design-core.mjs";

test("mcp-design-core: detects ACM TOSEM tool smells, parameter gaps, and sibling overlap", () => {
  const smelly = {
    name: "get_note",
    description: "Stuff.",
    annotations: { readOnlyHint: true },
    inputSchema: {
      type: "object",
      properties: {
        topic: { type: "string" },
        limit: { type: "integer" },
      },
    },
  };
  const sibling = {
    name: "read_note",
    description: "Read saved notes by topic and limit.",
    annotations: { readOnlyHint: true },
    inputSchema: {
      type: "object",
      properties: {
        topic: { type: "string", description: "Topic filter" },
        limit: { type: "integer", description: "Max rows (default 10)" },
      },
    },
  };

  const audit = auditMcpToolDesignSmells(smelly, [smelly, sibling]);
  const codes = new Set(audit.smells.map(s => s.code));
  assert.ok(codes.has("vague_or_short_description"));
  assert.ok(codes.has("missing_purpose_verb"));
  assert.ok(codes.has("missing_examples"));
  assert.ok(codes.has("missing_constraints"));
  assert.ok(codes.has("undocumented_parameters"));
  assert.ok(codes.has("sibling_schema_overlap"));
  assert.equal(audit.paramCount, 2);
  assert.equal(audit.documentedParamCount, 0);
  assert.equal(audit.geminiSchemaOk, true);
  assert.ok(audit.schemaRichnessPct < 70);
});

test("mcp-design-core: augmentMcpToolDefinition fixes missing examples, constraints, and param docs", () => {
  const raw = {
    name: "log_mock_score",
    description: "Save a mock score entry",
    annotations: { readOnlyHint: false },
    inputSchema: {
      type: "object",
      properties: {
        section: { type: "string", enum: ["Quant", "English"] },
        score: { type: "number" },
      },
      required: ["section", "score"],
    },
  };
  const pre = auditMcpToolDesignSmells(raw, []);
  const aug = augmentMcpToolDefinition(raw, { name: "Study Actions MCP" });
  assert.match(aug.augmentedDescription, /Constraints:/i);
  assert.match(aug.augmentedDescription, /Example:/i);
  assert.ok(aug.augmentedInputSchema.properties.score.description.length >= 6);
  assert.ok(aug.remainingSmellCount < pre.smellCount);
  assert.ok(aug.postSchemaRichnessPct >= pre.schemaRichnessPct);
  assert.ok(aug.postDescriptionScorePct > pre.descriptionScorePct);
});

test("mcp-design-core: MCP-GRANITE compact 4-tool selection & buildMcpGeminiToolDeclarations interface scoping", () => {
  assert.equal(MCP_INTERFACE_PROFILES.length, 3);
  const norm = normalizeInterfaceDesignConfig({ interfaceProfile: "COMPACT_4TOOL", augmentDescriptions: true });
  assert.equal(norm.interfaceProfile, "compact_4tool");
  assert.equal(norm.augmentDescriptions, true);

  const tools = [
    { name: "list_a", description: "List A backlog items cleanly.", annotations: { readOnlyHint: true }, inputSchema: { type: "object", properties: { q: { type: "string", description: "Filter query" } } } },
    { name: "read_b", description: "Read B notes cleanly.", annotations: { readOnlyHint: true }, inputSchema: { type: "object", properties: { q: { type: "string", description: "Topic" } } } },
    { name: "search_c", description: "Search C items cleanly.", annotations: { readOnlyHint: true }, inputSchema: { type: "object", properties: { q: { type: "string", description: "Query" } } } },
    { name: "fetch_d", description: "Fetch D items.", annotations: { readOnlyHint: true }, inputSchema: { type: "object", properties: {} } },
    { name: "create_e", description: "Create E item", annotations: { readOnlyHint: false }, inputSchema: { type: "object", properties: { title: { type: "string" } }, required: ["title"] } },
    { name: "update_f", description: "Update F item", annotations: { readOnlyHint: false }, inputSchema: { type: "object", properties: { id: { type: "string" } }, required: ["id"] } },
    { name: "delete_g", description: "Delete G item", annotations: { readOnlyHint: false }, inputSchema: { type: "object", properties: { id: { type: "string" } }, required: ["id"] } },
  ];

  const compactNames = selectMcpGraniteToolSubset(tools, { targetCount: 4 });
  assert.equal(compactNames.length, 4);
  assert.ok(compactNames.some(n => n.startsWith("create_") || n.startsWith("update_") || n.startsWith("delete_")));

  const conn = {
    id: "study-actions",
    name: "Study Actions MCP",
    transport: "builtin",
    builtIn: true,
    enabled: true,
    interfaceDesign: { interfaceProfile: "compact_4tool", augmentDescriptions: true, pinnedTools: [] },
    tools,
    resources: [{ uri: "study://weak-radar", name: "Weak Radar", mimeType: "text/markdown" }],
  };

  const designAudit = analyzeMcpInterfaceDesign(conn, [conn]);
  assert.equal(designAudit.granularity.toolCount, 7);
  assert.equal(designAudit.granularity.activeToolCount, 4);
  assert.equal(designAudit.granularity.tierId, "moderately_broad");
  assert.ok(designAudit.tokenBudget.effectiveTokens < designAudit.tokenBudget.rawTokens);
  assert.equal(designAudit.protocolCapabilities.supportsResources, true);

  const bundle = buildMcpGeminiToolDeclarations([conn], "worker");
  assert.equal(bundle.declarations.length, 4);
  assert.ok(bundle.declarations.every(d => /Constraints:|Example:/i.test(d.description)));

  const roConn = { ...conn, interfaceDesign: { interfaceProfile: "read_only", augmentDescriptions: false } };
  const roBundle = buildMcpGeminiToolDeclarations([roConn], "worker");
  assert.equal(roBundle.declarations.length, 4);
  assert.ok(roBundle.declarations.every(d => !d.description.includes("[WRITE")));
});
