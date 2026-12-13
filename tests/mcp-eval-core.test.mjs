import test from "node:test";
import assert from "node:assert/strict";
import {
  MCP_FAULT_PROFILES,
  MCP_EVAL_SUITES,
  normalizeFaultInjectionConfig,
  isRetryableMcpFault,
  evaluateInjectedMcpFault,
  validateMcpToolOutputContract,
  summarizeConnectorMetrics,
  runMcpConnectorReliabilityBenchmark,
} from "../web/lib/mcp-eval-core.mjs";

test("mcp-eval-core: fault profile normalization, retryability, and MCP-Injector verdict evaluation", () => {
  assert.ok(MCP_FAULT_PROFILES.some(p => p.id === "transient_503" && p.retryable));
  assert.ok(MCP_FAULT_PROFILES.some(p => p.id === "malformed_json" && !p.retryable));
  assert.equal(MCP_EVAL_SUITES.length, 5);

  const norm = normalizeFaultInjectionConfig({ mode: "TRANSIENT_503", probability: 2.5, delayMs: 9999 });
  assert.equal(norm.mode, "transient_503");
  assert.equal(norm.probability, 1);
  assert.equal(norm.delayMs, 2000);

  const fallback = normalizeFaultInjectionConfig({ mode: "unknown_bogus_mode" });
  assert.equal(fallback.mode, "none");

  assert.equal(isRetryableMcpFault("transient_503"), true);
  assert.equal(isRetryableMcpFault("rate_limit_429"), true);
  assert.equal(isRetryableMcpFault("timeout"), false);

  // Attempt 1 injects transient_503; Attempt 2 recovers when recoverOnRetry is true
  const f1 = evaluateInjectedMcpFault({ mode: "transient_503", probability: 1, recoverOnRetry: true }, 1, () => 0);
  assert.equal(f1.inject, true);
  assert.equal(f1.retryable, true);
  const f2 = evaluateInjectedMcpFault({ mode: "transient_503", probability: 1, recoverOnRetry: true }, 2, () => 0);
  assert.equal(f2.inject, false);
  assert.equal(f2.recovered, true);

  // Non-retryable malformed_json injects even on attempt 2 if invoked
  const m1 = evaluateInjectedMcpFault({ mode: "malformed_json", probability: 1, recoverOnRetry: true }, 1, () => 0);
  assert.equal(m1.inject, true);
  assert.equal(m1.retryable, false);
});

test("mcp-eval-core: validates MCP tool output contracts and summarizes connector latency percentiles", () => {
  assert.equal(validateMcpToolOutputContract({ content: [{ type: "text", text: "OK" }] }).ok, true);
  assert.equal(validateMcpToolOutputContract({ structuredContent: { count: 2 } }).ok, true);
  assert.equal(validateMcpToolOutputContract({ content: [] }).ok, false);
  assert.equal(validateMcpToolOutputContract(null).ok, false);

  const emptyMetrics = summarizeConnectorMetrics([]);
  assert.equal(emptyMetrics.totalCalls, 0);
  assert.equal(emptyMetrics.successRatePct, 100);

  const summary = summarizeConnectorMetrics([
    { timestamp: "2026-12-12T10:00:00Z", toolName: "a", durationMs: 10, ok: true, recovered: false, faultMode: "none" },
    { timestamp: "2026-12-12T10:00:01Z", toolName: "a", durationMs: 25, ok: true, recovered: true, faultMode: "transient_503" },
    { timestamp: "2026-12-12T10:00:02Z", toolName: "a", durationMs: 40, ok: true, recovered: false, faultMode: "none" },
    { timestamp: "2026-12-12T10:00:03Z", toolName: "a", durationMs: 100, ok: false, recovered: false, faultMode: "timeout", error: "Timeout" },
  ]);
  assert.equal(summary.totalCalls, 4);
  assert.equal(summary.successCount, 3);
  assert.equal(summary.errorCount, 1);
  assert.equal(summary.recoveredCount, 1);
  assert.equal(summary.successRatePct, 75);
  assert.equal(summary.p50LatencyMs, 25);
  assert.equal(summary.p95LatencyMs, 100);
  assert.equal(summary.lastFaultMode, "timeout");
});

test("mcp-eval-core: runs full 4-dimension reliability benchmark cleanly with simulated fault injector", async () => {
  const conn = {
    id: "study-actions",
    name: "Study Actions MCP",
    transport: "builtin",
    builtIn: true,
    tools: [
      {
        name: "list_study_backlog",
        description: "List SBI PO backlog.",
        annotations: { readOnlyHint: true },
        inputSchema: { type: "object", properties: { subject: { type: "string" } } },
      },
      {
        name: "read_study_log",
        description: "Read study log.",
        annotations: { readOnlyHint: true },
        inputSchema: { type: "object", properties: { limit: { type: "integer" } } },
      },
      {
        name: "log_study_action",
        description: "Log action.",
        annotations: { readOnlyHint: false },
        inputSchema: { type: "object", properties: { action: { type: "string" } } },
      },
    ],
    resources: [{ uri: "study://weak-radar", name: "Weak Radar", mimeType: "text/markdown" }],
  };

  const mockExecute = async (_srv, _tool, _args, opts = {}) => {
    const mode = opts?.faultInjection?.mode || "none";
    const recover = opts?.faultInjection?.recoverOnRetry !== false;
    if (mode === "malformed_json") throw new Error("MCP-Injector [malformed_json]: Invalid payload");
    if (mode === "timeout") throw new Error("MCP-Injector [timeout]: Request timed out");
    if ((mode === "transient_503" || mode === "rate_limit_429") && !recover) {
      throw new Error(`MCP-Injector [${mode}]: failed`);
    }
    return { content: [{ type: "text", text: JSON.stringify({ ok: true, studyActionsCount: 2 }) }] };
  };

  const mockReadResource = async (_srv, uri) => ({
    contents: [{ uri, mimeType: "text/markdown", text: "# Weak Radar\n- Ratio DI" }],
  });

  const report = await runMcpConnectorReliabilityBenchmark({
    connector: conn,
    allConnectors: [conn],
    executeToolFn: mockExecute,
    readResourceFn: mockReadResource,
    suites: ["all"],
  });

  assert.equal(report.overallScorePct, 100);
  assert.equal(report.passedCount, report.totalCount);
  assert.equal(report.dimensions.length, 4);
  assert.ok(report.cases.some(c => c.id === "flt_transient_503_retry" && c.passed));
  assert.ok(report.cases.some(c => c.id === "cmp_traversal_block" && c.passed));
  assert.ok(report.cases.some(c => c.id === "pro_commitment_trace" && c.passed));
});
