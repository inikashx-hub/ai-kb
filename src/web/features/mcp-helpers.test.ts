import test from "node:test";
import assert from "node:assert/strict";
import {
  buildToolArgsTemplate,
  formatGuardPresetPayload,
  normalizeMcpSubTab,
  parseJsonArgsInput,
  resolveMarketplaceConnectStrategy,
  summarizeMcpWorkspaceMetrics,
} from "./mcp-helpers.js";

test("normalizeMcpSubTab maps canonical and alias sub-tab names", () => {
  assert.equal(normalizeMcpSubTab("marketplace"), "marketplace");
  assert.equal(normalizeMcpSubTab("connectors"), "marketplace");
  assert.equal(normalizeMcpSubTab("tools"), "playground");
  assert.equal(normalizeMcpSubTab("resources"), "playground");
  assert.equal(normalizeMcpSubTab("lineage"), "security");
  assert.equal(normalizeMcpSubTab("tasks"), "pool");
  assert.equal(normalizeMcpSubTab("reliability"), "benchmarks");
  assert.equal(normalizeMcpSubTab("routing"), "design");
  assert.equal(normalizeMcpSubTab("unknown"), "marketplace");
});

test("resolveMarketplaceConnectStrategy fixes GitHub curated OAuth routing despite endpoint field", () => {
  // GitHub in MCP_MARKETPLACE_CATALOG defines both endpoint and oauthMode: 'curated'
  const githubCuratedConfigured = resolveMarketplaceConnectStrategy({
    id: "github",
    providerId: "github",
    curated: true,
    oauthConfigured: true,
    oauthMode: "curated",
    endpoint: "https://api.githubcopilot.com/mcp/",
  });
  assert.deepEqual(githubCuratedConfigured, {
    kind: "curated_oauth_url",
    providerId: "github",
  });

  // Curated provider without endpoint & without server OAuth client opens token drawer
  const slackUnconfigured = resolveMarketplaceConnectStrategy({
    id: "slack",
    providerId: "slack",
    curated: true,
    oauthConfigured: false,
    oauthMode: "curated",
    endpoint: "",
  });
  assert.deepEqual(slackUnconfigured, {
    kind: "open_token_drawer",
    providerId: "slack",
  });

  // Remote OAuth 2.1 DCR server (e.g. Linear or Stripe) always uses registry/connect
  const dcrRemote = resolveMarketplaceConnectStrategy({
    id: "linear",
    providerId: "linear",
    curated: true,
    oauthConfigured: false,
    oauthMode: "oauth21_dcr",
    endpoint: "https://mcp.linear.app/mcp",
  });
  assert.deepEqual(dcrRemote, {
    kind: "registry_connect",
    providerId: "linear",
  });
});

test("buildToolArgsTemplate and parseJsonArgsInput handle schemas and errors cleanly", () => {
  const tmpl = buildToolArgsTemplate({
    type: "object",
    required: ["query"],
    properties: {
      query: { type: "string" },
      limit: { type: "integer" },
      fresh: { type: "boolean" },
      mode: { type: "string", enum: ["fast", "deep"] },
    },
  });
  const parsed = parseJsonArgsInput(tmpl);
  assert.equal(parsed.ok, true);
  if (parsed.ok) {
    assert.equal(parsed.args.query, "RBI monetary policy");
    assert.equal(parsed.args.limit, 5);
    assert.equal(parsed.args.fresh, false);
    assert.equal(parsed.args.mode, "fast");
  }

  assert.deepEqual(parseJsonArgsInput("   "), { ok: true, args: {} });
  assert.equal(parseJsonArgsInput("[1, 2]").ok, false);
  assert.equal(parseJsonArgsInput("{bad json").ok, false);
});

test("formatGuardPresetPayload produces valid security guard presets", () => {
  const clean = formatGuardPresetPayload("clean", {
    inputSchema: { type: "object", properties: { subject: { type: "string" } } },
  });
  assert.equal(clean.tainted, false);
  assert.equal(parseJsonArgsInput(clean.argsText).ok, true);

  const traversal = formatGuardPresetPayload("traversal");
  assert.equal(traversal.tainted, true);
  assert.match(traversal.argsText, /\.\.\/\.\./);

  const secret = formatGuardPresetPayload("secret");
  assert.match(secret.argsText, /sk-proj-/);
});

test("summarizeMcpWorkspaceMetrics aggregates active counts, pool, and telemetry", () => {
  const summary = summarizeMcpWorkspaceMetrics(
    [
      {
        id: "study-actions",
        enabled: true,
        tools: [{ name: "a" }, { name: "b" }],
        resources: [{ uri: "study://x" }],
        security: { quarantinedTools: [] },
      },
      {
        id: "github",
        enabled: false,
        tools: [{ name: "search" }],
        resources: [],
        security: { quarantinedTools: ["danger_op"] },
      },
    ],
    { summary: { totalWarmCount: 1, totalPooledCalls: 9 } },
    {
      "study-actions": { totalCalls: 4, successRatePct: 100, avgLatencyMs: 24 },
      github: { totalCalls: 2, successRatePct: 50, avgLatencyMs: 80 },
    }
  );
  assert.deepEqual(summary, {
    totalConnectors: 2,
    enabledConnectors: 1,
    totalTools: 3,
    totalResources: 1,
    quarantinedTools: 1,
    warmSessions: 1,
    pooledCalls: 9,
    avgSuccessRatePct: 75,
    avgLatencyMs: 52,
  });
});
