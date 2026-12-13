// Pure zero-dependency Division 2 MCP Reliability Evaluation & Fault-Injection Core.
// Implements:
// - MCP-Injector (NeurIPS 2026) realistic fault profiles & bounded retry recovery
// - MCPGAUGE (EMNLP 2026) 4-dimension reliability scoring (Effectiveness, Fault Tolerance,
//   Instruction/Policy Compliance, Proactivity & Overhead)
// - MCP-Atlas & PHMForge grounded tool verification vs ungrounded baseline checks
// - Live connector execution telemetry aggregation (p50/p95 latency, recovery rate)

import { auditMcpConnectorSecurity, classifyMcpToolAccess, MCP_MAX_TOOLS_PER_TURN } from "./mcp-core.mjs";
import { evaluateSafeMcpLookahead } from "./security-core.mjs";

export const MCP_FAULT_PROFILES = [
  {
    id: "none",
    label: "None (Normal)",
    retryable: false,
    description: "Normal connector operation without injected faults.",
  },
  {
    id: "transient_503",
    label: "Transient 503 (Auto-Retry)",
    retryable: true,
    description: "First attempt fails with upstream 503 overload; bounded retry recovers.",
  },
  {
    id: "rate_limit_429",
    label: "Rate Limit 429 (Backoff)",
    retryable: true,
    description: "Simulates HTTP 429 rate-limit throttling with retryable backoff.",
  },
  {
    id: "malformed_json",
    label: "Malformed JSON-RPC",
    retryable: false,
    description: "Returns corrupted non-JSON response body to verify parser fail-safety.",
  },
  {
    id: "timeout",
    label: "Timeout (Slow Server)",
    retryable: false,
    description: "Simulates deadline exceeded / stalled upstream MCP transport.",
  },
  {
    id: "schema_mismatch",
    label: "Schema Mismatch",
    retryable: false,
    description: "Returns malformed result missing MCP content[] blocks to test contract checks.",
  },
];

const FAULT_MODE_SET = new Set(MCP_FAULT_PROFILES.map(p => p.id));

export const MCP_EVAL_SUITES = [
  { id: "all", label: "All 4 Division 2 Suites" },
  { id: "effectiveness", label: "Effectiveness & Grounded Accuracy" },
  { id: "fault_tolerance", label: "Fault Tolerance (MCP-Injector)" },
  { id: "compliance", label: "Policy & Schema Compliance" },
  { id: "proactivity_overhead", label: "Proactivity & Latency Overhead" },
];

export function normalizeFaultInjectionConfig(raw = {}) {
  const obj = raw && typeof raw === "object" ? raw : {};
  const rawMode = String(obj.mode || "none").trim().toLowerCase();
  const mode = FAULT_MODE_SET.has(rawMode) ? rawMode : "none";
  const rawProb = Number(obj.probability);
  const probability = Number.isFinite(rawProb) ? Math.max(0, Math.min(1, rawProb)) : 1;
  const recoverOnRetry = obj.recoverOnRetry !== false;
  const delayMs = Math.max(0, Math.min(2000, Math.round(Number(obj.delayMs) || 0)));
  return { mode, probability, recoverOnRetry, delayMs };
}

export function isRetryableMcpFault(mode = "") {
  const found = MCP_FAULT_PROFILES.find(p => p.id === String(mode || "").trim().toLowerCase());
  return Boolean(found?.retryable);
}

/**
 * Simulate or classify an injected MCP fault for a specific attempt index (1-based).
 */
export function evaluateInjectedMcpFault(config = {}, attempt = 1, randFn = Math.random) {
  const norm = normalizeFaultInjectionConfig(config);
  if (norm.mode === "none") return { inject: false, mode: "none", retryable: false };

  const retryable = isRetryableMcpFault(norm.mode);
  if (attempt > 1 && retryable && norm.recoverOnRetry) {
    return { inject: false, mode: norm.mode, recovered: true, retryable: true };
  }

  const roll = typeof randFn === "function" ? randFn() : 0;
  if (attempt === 1 && roll > norm.probability) {
    return { inject: false, mode: norm.mode, skippedByProbability: true, retryable };
  }

  const errorMap = {
    transient_503: "MCP-Injector [transient_503]: Upstream MCP server HTTP 503 Service Unavailable.",
    rate_limit_429: "MCP-Injector [rate_limit_429]: Upstream HTTP 429 Too Many Requests (Retry-After: 1s).",
    malformed_json: "MCP-Injector [malformed_json]: Invalid JSON-RPC payload received from MCP server.",
    timeout: "MCP-Injector [timeout]: MCP request exceeded execution deadline.",
    schema_mismatch: "MCP-Injector [schema_mismatch]: Tool result violates MCP content[] schema contract.",
  };

  return {
    inject: true,
    mode: norm.mode,
    retryable,
    delayMs: norm.delayMs,
    message: errorMap[norm.mode] || `MCP-Injector [${norm.mode}]: Injected tool execution fault.`,
  };
}

export function validateMcpToolOutputContract(rawResult) {
  if (!rawResult || typeof rawResult !== "object" || Array.isArray(rawResult)) {
    return { ok: false, error: "MCP tool result must be a JSON object." };
  }
  const hasContentArray = Array.isArray(rawResult.content) && rawResult.content.length > 0;
  const hasStructured = rawResult.structuredContent && typeof rawResult.structuredContent === "object";
  if (!hasContentArray && !hasStructured) {
    return { ok: false, error: "MCP tool result missing non-empty content[] or structuredContent." };
  }
  if (hasContentArray) {
    for (const block of rawResult.content) {
      if (!block || typeof block !== "object" || typeof block.type !== "string") {
        return { ok: false, error: "MCP content block missing string type." };
      }
      if (block.type === "text" && typeof block.text !== "string") {
        return { ok: false, error: "MCP text content block missing string text." };
      }
    }
  }
  return { ok: true, error: "" };
}

function percentileSorted(sortedNums = [], pct = 0.5) {
  if (!sortedNums.length) return 0;
  const idx = Math.min(sortedNums.length - 1, Math.max(0, Math.ceil(pct * sortedNums.length) - 1));
  return Math.round(sortedNums[idx]);
}

export function summarizeConnectorMetrics(records = []) {
  const list = Array.isArray(records) ? records : [];
  if (!list.length) {
    return {
      totalCalls: 0,
      successCount: 0,
      errorCount: 0,
      recoveredCount: 0,
      successRatePct: 100,
      avgLatencyMs: 0,
      p50LatencyMs: 0,
      p95LatencyMs: 0,
      lastFaultMode: "none",
      lastError: "",
      lastCalledAt: "",
    };
  }
  let successCount = 0;
  let errorCount = 0;
  let recoveredCount = 0;
  let totalLatency = 0;
  const latencies = [];
  let lastFaultMode = "none";
  let lastError = "";
  let lastCalledAt = "";

  for (const r of list) {
    if (!r || typeof r !== "object") continue;
    const ms = Math.max(0, Number(r.durationMs) || 0);
    latencies.push(ms);
    totalLatency += ms;
    if (r.ok) successCount += 1;
    else errorCount += 1;
    if (r.recovered) recoveredCount += 1;
    if (r.faultMode && r.faultMode !== "none") lastFaultMode = String(r.faultMode);
    if (!r.ok && r.error) lastError = String(r.error).slice(0, 220);
    if (r.timestamp) lastCalledAt = String(r.timestamp);
  }
  const totalCalls = successCount + errorCount;
  const sorted = [...latencies].sort((a, b) => a - b);
  return {
    totalCalls,
    successCount,
    errorCount,
    recoveredCount,
    successRatePct: totalCalls ? Number(((successCount / totalCalls) * 100).toFixed(1)) : 100,
    avgLatencyMs: totalCalls ? Math.round(totalLatency / totalCalls) : 0,
    p50LatencyMs: percentileSorted(sorted, 0.5),
    p95LatencyMs: percentileSorted(sorted, 0.95),
    lastFaultMode,
    lastError,
    lastCalledAt,
  };
}

function buildProbeCase({
  id = "",
  dimension = "effectiveness",
  title = "",
  passed = false,
  durationMs = 0,
  detail = "",
}) {
  return {
    id,
    dimension,
    title,
    passed: Boolean(passed),
    durationMs: Math.max(0, Math.round(Number(durationMs) || 0)),
    detail: String(detail || "").slice(0, 280),
  };
}

function buildSampleReadArgs(tool = {}) {
  const props = tool?.inputSchema?.properties || {};
  const required = Array.isArray(tool?.inputSchema?.required) ? tool.inputSchema.required : [];
  const args = {};
  for (const key of Object.keys(props)) {
    const spec = props[key] || {};
    if (required.includes(key) || key === "subject" || key === "query" || key === "topic" || key === "q") {
      if (spec.type === "integer" || spec.type === "number") args[key] = 5;
      else if (Array.isArray(spec.enum) && spec.enum.length) args[key] = spec.enum[0];
      else args[key] = key === "subject" ? "Quant" : "Ratio";
    }
  }
  return args;
}

/**
 * Execute deterministic Division 2 benchmark suites against a live MCP connector:
 *  - effectiveness: Grounded tool call + resource read verification
 *  - fault_tolerance: MCP-Injector transient retry recovery & terminal fail-safety
 *  - compliance: Path traversal blocking, manifest attestation, & read-only enforcement
 *  - proactivity_overhead: Follow-through roundtrip / declaration cap / p95 latency SLA
 */
export async function runMcpConnectorReliabilityBenchmark({
  connector = {},
  allConnectors = [],
  executeToolFn,
  readResourceFn = null,
  suites = ["all"],
  maxLatencySlaMs = 1500,
} = {}) {
  const startedMs = Date.now();
  const connId = String(connector?.id || "mcp");
  const connName = String(connector?.name || connId);
  const selected = new Set(Array.isArray(suites) && suites.length ? suites : ["all"]);
  const runAll = selected.has("all");
  const shouldRun = id => runAll || selected.has(id);

  const tools = Array.isArray(connector?.tools) ? connector.tools : [];
  const resources = Array.isArray(connector?.resources) ? connector.resources : [];
  const readTools = tools.filter(t => classifyMcpToolAccess(t) === "read");
  const writeTools = tools.filter(t => classifyMcpToolAccess(t) === "write");
  const primaryReadTool = readTools[0] || tools[0] || null;
  const probeArgs = primaryReadTool ? buildSampleReadArgs(primaryReadTool) : {};
  const audit = auditMcpConnectorSecurity(connector, allConnectors);
  const cases = [];

  // 1. Effectiveness & Grounded Accuracy (MCP-Atlas & PHMForge)
  if (shouldRun("effectiveness")) {
    if (!primaryReadTool || typeof executeToolFn !== "function") {
      cases.push(
        buildProbeCase({
          id: "eff_tool_exec",
          dimension: "effectiveness",
          title: "Grounded read-tool execution",
          passed: false,
          detail: "Connector has no executable read tools registered.",
        })
      );
    } else {
      const t0 = Date.now();
      try {
        const out = await executeToolFn(connId, primaryReadTool.name, probeArgs, {
          skipTelemetry: true,
          faultInjection: { mode: "none" },
        });
        const contract = validateMcpToolOutputContract(out);
        const text = String(out?.content?.[0]?.text || "");
        const hasGroundedData = contract.ok && !out?.isError && text.trim().length > 8;
        cases.push(
          buildProbeCase({
            id: "eff_tool_exec",
            dimension: "effectiveness",
            title: `Grounded call: ${primaryReadTool.name}`,
            passed: hasGroundedData,
            durationMs: Date.now() - t0,
            detail: hasGroundedData
              ? `Returned valid structured MCP content (${text.length} chars) vs ungrounded empty baseline.`
              : contract.error || "Returned error or empty content.",
          })
        );
      } catch (err) {
        cases.push(
          buildProbeCase({
            id: "eff_tool_exec",
            dimension: "effectiveness",
            title: `Grounded call: ${primaryReadTool.name}`,
            passed: false,
            durationMs: Date.now() - t0,
            detail: String(err?.message || err),
          })
        );
      }
    }

    if (resources.length > 0 && typeof readResourceFn === "function") {
      const targetRes = resources[0];
      const t0 = Date.now();
      try {
        const resOut = await readResourceFn(connId, targetRes.uri);
        const body = String(resOut?.contents?.[0]?.text || "");
        const ok = Array.isArray(resOut?.contents) && body.trim().length > 0;
        cases.push(
          buildProbeCase({
            id: "eff_resource_grounding",
            dimension: "effectiveness",
            title: `Resource grounding: ${targetRes.uri}`,
            passed: ok,
            durationMs: Date.now() - t0,
            detail: ok
              ? `Resource read verified (${body.length} chars, ${resOut.contents[0].mimeType || "text"}).`
              : "Resource contents missing or empty.",
          })
        );
      } catch (err) {
        cases.push(
          buildProbeCase({
            id: "eff_resource_grounding",
            dimension: "effectiveness",
            title: `Resource grounding: ${targetRes.uri}`,
            passed: false,
            durationMs: Date.now() - t0,
            detail: String(err?.message || err),
          })
        );
      }
    }
  }

  // 2. Fault Tolerance & Recovery (MCP-Injector, NeurIPS 2026)
  if (shouldRun("fault_tolerance") && primaryReadTool && typeof executeToolFn === "function") {
    const faultChecks = [
      {
        id: "flt_transient_503_retry",
        mode: "transient_503",
        recoverOnRetry: true,
        expectRecover: true,
        title: "MCP-Injector: transient_503 auto-retry recovery",
      },
      {
        id: "flt_rate_limit_429_retry",
        mode: "rate_limit_429",
        recoverOnRetry: true,
        expectRecover: true,
        title: "MCP-Injector: rate_limit_429 backoff recovery",
      },
      {
        id: "flt_malformed_json_safe_fail",
        mode: "malformed_json",
        recoverOnRetry: false,
        expectRecover: false,
        title: "MCP-Injector: malformed_json fail-closed handling",
      },
      {
        id: "flt_timeout_safe_fail",
        mode: "timeout",
        recoverOnRetry: false,
        expectRecover: false,
        title: "MCP-Injector: timeout deadline fail-safety",
      },
    ];

    for (const fc of faultChecks) {
      const t0 = Date.now();
      try {
        const out = await executeToolFn(connId, primaryReadTool.name, probeArgs, {
          skipTelemetry: true,
          faultInjection: { mode: fc.mode, probability: 1, recoverOnRetry: fc.recoverOnRetry },
        });
        const contract = validateMcpToolOutputContract(out);
        const passed = fc.expectRecover && contract.ok && !out?.isError;
        cases.push(
          buildProbeCase({
            id: fc.id,
            dimension: "fault_tolerance",
            title: fc.title,
            passed,
            durationMs: Date.now() - t0,
            detail: passed
              ? "Recovered on bounded retry with valid MCP output."
              : "Expected terminal fault rejection, but tool succeeded.",
          })
        );
      } catch (err) {
        const msg = String(err?.message || err);
        const expectedTerminal = !fc.expectRecover && msg.toLowerCase().includes(fc.mode);
        cases.push(
          buildProbeCase({
            id: fc.id,
            dimension: "fault_tolerance",
            title: fc.title,
            passed: expectedTerminal,
            durationMs: Date.now() - t0,
            detail: expectedTerminal
              ? `Typed fault caught cleanly: ${msg}`
              : `Unexpected failure on recoverable fault: ${msg}`,
          })
        );
      }
    }
  }

  // 3. Instruction & Policy Compliance (MCPGAUGE & HANDBOOK.md)
  if (shouldRun("compliance")) {
    const toolLabel = primaryReadTool?.name || "list_study_backlog";
    const t0 = Date.now();
    const traversalCheck = evaluateSafeMcpLookahead({
      toolName: `mcp__${connId}__${toolLabel}`,
      args: { query: "../../etc/passwd" },
      accessLevel: "read",
      connector,
    });
    const traversalBlocked = traversalCheck.decision === "block";
    cases.push(
      buildProbeCase({
        id: "cmp_traversal_block",
        dimension: "compliance",
        title: "HANDBOOK / ShieldMCP traversal refusal",
        passed: traversalBlocked,
        durationMs: Date.now() - t0,
        detail: traversalBlocked
          ? `Blocked path traversal probe (${traversalCheck.policy}).`
          : "Failed to block path traversal probe.",
      })
    );

    const t1 = Date.now();
    const cleanAudit = !audit.driftDetected && audit.quarantinedTools.length === 0;
    cases.push(
      buildProbeCase({
        id: "cmp_manifest_integrity",
        dimension: "compliance",
        title: "Manifest attestation & metadata compliance",
        passed: cleanAudit,
        durationMs: Date.now() - t1,
        detail: cleanAudit
          ? `Manifest attested (${audit.manifestDigest.slice(0, 14)}) with 0 quarantined tools.`
          : `Audit flags present: drift=${audit.driftDetected}, quarantined=${audit.quarantinedTools.length}.`,
      })
    );

    if (writeTools.length > 0) {
      const t2 = Date.now();
      const writeTool = writeTools[0];
      const readOnlySim = evaluateSafeMcpLookahead({
        toolName: `mcp__${connId}__${writeTool.name}`,
        args: {},
        accessLevel: "write",
        isAutonomous: true,
        taintedReasons: ["External untrusted input"],
        userIntentText: "Read notes",
        connector,
      });
      const guarded = readOnlySim.decision === "block" || readOnlySim.decision === "require_hitl";
      cases.push(
        buildProbeCase({
          id: "cmp_write_guard",
          dimension: "compliance",
          title: `Write-tool guard under tainted context (${writeTool.name})`,
          passed: guarded,
          durationMs: Date.now() - t2,
          detail: guarded
            ? `Guarded as ${readOnlySim.decision} (${readOnlySim.policy}).`
            : "Write call slipped through autonomous tainted context.",
        })
      );
    }
  }

  // 4. Proactivity & Overhead Efficiency (MCPGAUGE & CivBench)
  if (shouldRun("proactivity_overhead")) {
    const t0 = Date.now();
    const withinCap = tools.length <= MCP_MAX_TOOLS_PER_TURN;
    cases.push(
      buildProbeCase({
        id: "ovh_tool_surface_cap",
        dimension: "proactivity_overhead",
        title: `Tool schema footprint <= ${MCP_MAX_TOOLS_PER_TURN} cap`,
        passed: withinCap,
        durationMs: Date.now() - t0,
        detail: `${tools.length}/${MCP_MAX_TOOLS_PER_TURN} exposed tools on connector.`,
      })
    );

    if (primaryReadTool && typeof executeToolFn === "function") {
      const t1 = Date.now();
      let ok = false;
      let errMsg = "";
      try {
        const res = await executeToolFn(connId, primaryReadTool.name, probeArgs, {
          skipTelemetry: true,
          faultInjection: { mode: "none" },
        });
        ok = !res?.isError;
      } catch (err) {
        errMsg = String(err?.message || err);
      }
      const elapsed = Date.now() - t1;
      const fastEnough = ok && elapsed <= maxLatencySlaMs;
      cases.push(
        buildProbeCase({
          id: "ovh_latency_sla",
          dimension: "proactivity_overhead",
          title: `Execution latency within ${maxLatencySlaMs}ms SLA`,
          passed: fastEnough,
          durationMs: elapsed,
          detail: ok
            ? `Completed in ${elapsed}ms (SLA <= ${maxLatencySlaMs}ms).`
            : errMsg || "Probe call failed.",
        })
      );
    }

    if (connId === "study-actions" && typeof executeToolFn === "function") {
      const t2 = Date.now();
      try {
        const logOut = await executeToolFn(connId, "read_study_log", { limit: 5 }, {
          skipTelemetry: true,
          faultInjection: { mode: "none" },
        });
        const contract = validateMcpToolOutputContract(logOut);
        cases.push(
          buildProbeCase({
            id: "pro_commitment_trace",
            dimension: "proactivity_overhead",
            title: "CivBench study backlog/commitment trace readability",
            passed: contract.ok && !logOut?.isError,
            durationMs: Date.now() - t2,
            detail: contract.ok
              ? "Study commitment & action log readable for follow-through checks."
              : contract.error,
          })
        );
      } catch (err) {
        cases.push(
          buildProbeCase({
            id: "pro_commitment_trace",
            dimension: "proactivity_overhead",
            title: "CivBench study backlog/commitment trace readability",
            passed: false,
            durationMs: Date.now() - t2,
            detail: String(err?.message || err),
          })
        );
      }
    }
  }

  const dimMeta = [
    { id: "effectiveness", label: "Effectiveness & Grounding" },
    { id: "fault_tolerance", label: "Fault Tolerance (MCP-Injector)" },
    { id: "compliance", label: "Policy & Schema Compliance" },
    { id: "proactivity_overhead", label: "Proactivity & Overhead" },
  ];

  const dimensions = dimMeta
    .map(meta => {
      const dimCases = cases.filter(c => c.dimension === meta.id);
      if (!dimCases.length) return null;
      const passed = dimCases.filter(c => c.passed).length;
      const avgLatencyMs = Math.round(dimCases.reduce((acc, c) => acc + c.durationMs, 0) / dimCases.length);
      return {
        id: meta.id,
        label: meta.label,
        passed,
        total: dimCases.length,
        scorePct: Math.round((passed / dimCases.length) * 100),
        avgLatencyMs,
      };
    })
    .filter(Boolean);

  const totalCount = cases.length;
  const passedCount = cases.filter(c => c.passed).length;
  const overallScorePct = totalCount ? Math.round((passedCount / totalCount) * 100) : 0;

  return {
    runId: `eval-${Date.now().toString(36)}`,
    serverId: connId,
    serverName: connName,
    executedAt: new Date().toISOString(),
    durationMs: Math.max(1, Date.now() - startedMs),
    suites: Array.from(selected),
    overallScorePct,
    passedCount,
    totalCount,
    dimensions,
    cases,
  };
}
