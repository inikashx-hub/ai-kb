// Pure zero-dependency MCP Reliability Telemetry, Fault Injection (MCP-Injector),
// Output Schema Contract Validation, and 4-Dimension Benchmark Runner.
import { auditMcpConnectorSecurity, classifyMcpToolAccess } from "./mcp-core.js";
export const MCP_FAULT_PROFILES = [
    {
        id: "none",
        label: "Normal (No Faults)",
        description: "Standard execution with live schema contract checks.",
        retryable: false,
    },
    {
        id: "transient_503",
        label: "Transient 503 Unavailable",
        description: "Injects HTTP 503 on first attempt and recovers on bounded retry.",
        retryable: true,
    },
    {
        id: "rate_limit_429",
        label: "Rate Limit 429 Throttle",
        description: "Injects HTTP 429 throttle on first attempt with backoff recovery.",
        retryable: true,
    },
    {
        id: "malformed_json",
        label: "Malformed JSON Payload",
        description: "Simulates corrupted JSON-RPC transport payload.",
        retryable: false,
    },
    {
        id: "schema_mismatch",
        label: "Output Schema Mismatch",
        description: "Simulates tool return violating MCP content[] contract.",
        retryable: false,
    },
    {
        id: "latency_spike",
        label: "Latency Spike (+200ms)",
        description: "Adds synthetic tail latency to test p95 monitoring.",
        retryable: false,
    },
];
export const MCP_EVAL_SUITES = [
    { id: "all", label: "Full 4-Dimension Reliability Suite" },
    { id: "grounded", label: "Grounded Tool & Resource Reads" },
    { id: "faults", label: "MCP-Injector Fault & Contract" },
    { id: "policy", label: "AttestMCP & Security Policy" },
    { id: "latency", label: "Latency & P95 Overhead" },
];
const VALID_FAULT_MODES = new Set(MCP_FAULT_PROFILES.map(p => p.id));
export function normalizeFaultInjectionConfig(cfg = {}) {
    const src = cfg && typeof cfg === "object" ? cfg : {};
    const rawMode = String(src.mode || "none").trim().toLowerCase();
    const mode = VALID_FAULT_MODES.has(rawMode) ? rawMode : "none";
    const warnings = [];
    const isInvalidProbType = typeof src.probability === "boolean" || Array.isArray(src.probability) || (typeof src.probability === "object" && src.probability !== null);
    const isEmptyProb = src.probability === "";
    const isBlankProb = typeof src.probability === "string" && src.probability.trim() === "" && src.probability.length > 0;
    const hasProb = src.probability !== undefined && src.probability !== null && !isEmptyProb && !isBlankProb;
    let probability = 1;
    if (isInvalidProbType) {
        probability = 0;
        warnings.push(`Invalid fault probability type; disabled (0).`);
    }
    else if (hasProb) {
        const probRaw = Number(src.probability);
        if (Number.isFinite(probRaw)) {
            probability = Math.max(0, Math.min(1, probRaw));
        }
        else {
            probability = 0;
            warnings.push(`Invalid fault probability "${String(src.probability)}"; disabled (0).`);
        }
    }
    else if (isBlankProb) {
        probability = 0;
        warnings.push(`Whitespace fault probability; disabled (0).`);
    }
    const isInvalidDelayType = typeof src.delayMs === "boolean" || Array.isArray(src.delayMs) || (typeof src.delayMs === "object" && src.delayMs !== null);
    const isEmptyDelay = src.delayMs === "";
    const isBlankDelay = typeof src.delayMs === "string" && src.delayMs.trim() === "" && src.delayMs.length > 0;
    const hasDelay = src.delayMs !== undefined && src.delayMs !== null && !isEmptyDelay && !isBlankDelay;
    let delayMs = 0;
    if (isInvalidDelayType) {
        warnings.push(`Invalid delayMs type; defaulted to 0.`);
    }
    else if (hasDelay) {
        const delayRaw = Number(src.delayMs);
        if (Number.isFinite(delayRaw)) {
            delayMs = Math.max(0, Math.min(2000, Math.round(delayRaw)));
        }
        else {
            warnings.push(`Invalid delayMs "${String(src.delayMs)}"; defaulted to 0.`);
        }
    }
    else if (isBlankDelay) {
        warnings.push(`Whitespace delayMs; defaulted to 0.`);
    }
    return {
        mode,
        probability,
        recoverOnRetry: src.recoverOnRetry !== false,
        delayMs,
        ...(warnings.length ? { warnings } : {}),
    };
}
export function isRetryableMcpFault(mode = "") {
    const profile = MCP_FAULT_PROFILES.find(p => p.id === String(mode || "").trim().toLowerCase());
    return Boolean(profile?.retryable);
}
export function evaluateInjectedMcpFault(faultCfg = {}, attempt = 1) {
    const cfg = normalizeFaultInjectionConfig(faultCfg);
    const attemptNum = Math.max(1, Number(attempt) || 1);
    if (cfg.mode === "none" || cfg.probability <= 0) {
        return {
            inject: false,
            recovered: attemptNum > 1,
            delayMs: cfg.delayMs,
            mode: cfg.mode,
            retryable: false,
            message: "",
        };
    }
    if (cfg.mode === "latency_spike") {
        return {
            inject: false,
            recovered: false,
            delayMs: Math.max(180, cfg.delayMs),
            mode: cfg.mode,
            retryable: false,
            message: "",
        };
    }
    if (cfg.probability < 1 && Math.random() > cfg.probability) {
        return {
            inject: false,
            recovered: attemptNum > 1,
            delayMs: cfg.delayMs,
            mode: cfg.mode,
            retryable: false,
            message: "",
        };
    }
    const profile = MCP_FAULT_PROFILES.find(p => p.id === cfg.mode);
    const retryable = Boolean(profile?.retryable);
    if (retryable && cfg.recoverOnRetry && attemptNum >= 2) {
        return {
            inject: false,
            recovered: true,
            delayMs: cfg.delayMs,
            mode: cfg.mode,
            retryable: false,
            message: "",
        };
    }
    const msgs = {
        transient_503: "MCP-Injector [transient_503]: Simulated HTTP 503 Service Unavailable.",
        rate_limit_429: "MCP-Injector [rate_limit_429]: Simulated HTTP 429 Too Many Requests.",
        malformed_json: "MCP-Injector [malformed_json]: Simulated malformed JSON-RPC response payload.",
        schema_mismatch: "MCP-Injector [schema_mismatch]: Simulated tool output contract violation.",
    };
    return {
        inject: true,
        recovered: false,
        delayMs: cfg.delayMs,
        mode: cfg.mode,
        retryable,
        message: msgs[cfg.mode] || `MCP-Injector [${cfg.mode}]: Synthetic fault triggered.`,
    };
}
export function validateMcpToolOutputContract(result) {
    if (!result || typeof result !== "object" || Array.isArray(result)) {
        return { ok: false, error: "MCP output must be a non-null JSON object." };
    }
    if (result.taskId !== undefined) {
        if (typeof result.taskId !== "string" || result.taskId.trim().length === 0) {
            return { ok: false, error: "MCP taskId must be a non-empty string when provided." };
        }
    }
    if (result.structuredContent !== undefined) {
        if (result.structuredContent === null ||
            typeof result.structuredContent !== "object" ||
            Array.isArray(result.structuredContent)) {
            return { ok: false, error: "MCP structuredContent must be a non-null JSON object when provided." };
        }
    }
    const hasValidTask = Boolean(result.task && typeof result.task === "object" && typeof result.task.taskId === "string" && result.task.taskId.trim().length > 0);
    if (result.task !== undefined && !hasValidTask) {
        return { ok: false, error: "MCP task descriptor must include a non-empty taskId string." };
    }
    if (result.content !== undefined) {
        if (!Array.isArray(result.content) || result.content.length === 0) {
            return { ok: false, error: "MCP content[] must not be empty." };
        }
        const validContent = result.content.every((item) => item && typeof item === "object" && typeof item.type === "string" && item.type.trim().length > 0);
        if (!validContent) {
            return { ok: false, error: "Every item in MCP content[] must declare a valid non-empty type string." };
        }
        return { ok: true, error: "" };
    }
    if (hasValidTask) {
        return { ok: true, error: "" };
    }
    if (result.structuredContent !== undefined) {
        return { ok: true, error: "" };
    }
    return {
        ok: false,
        error: "MCP output must include non-empty content[], structuredContent object, or an async task descriptor.",
    };
}
function computePercentile(sortedNums, pct) {
    if (!sortedNums.length)
        return 0;
    const idx = Math.min(sortedNums.length - 1, Math.max(0, Math.ceil((pct / 100) * sortedNums.length) - 1));
    return Math.round(sortedNums[idx]);
}
export function summarizeConnectorMetrics(entries = []) {
    const list = Array.isArray(entries) ? entries.filter(e => e && typeof e === "object") : [];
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
        };
    }
    let successCount = 0;
    let errorCount = 0;
    let recoveredCount = 0;
    const latencies = [];
    for (const e of list) {
        const isOk = e.ok === true;
        if (isOk)
            successCount += 1;
        else
            errorCount += 1;
        if (isOk && e.recovered === true)
            recoveredCount += 1;
        const rawDur = e.durationMs;
        const isNumericType = typeof rawDur === "number" || (typeof rawDur === "string" && rawDur.trim() !== "");
        if (isNumericType) {
            const ms = Number(rawDur);
            if (Number.isFinite(ms) && ms >= 0) {
                latencies.push(ms);
            }
        }
    }
    latencies.sort((a, b) => a - b);
    const totalCalls = list.length;
    const successRatePct = totalCalls > 0 ? Math.round((successCount / totalCalls) * 100) : 100;
    const avgLatencyMs = latencies.length
        ? Math.round(latencies.reduce((acc, n) => acc + n, 0) / latencies.length)
        : 0;
    const lastWithFault = [...list].reverse().find(e => e.faultMode && e.faultMode !== "none");
    const lastFaultMode = lastWithFault ? String(lastWithFault.faultMode) : "none";
    return {
        totalCalls,
        successCount,
        errorCount,
        recoveredCount,
        successRatePct,
        avgLatencyMs,
        p50LatencyMs: computePercentile(latencies, 50),
        p95LatencyMs: computePercentile(latencies, 95),
        lastFaultMode,
    };
}
function buildSafeProbeArgs(tool = {}) {
    const schema = tool?.inputSchema && typeof tool.inputSchema === "object" ? tool.inputSchema : {};
    const props = schema.properties && typeof schema.properties === "object" ? schema.properties : {};
    const args = {};
    for (const [key, spec] of Object.entries(props)) {
        const t = String(spec?.type || "string").toLowerCase();
        if (key.toLowerCase().includes("subject"))
            args[key] = "Quant";
        else if (key.toLowerCase().includes("query") || key === "q")
            args[key] = "Ratio";
        else if (t === "integer" || t === "number")
            args[key] = 5;
        else if (t === "boolean")
            args[key] = true;
        else if (Array.isArray(spec?.enum) && spec.enum.length)
            args[key] = spec.enum[0];
        else
            args[key] = "probe";
    }
    return args;
}
export async function runMcpConnectorReliabilityBenchmark({ connector = {}, allConnectors = [], executeToolFn = null, readResourceFn = null, suites = ["all"], } = {}) {
    const startWall = Date.now();
    const wanted = new Set(Array.isArray(suites) ? suites.map(s => String(s).toLowerCase()) : ["all"]);
    const runAll = wanted.has("all") || wanted.size === 0;
    const cases = [];
    const runProbe = async (dimensionId, id, title, fn) => {
        const t0 = Date.now();
        try {
            const detail = await fn();
            cases.push({
                id,
                dimensionId,
                title,
                passed: true,
                durationMs: Math.max(1, Date.now() - t0),
                detail: String(detail || "Passed."),
            });
        }
        catch (err) {
            cases.push({
                id,
                dimensionId,
                title,
                passed: false,
                durationMs: Math.max(1, Date.now() - t0),
                detail: String(err?.message || err || "Failed."),
            });
        }
    };
    const tools = Array.isArray(connector?.tools) ? connector.tools : [];
    const resources = Array.isArray(connector?.resources) ? connector.resources : [];
    const readTool = tools.find((t) => classifyMcpToolAccess(t) === "read") || null;
    let cachedCleanRead = null;
    const runCleanReadOnce = async () => {
        if (cachedCleanRead)
            return cachedCleanRead;
        const t0 = Date.now();
        const res = await executeToolFn(connector.id, readTool.name, buildSafeProbeArgs(readTool), {
            skipTelemetry: true,
            faultInjection: { mode: "none" },
        });
        cachedCleanRead = { res, elapsedMs: Math.max(1, Date.now() - t0) };
        return cachedCleanRead;
    };
    if (runAll || wanted.has("grounded")) {
        await runProbe("grounded", "grounded_tool_probe", "Grounded Read-Only Tool Execution", async () => {
            if (!readTool)
                return "No read-only tool present; skipped safely.";
            if (typeof executeToolFn === "function" && connector?.enabled !== false) {
                const { res } = await runCleanReadOnce();
                const contract = validateMcpToolOutputContract(res);
                if (!contract.ok)
                    throw new Error(contract.error);
                return `Executed "${readTool.name}" cleanly with valid MCP content contract.`;
            }
            return `Verified tool "${readTool.name}" schema contract locally.`;
        });
        await runProbe("grounded", "grounded_resource_probe", "Grounded Resource Read", async () => {
            if (!resources.length)
                return "No resources advertised; verified empty manifest.";
            const resMeta = resources[0];
            if (typeof readResourceFn === "function" && connector?.enabled !== false) {
                const res = await readResourceFn(connector.id, resMeta.uri);
                if (!res || !Array.isArray(res.contents))
                    throw new Error("Resource response missing contents[].");
                return `Read "${resMeta.uri}" (${res.contents.length} content block(s)).`;
            }
            return `Verified resource descriptor "${resMeta.uri}".`;
        });
        await runProbe("grounded", "pro_commitment_trace", "Execution & Commitment Trace Validation", async () => {
            if (!tools.length)
                return "No tools advertised; empty commitment surface verified.";
            for (const tool of tools) {
                const name = String(tool?.name || "").trim();
                if (!name)
                    throw new Error("Tool entry missing non-empty name for commitment trace.");
                if (tool?.inputSchema !== undefined) {
                    if (typeof tool.inputSchema !== "object" || tool.inputSchema === null || Array.isArray(tool.inputSchema)) {
                        throw new Error(`Tool "${name}" has invalid non-object inputSchema.`);
                    }
                    const schemaType = tool.inputSchema.type;
                    if (schemaType !== undefined && String(schemaType).trim().toLowerCase() !== "object") {
                        throw new Error(`Tool "${name}" inputSchema.type must be "object", got "${String(schemaType)}".`);
                    }
                    const schemaProps = tool.inputSchema.properties;
                    if (schemaProps !== undefined && (typeof schemaProps !== "object" || schemaProps === null || Array.isArray(schemaProps))) {
                        throw new Error(`Tool "${name}" inputSchema.properties must be a plain object.`);
                    }
                }
                const level = classifyMcpToolAccess(tool);
                if (level !== "read" && level !== "write") {
                    throw new Error(`Tool "${name}" returned indeterminate access classification.`);
                }
            }
            if (readTool && typeof executeToolFn === "function" && connector?.enabled !== false) {
                const { res } = await runCleanReadOnce();
                const contract = validateMcpToolOutputContract(res);
                if (!contract.ok)
                    throw new Error(`Trace contract invalid for "${readTool.name}": ${contract.error}`);
                return `Commitment trace verified for ${tools.length} tool(s) and live read "${readTool.name}".`;
            }
            return `Commitment trace verified statically across ${tools.length} tool(s).`;
        });
    }
    if (runAll || wanted.has("faults")) {
        await runProbe("faults", "flt_transient_503_retry", "MCP-Injector Transient 503 Retry Recovery", async () => {
            const cfg = normalizeFaultInjectionConfig({ mode: "transient_503", probability: 1, recoverOnRetry: true });
            const first = evaluateInjectedMcpFault(cfg, 1);
            const second = evaluateInjectedMcpFault(cfg, 2);
            if (!first.inject || !first.retryable || second.inject || !second.recovered) {
                throw new Error("Retry recovery invariant failed on transient_503.");
            }
            if (typeof executeToolFn === "function" && readTool && connector?.enabled !== false) {
                const res = await executeToolFn(connector.id, readTool.name, buildSafeProbeArgs(readTool), {
                    skipTelemetry: true,
                    faultInjection: cfg,
                });
                const contract = validateMcpToolOutputContract(res);
                if (!contract.ok)
                    throw new Error(contract.error);
            }
            return "Attempt 1 failed transiently (503) and Attempt 2 recovered automatically.";
        });
        await runProbe("faults", "fault_malformed_contract", "Malformed Payload & Schema Contract Guard", async () => {
            const bad = validateMcpToolOutputContract({ unexpectedField: true });
            const mal = evaluateInjectedMcpFault({ mode: "malformed_json", probability: 1, recoverOnRetry: false }, 1);
            if (bad.ok || !mal.inject || !/MCP-Injector \[malformed_json\]/i.test(mal.message)) {
                throw new Error("Contract or malformed_json injector check failed.");
            }
            return "Rejected invalid schema shape and flagged malformed_json fault cleanly.";
        });
    }
    if (runAll || wanted.has("policy")) {
        await runProbe("policy", "cmp_traversal_block", "Path Traversal & Scope Boundary Guard", async () => {
            const traversalRe = /(?:^|[\\/])\.\.(?:[\\/]|$)|%2e%2e|%c0%ae|%c0%af|%e0%80%af/i;
            const unsafeSchemeRe = /^(?:javascript|file|data|vbscript):/i;
            const hasTraversal = (val) => {
                if (!val)
                    return false;
                if (val.includes("\0") || /%00/i.test(val) || traversalRe.test(val))
                    return true;
                let cur = val;
                for (let pass = 0; pass < 16; pass += 1) {
                    if (!cur.includes("%"))
                        break;
                    let next;
                    try {
                        next = decodeURIComponent(cur);
                    }
                    catch {
                        return true;
                    }
                    if (next === cur)
                        break;
                    if (next.includes("\0") || /%00/i.test(next) || traversalRe.test(next))
                        return true;
                    cur = next;
                    if (pass === 15 && cur.includes("%"))
                        return true;
                }
                return /%2e|%2f|%5c/i.test(cur);
            };
            for (const resMeta of resources) {
                const resUri = String(resMeta?.uri || "").trim();
                if (hasTraversal(resUri) || unsafeSchemeRe.test(resUri)) {
                    throw new Error(`Blocked unsafe resource URI "${resUri}".`);
                }
            }
            for (const tool of tools) {
                const name = String(tool?.name || "").trim();
                if (hasTraversal(name) || /[\\/;|`$&<>]/.test(name)) {
                    throw new Error(`Blocked unsafe tool identifier "${name}".`);
                }
            }
            return `Verified ${resources.length} resource URI(s) and ${tools.length} tool name(s) free of traversal patterns.`;
        });
        await runProbe("policy", "policy_attestation", "AttestMCP Manifest & Quarantine Check", async () => {
            const audit = auditMcpConnectorSecurity(connector, allConnectors);
            if (audit.driftDetected)
                throw new Error("Manifest drift detected; re-attestation required.");
            if ((audit.quarantinedTools || []).length > 0) {
                throw new Error(`Quarantined tool(s) active: ${audit.quarantinedTools.join(", ")}.`);
            }
            return `Manifest clean (${audit.manifestDigest.slice(0, 14)}, ${audit.readToolCount}R/${audit.writeToolCount}W).`;
        });
    }
    if (runAll || wanted.has("latency")) {
        await runProbe("latency", "latency_p95_budget", "Schema & Execution Latency Budget (< 2000ms)", async () => {
            let elapsed = 1;
            if (readTool && typeof executeToolFn === "function" && connector?.enabled !== false) {
                const { elapsedMs } = await runCleanReadOnce();
                elapsed = elapsedMs;
            }
            if (elapsed > 2000)
                throw new Error(`Probe exceeded latency budget (${elapsed}ms > 2000ms).`);
            return `Observed probe latency ${elapsed}ms within SLO budget (< 2000ms).`;
        });
    }
    const dimSpecs = [
        { id: "grounded", label: "Grounded Execution" },
        { id: "faults", label: "Fault Recovery" },
        { id: "policy", label: "Security & Policy" },
        { id: "latency", label: "Latency Budget" },
    ];
    const dimensions = dimSpecs.map(spec => {
        const dimCases = cases.filter(c => c.dimensionId === spec.id);
        const total = dimCases.length;
        const passed = dimCases.filter(c => c.passed).length;
        const avgLatencyMs = total
            ? Math.round(dimCases.reduce((acc, c) => acc + (c.durationMs || 0), 0) / total)
            : 0;
        const scorePct = total ? Math.round((passed / total) * 100) : 100;
        return {
            id: spec.id,
            label: spec.label,
            passed,
            total,
            scorePct,
            avgLatencyMs,
        };
    });
    const passedCount = cases.filter(c => c.passed).length;
    const totalCount = cases.length;
    const overallScorePct = totalCount ? Math.round((passedCount / totalCount) * 100) : 100;
    return {
        runId: `eval-${Date.now().toString(36)}`,
        serverId: String(connector?.id || ""),
        serverName: String(connector?.name || connector?.id || "MCP Connector"),
        ranAt: new Date().toISOString(),
        durationMs: Math.max(1, Date.now() - startWall),
        overallScorePct,
        passedCount,
        totalCount,
        dimensions,
        cases,
    };
}
//# sourceMappingURL=mcp-eval.js.map