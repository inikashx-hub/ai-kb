import test from "node:test";
import assert from "node:assert/strict";
import { buildMcpGeminiToolDeclarations } from "../web/lib/mcp-core.mjs";
import {
  analyzeMcpEcosystem,
  normalizeEcosystemRoutingConfig,
  retrieveMcpToolsForIntent,
} from "../web/lib/mcp-routing-core.mjs";

const MOCK_CONNECTORS = [
  {
    id: "study-actions",
    name: "Study Actions MCP",
    transport: "builtin",
    builtIn: true,
    enabled: true,
    enabledRoles: ["coordinator", "worker"],
    writePolicy: "ask",
    tools: [
      {
        name: "list_study_backlog",
        description: "List SBI PO tracker files and mistake log counts.",
        annotations: { readOnlyHint: true },
        inputSchema: { type: "object", properties: { subject: { type: "string", description: "Subject filter" } } },
      },
      {
        name: "read_study_log",
        description: "Read recorded mistakes and mock score entries from tracker.",
        annotations: { readOnlyHint: true },
        inputSchema: { type: "object", properties: { query: { type: "string", description: "Search query" } } },
      },
      {
        name: "log_mock_scorecard",
        description: "Record a verified SBI PO mock score or sectional score breakdown.",
        annotations: { readOnlyHint: false },
        inputSchema: {
          type: "object",
          properties: {
            title: { type: "string", description: "Mock title" },
            score: { type: "number", description: "Obtained marks" },
          },
          required: ["title", "score"],
        },
      },
      {
        name: "schedule_duet_checkin",
        description: "Schedule a proactive Duet study reminder check-in notification.",
        annotations: { readOnlyHint: false },
        inputSchema: { type: "object", properties: { message: { type: "string", description: "Reminder text" } }, required: ["message"] },
      },
    ],
    resources: [
      { uri: "study://mock-scores", name: "Mock Scorecards", description: "Verified SBI PO mock scores", mimeType: "text/markdown" },
      { uri: "study://weak-radar", name: "Weak Radar", description: "Mistake log & weak topics", mimeType: "text/markdown" },
    ],
  },
  {
    id: "anki-vault",
    name: "Anki Vault MCP",
    transport: "streamable_http",
    builtIn: false,
    enabled: true,
    enabledRoles: ["coordinator", "worker"],
    writePolicy: "ask",
    hasAuth: true,
    tools: [
      {
        name: "search_flashcard_decks",
        description: "Search spaced repetition flashcards and Quant formula decks.",
        annotations: { readOnlyHint: true },
        inputSchema: { type: "object", properties: { query: { type: "string", description: "Flashcard query" } } },
      },
      {
        name: "read_study_log",
        description: "Read external Anki study review history log.",
        annotations: { readOnlyHint: true },
        inputSchema: { type: "object", properties: { query: { type: "string", description: "Query" } } },
      },
    ],
    resources: [
      { uri: "anki://decks/quant", name: "Quant Formula Deck", description: "Spaced repetition deck", mimeType: "application/json" },
    ],
  },
];

test("mcp-routing-core: RAG-MCP ranks intent-relevant tools & resources across servers with token savings and side isolation", () => {
  const cfg = normalizeEcosystemRoutingConfig({ mode: "rag_mcp_adaptive", topK: 2 });
  assert.equal(cfg.mode, "rag_mcp_adaptive");
  assert.equal(cfg.topK, 2);

  const trace = retrieveMcpToolsForIntent({
    connectors: MOCK_CONNECTORS,
    query: "Review Quant mock scorecards and formula decks",
    role: "worker",
    routingConfig: cfg,
  });

  assert.equal(trace.selectedTools.length, 2);
  assert.ok(trace.prunedTools.length >= 2);
  assert.ok(trace.tokenBudget.savedTokens > 0);
  assert.ok(trace.tokenBudget.savedPct > 0);
  const selectedNames = trace.selectedTools.map(t => t.toolName);
  assert.ok(selectedNames.includes("log_mock_scorecard") || selectedNames.includes("search_flashcard_decks"));
  assert.ok(trace.matchedResources.some(r => r.uri === "study://mock-scores"));

  // /btw side thread stays strictly isolated with zero external MCP tools
  const sideTrace = retrieveMcpToolsForIntent({
    connectors: MOCK_CONNECTORS,
    query: "Quant mock scores",
    role: "side",
    routingConfig: cfg,
  });
  assert.equal(sideTrace.selectedTools.length, 0);
});

test("mcp-routing-core: analyzeMcpEcosystem detects cross-server overlap & computes delegation posture", () => {
  const eco = analyzeMcpEcosystem({
    connectors: MOCK_CONNECTORS,
    routingConfig: { mode: "delegate_specialized", topK: 4 },
    query: "Check mock scores",
    role: "coordinator",
  });

  assert.equal(eco.topology.totalConnectors, 2);
  assert.equal(eco.topology.enabledConnectors, 2);
  assert.equal(eco.topology.totalTools, 6);
  assert.equal(eco.topology.totalResources, 3);
  assert.ok(eco.topology.crossServerCollisionCount >= 1);
  assert.ok(eco.crossServerOverlaps.some(o => o.exactCollision && o.crossServer));
  assert.equal(eco.delegation.sideThreadExternalTools, 0);
  assert.equal(eco.routingPreview.selectedTools.length, 4);
});

test("mcp-core + Division 4: buildMcpGeminiToolDeclarations honors RAG-MCP Top-K and crossServerDedupe", () => {
  const pack = buildMcpGeminiToolDeclarations(MOCK_CONNECTORS, "worker", 16, {
    routingConfig: { mode: "rag_mcp_adaptive", topK: 3, crossServerDedupe: true },
    userIntentText: "Schedule study check-in notification",
  });

  assert.equal(pack.declarations.length, 3);
  assert.equal(pack.routingTrace.mode, "rag_mcp_adaptive");
  assert.equal(pack.routingTrace.selectedCount, 3);
  assert.equal(pack.routingTrace.selectedTools[0].rawName, "schedule_duet_checkin");
});
