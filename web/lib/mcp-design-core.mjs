// Pure zero-dependency Division 3 MCP Tool Design, Interface Engineering & Protocol Extension Core.
// Implements:
// - ACM TOSEM 2026 ("MCP Tool Descriptions Are Smelly!"): smell detection & structural augmentation
//   (examples, constraints/limitations, parameter documentation)
// - Factor-Level Tool Selection ("Which Metadata Matters", arXiv:2610.14334): schema richness,
//   parameter type/enum coverage, sibling overlap ambiguity, and Gemini schema compatibility
// - MCP-GRANITE (MASCOTS 2026, arXiv:2609.24161): interface granularity classification & optimal
//   intermediate 4-tool surface scoping + declaration token budget tracking

import {
  classifyMcpToolAccess,
  convertJsonSchemaToGeminiParameters,
  MCP_MAX_TOOLS_PER_TURN,
  sanitizeMcpServerId,
} from "./mcp-core.mjs";
import { normalizeMcpProtocolProfile } from "./mcp-protocol-core.mjs";

export const MCP_INTERFACE_PROFILES = [
  {
    id: "full",
    label: "Full Surface (All Tools)",
    targetCap: MCP_MAX_TOOLS_PER_TURN,
    description: "Expose all non-quarantined connector tools up to the 16-tool per-turn cap.",
  },
  {
    id: "compact_4tool",
    label: "MCP-GRANITE Compact (4-Tool)",
    targetCap: 4,
    description: "Scope to a balanced 4-tool intermediate bundle (MASCOTS 2026) to boost selection accuracy and shrink schema tokens.",
  },
  {
    id: "read_only",
    label: "Read-Only Core",
    targetCap: 8,
    description: "Expose read-only retrieval tools only; suppress state-mutating write schemas.",
  },
];

const INTERFACE_PROFILE_SET = new Set(MCP_INTERFACE_PROFILES.map(p => p.id));

const ACTION_VERB_RE =
  /^(?:list|read|get|fetch|search|find|query|inspect|check|verify|log|record|create|add|update|upsert|schedule|set|run|execute|analyze|summarize|export|compute|calculate|monitor|track|sync)\b/i;

const EXAMPLE_HINT_RE = /\b(?:e\.g\.|for example|example|sample|such as)\b/i;
const CONSTRAINT_HINT_RE =
  /\b(?:default|max(?:imum)?|min(?:imum)?|optional|required|limit|only|between|format|iso|yyyy-mm-dd|json|read-only|writes?|approval|hitl|constraint|minutes?|0-100)\b/i;

export function normalizeInterfaceDesignConfig(raw = {}) {
  const obj = raw && typeof raw === "object" ? raw : {};
  const rawProfile = String(obj.interfaceProfile || "full").trim().toLowerCase();
  const interfaceProfile = INTERFACE_PROFILE_SET.has(rawProfile) ? rawProfile : "full";
  const augmentDescriptions = Boolean(obj.augmentDescriptions);
  const pinnedTools = Array.isArray(obj.pinnedTools)
    ? Array.from(new Set(obj.pinnedTools.map(t => String(t || "").trim()).filter(Boolean))).slice(0, 16)
    : [];
  return {
    interfaceProfile,
    augmentDescriptions,
    pinnedTools,
  };
}

function estimateJsonTokens(val) {
  try {
    const str = typeof val === "string" ? val : JSON.stringify(val ?? {});
    return Math.max(1, Math.ceil(str.length / 4));
  } catch {
    return 12;
  }
}

function tokenizeSignature(text = "") {
  return new Set(
    String(text || "")
      .toLowerCase()
      .split(/[^a-z0-9]+/g)
      .filter(tok => tok.length >= 3 && !["tool", "mcp", "the", "and", "for", "from", "with"].includes(tok))
  );
}

function computeJaccard(setA, setB) {
  if (!setA.size || !setB.size) return 0;
  let inter = 0;
  for (const x of setA) {
    if (setB.has(x)) inter += 1;
  }
  const union = setA.size + setB.size - inter;
  return union ? inter / union : 0;
}

function formatExampleValueForProp(key = "", spec = {}) {
  if (Array.isArray(spec.examples) && spec.examples.length) return spec.examples[0];
  if (spec.default !== undefined) return spec.default;
  if (Array.isArray(spec.enum) && spec.enum.length) return spec.enum[0];
  const lowKey = String(key || "").toLowerCase();
  const t = String(spec.type || "string").toLowerCase();
  if (t === "integer" || t === "number") {
    if (lowKey.includes("limit") || lowKey.includes("max")) return 10;
    if (lowKey.includes("delay") || lowKey.includes("min")) return 30;
    if (lowKey.includes("pct") || lowKey.includes("accuracy")) return 85;
    return 10;
  }
  if (t === "boolean") return true;
  if (t === "array") return ["item"];
  if (t === "object") return {};
  if (lowKey.includes("subject")) return "Quant";
  if (lowKey.includes("section")) return "Prelims";
  if (lowKey.includes("date")) return "2026-12-15";
  if (lowKey.includes("query") || lowKey.includes("topic")) return "Ratio DI";
  if (lowKey.includes("schedulevalue")) return "08:00";
  return `${key || "value"}_sample`;
}

/**
 * Audit a single MCP tool for Division 3 design quality smells and parameter-schema clarity.
 */
export function auditMcpToolDesignSmells(tool = {}, siblingTools = []) {
  const toolName = String(tool?.name || "").trim();
  const accessLevel = classifyMcpToolAccess(tool);
  const desc = String(tool?.description || "").trim();
  const schema = tool?.inputSchema && typeof tool.inputSchema === "object" ? tool.inputSchema : {};
  const props = schema.properties && typeof schema.properties === "object" ? schema.properties : {};
  const propEntries = Object.entries(props);
  const requiredList = Array.isArray(schema.required) ? schema.required.map(String) : [];

  const smells = [];

  if (desc.length < 28) {
    smells.push({
      code: "vague_or_short_description",
      severity: "medium",
      label: `Description is too brief (${desc.length} chars); add explicit purpose and return format.`,
      fixHint: "Expand description to >= 28 chars explaining output and scope.",
    });
  }

  if (desc && !ACTION_VERB_RE.test(desc)) {
    smells.push({
      code: "missing_purpose_verb",
      severity: "low",
      label: "Description does not lead with a clear action verb (e.g., List, Read, Log, Schedule).",
      fixHint: "Start description with a direct imperative action verb.",
    });
  }

  const hasSchemaExamples = propEntries.some(
    ([, spec]) => spec && (Array.isArray(spec.examples) || spec.default !== undefined || (Array.isArray(spec.enum) && spec.enum.length > 0))
  );
  if (!EXAMPLE_HINT_RE.test(desc) && !hasSchemaExamples) {
    smells.push({
      code: "missing_examples",
      severity: "medium",
      label: "Missing concrete usage examples or sample values (ACM TOSEM 2026 smell).",
      fixHint: "Add inline Example arguments or schema enum/examples.",
    });
  }

  const hasSchemaBounds = propEntries.some(
    ([, spec]) =>
      spec &&
      (spec.minimum !== undefined ||
        spec.maximum !== undefined ||
        spec.default !== undefined ||
        (Array.isArray(spec.enum) && spec.enum.length > 0) ||
        CONSTRAINT_HINT_RE.test(String(spec.description || "")))
  );
  if (!CONSTRAINT_HINT_RE.test(desc) && !hasSchemaBounds) {
    smells.push({
      code: "missing_constraints",
      severity: "medium",
      label: "Missing constraints, defaults, or side-effect boundaries in description/schema.",
      fixHint: "Document optional vs required inputs, defaults, or write approval scope.",
    });
  }

  let documentedParamCount = 0;
  let typedParamCount = 0;
  for (const [, spec] of propEntries) {
    if (!spec || typeof spec !== "object") continue;
    if (typeof spec.type === "string" || Array.isArray(spec.type)) typedParamCount += 1;
    if (typeof spec.description === "string" && spec.description.trim().length >= 6) {
      documentedParamCount += 1;
    }
  }
  const paramCount = propEntries.length;
  if (paramCount > 0 && documentedParamCount < paramCount) {
    smells.push({
      code: "undocumented_parameters",
      severity: "medium",
      label: `${paramCount - documentedParamCount}/${paramCount} schema parameters lack descriptive guidance.`,
      fixHint: "Add concise descriptions to every inputSchema property (arXiv:2610.14334).",
    });
  }

  if (accessLevel === "write" && paramCount > 0 && requiredList.length === 0) {
    smells.push({
      code: "missing_required_fields",
      severity: "medium",
      label: "Write tool inputSchema declares properties without required[] guardrails.",
      fixHint: "Specify required[] keys to prevent partial write invocations.",
    });
  }

  // Sibling ambiguity / semantic overlap check
  const selfTokens = new Set([
    ...tokenizeSignature(toolName),
    ...propEntries.map(([k]) => k.toLowerCase()),
  ]);
  const overlappingPeers = [];
  for (const peer of Array.isArray(siblingTools) ? siblingTools : []) {
    const peerName = String(peer?.name || "").trim();
    if (!peerName || peerName === toolName) continue;
    const peerProps = Object.keys(peer?.inputSchema?.properties || {}).map(k => k.toLowerCase());
    const peerTokens = new Set([...tokenizeSignature(peerName), ...peerProps]);
    const sim = computeJaccard(selfTokens, peerTokens);
    if (sim >= 0.55) {
      overlappingPeers.push(peerName);
    }
  }
  if (overlappingPeers.length > 0) {
    smells.push({
      code: "sibling_schema_overlap",
      severity: "low",
      label: `High name/parameter overlap with sibling tool(s): ${overlappingPeers.slice(0, 2).join(", ")}.`,
      fixHint: "Clarify distinguishing trigger criteria or bundle via MCP-GRANITE.",
    });
  }

  // Factor-level schema richness score (arXiv:2610.14334)
  let schemaRichnessPct = 100;
  if (paramCount > 0) {
    const typeScore = (typedParamCount / paramCount) * 35;
    const docScore = (documentedParamCount / paramCount) * 45;
    const reqScore = requiredList.length > 0 || accessLevel === "read" ? 20 : 5;
    schemaRichnessPct = Math.round(Math.min(100, typeScore + docScore + reqScore));
  } else if (!schema || typeof schema !== "object") {
    schemaRichnessPct = 40;
  }

  // Description quality score (ACM TOSEM 2026)
  let descriptionScorePct = 30;
  if (desc.length >= 28) descriptionScorePct += 25;
  if (ACTION_VERB_RE.test(desc)) descriptionScorePct += 15;
  if (EXAMPLE_HINT_RE.test(desc) || hasSchemaExamples) descriptionScorePct += 15;
  if (CONSTRAINT_HINT_RE.test(desc) || hasSchemaBounds) descriptionScorePct += 15;
  descriptionScorePct = Math.min(100, descriptionScorePct);

  const geminiParams = convertJsonSchemaToGeminiParameters(schema);
  const geminiSchemaOk = Boolean(
    geminiParams &&
      geminiParams.type === "OBJECT" &&
      Object.keys(geminiParams.properties || {}).length === Math.min(paramCount, 20)
  );
  const rawTokensEstimate = estimateJsonTokens({ name: toolName, description: desc, parameters: geminiParams });

  return {
    toolName,
    accessLevel,
    smells,
    smellCount: smells.length,
    paramCount,
    documentedParamCount,
    schemaRichnessPct,
    descriptionScorePct,
    geminiSchemaOk,
    overlappingPeers,
    rawTokensEstimate,
  };
}

/**
 * Automatically augment an MCP tool description and inputSchema with missing
 * structural metadata (example arguments, explicit constraints/side effects, and param docs).
 */
export function augmentMcpToolDefinition(tool = {}, connector = {}) {
  const baseName = String(tool?.name || "tool").trim();
  const baseDesc = String(tool?.description || baseName).trim();
  const accessLevel = classifyMcpToolAccess(tool);
  const schema = tool?.inputSchema && typeof tool.inputSchema === "object" ? tool.inputSchema : { type: "object", properties: {} };
  const srcProps = schema.properties && typeof schema.properties === "object" ? schema.properties : {};
  const required = Array.isArray(schema.required) ? schema.required.map(String) : [];

  const enrichedProps = {};
  const exampleObj = {};
  for (const [k, rawSpec] of Object.entries(srcProps).slice(0, 20)) {
    const spec = rawSpec && typeof rawSpec === "object" ? { ...rawSpec } : { type: "string" };
    if (!spec.description || String(spec.description).trim().length < 6) {
      const enumHint = Array.isArray(spec.enum) && spec.enum.length ? ` (${spec.enum.join(" | ")})` : "";
      spec.description = `${k} (${String(spec.type || "string")})${enumHint}`.slice(0, 240);
    }
    enrichedProps[k] = spec;
    if (required.includes(k) || Object.keys(exampleObj).length < 2) {
      exampleObj[k] = formatExampleValueForProp(k, spec);
    }
  }

  const augmentedInputSchema = {
    ...schema,
    type: schema.type || "object",
    properties: enrichedProps,
  };
  if (required.length) augmentedInputSchema.required = required;

  const parts = [];
  let lead = baseDesc;
  if (lead && !ACTION_VERB_RE.test(lead)) {
    lead = `${accessLevel === "write" ? "Execute" : "Read"} ${lead}`;
  }
  if (!/[.!?]$/.test(lead)) lead += ".";
  parts.push(lead);

  if (!CONSTRAINT_HINT_RE.test(baseDesc)) {
    const scopeNote = accessLevel === "write"
      ? `Write action (requires HITL approval unless denied)${required.length ? `; required: ${required.join(", ")}` : ""}`
      : `Read-only query${Object.keys(enrichedProps).length ? `; optional args: ${Object.keys(enrichedProps).join(", ")}` : ""}`;
    parts.push(`Constraints: ${scopeNote}.`);
  }

  if (!EXAMPLE_HINT_RE.test(baseDesc)) {
    const exJson = JSON.stringify(exampleObj);
    parts.push(`Example: ${baseName}(${exJson}).`);
  }

  const srvPrefix = connector?.name ? "" : "";
  const augmentedDescription = `${srvPrefix}${parts.join(" ")}`.trim().slice(0, 380);
  const geminiParams = convertJsonSchemaToGeminiParameters(augmentedInputSchema);
  const augmentedTokensEstimate = estimateJsonTokens({
    name: baseName,
    description: augmentedDescription,
    parameters: geminiParams,
  });

  const augmentedTool = {
    ...tool,
    description: augmentedDescription,
    inputSchema: augmentedInputSchema,
  };
  const postAudit = auditMcpToolDesignSmells(augmentedTool, []);

  return {
    toolName: baseName,
    originalDescription: baseDesc,
    augmentedDescription,
    augmentedInputSchema,
    augmentedTokensEstimate,
    remainingSmells: postAudit.smells,
    remainingSmellCount: postAudit.smellCount,
    postSchemaRichnessPct: postAudit.schemaRichnessPct,
    postDescriptionScorePct: postAudit.descriptionScorePct,
  };
}

/**
 * MCP-GRANITE (MASCOTS 2026) deterministic subset selection for the optimal
 * intermediate 4-tool interface bundle.
 */
export function selectMcpGraniteToolSubset(tools = [], { targetCount = 4, pinnedTools = [] } = {}) {
  const list = (Array.isArray(tools) ? tools : []).filter(t => t && t.name);
  if (list.length <= targetCount) return list.map(t => t.name);

  const pinnedSet = new Set((Array.isArray(pinnedTools) ? pinnedTools : []).map(String));
  const selected = [];
  for (const t of list) {
    if (pinnedSet.has(t.name) && !selected.includes(t.name)) {
      selected.push(t.name);
      if (selected.length >= targetCount) return selected;
    }
  }

  const scored = list
    .filter(t => !selected.includes(t.name))
    .map((tool, idx) => {
      const access = classifyMcpToolAccess(tool);
      const audit = auditMcpToolDesignSmells(tool, list);
      const lower = tool.name.toLowerCase();
      let score = audit.schemaRichnessPct * 0.35 + audit.descriptionScorePct * 0.25 - audit.smellCount * 8;
      if (access === "read") score += 22;
      if (/list|read|search|get|log_study_action|log_mock/.test(lower)) score += 14;
      score -= idx * 0.25;
      return { name: tool.name, access, score };
    })
    .sort((a, b) => b.score - a.score);

  // Ensure balanced coverage: prioritize top read tools + at least 1 high-value write tool if targetCount >= 3
  const readPool = scored.filter(s => s.access === "read");
  const writePool = scored.filter(s => s.access === "write");
  const maxReads = targetCount >= 3 && writePool.length ? targetCount - 1 : targetCount;

  for (const item of readPool) {
    if (selected.length >= maxReads) break;
    selected.push(item.name);
  }
  for (const item of writePool) {
    if (selected.length >= targetCount) break;
    selected.push(item.name);
  }
  for (const item of scored) {
    if (selected.length >= targetCount) break;
    if (!selected.includes(item.name)) selected.push(item.name);
  }
  return selected.slice(0, targetCount);
}

/**
 * Analyze an entire MCP connector for Division 3 Tool Design, Interface Granularity,
 * Parameter-Schema Clarity, and Protocol Capabilities.
 */
export function analyzeMcpInterfaceDesign(connector = {}, allConnectors = []) {
  const connId = sanitizeMcpServerId(connector?.id, connector?.name);
  const tools = (Array.isArray(connector?.tools) ? connector.tools : []).filter(t => t && t.name);
  const resources = Array.isArray(connector?.resources) ? connector.resources : [];
  const designCfg = normalizeInterfaceDesignConfig(connector?.interfaceDesign);

  let activeToolNames;
  if (designCfg.interfaceProfile === "read_only") {
    activeToolNames = new Set(tools.filter(t => classifyMcpToolAccess(t) === "read").map(t => t.name));
  } else if (designCfg.interfaceProfile === "compact_4tool") {
    activeToolNames = new Set(selectMcpGraniteToolSubset(tools, { targetCount: 4, pinnedTools: designCfg.pinnedTools }));
  } else {
    activeToolNames = new Set(tools.slice(0, MCP_MAX_TOOLS_PER_TURN).map(t => t.name));
  }

  let totalRawSmells = 0;
  let totalEffectiveSmells = 0;
  let rawTokens = 0;
  let effectiveTokens = 0;
  let sumRichness = 0;
  let annotatedTools = 0;
  let writeToolCount = 0;
  let readToolCount = 0;

  const toolDesigns = tools.map(tool => {
    const audit = auditMcpToolDesignSmells(tool, tools);
    const aug = augmentMcpToolDefinition(tool, connector);
    const activeInProfile = activeToolNames.has(tool.name);
    const hasAnn = Boolean(tool?.annotations && typeof tool.annotations === "object" && Object.keys(tool.annotations).length > 0);
    if (hasAnn) annotatedTools += 1;
    if (audit.accessLevel === "write") writeToolCount += 1;
    else readToolCount += 1;

    totalRawSmells += audit.smellCount;
    const effectiveSmellsHere = designCfg.augmentDescriptions ? aug.remainingSmellCount : audit.smellCount;
    if (activeInProfile) {
      totalEffectiveSmells += effectiveSmellsHere;
      effectiveTokens += designCfg.augmentDescriptions ? aug.augmentedTokensEstimate : audit.rawTokensEstimate;
    }
    rawTokens += audit.rawTokensEstimate;
    sumRichness += designCfg.augmentDescriptions ? aug.postSchemaRichnessPct : audit.schemaRichnessPct;

    return {
      ...audit,
      activeInProfile,
      originalDescription: aug.originalDescription,
      augmentedDescription: aug.augmentedDescription,
      augmentedTokensEstimate: aug.augmentedTokensEstimate,
      remainingSmellCount: aug.remainingSmellCount,
      remainingSmells: aug.remainingSmells,
      postSchemaRichnessPct: aug.postSchemaRichnessPct,
      postDescriptionScorePct: aug.postDescriptionScorePct,
    };
  });

  const activeToolCount = toolDesigns.filter(t => t.activeInProfile).length;
  const toolCount = tools.length;
  let tierId = "optimal_intermediate";
  let tierLabel = "Optimal Intermediate (3-6 tools)";
  let recommendation = "Balanced tool granularity aligned with MCP-GRANITE findings.";
  if (toolCount === 0) {
    tierId = "empty";
    tierLabel = "No Tools Exposed";
    recommendation = "Discover or register at least 1 tool to inspect granularity.";
  } else if (toolCount <= 2) {
    tierId = "atomic";
    tierLabel = "Atomic Surface (1-2 tools)";
    recommendation = "Compact surface; ensure descriptions carry rich examples.";
  } else if (toolCount <= 6) {
    tierId = "optimal_intermediate";
    tierLabel = "Optimal Intermediate (3-6 tools)";
    recommendation = "Optimal MCP-GRANITE range; no excessive tool consolidation needed.";
  } else if (toolCount <= 10) {
    tierId = "moderately_broad";
    tierLabel = `Moderately Broad (${toolCount} tools)`;
    recommendation =
      designCfg.interfaceProfile === "compact_4tool"
        ? "Scoped to 4-tool MCP-GRANITE bundle for tighter LLM tool selection."
        : "Try MCP-GRANITE Compact (4-Tool) profile to sharpen selection and trim schema tokens.";
  } else {
    tierId = "overloaded";
    tierLabel = `Overloaded Surface (${toolCount} tools)`;
    recommendation = "High selection ambiguity risk; scope with MCP-GRANITE Compact (4-Tool) or split servers.";
  }

  const schemaRichnessPct = toolCount ? Math.round(sumRichness / toolCount) : 100;
  const savedTokens = Math.max(0, rawTokens - effectiveTokens);
  const savedPct = rawTokens ? Math.round((savedTokens / rawTokens) * 100) : 0;
  const annotationCoveragePct = toolCount ? Math.round((annotatedTools / toolCount) * 100) : 100;

  const protocolProfile = normalizeMcpProtocolProfile(connector?.protocolProfile, {
    transport: String(connector?.transport || "builtin"),
    attested: Boolean(connector?.builtIn || connector?.attestedDigest),
    driftDetected: Boolean(connector?.driftDetected),
  });

  return {
    serverId: connId,
    interfaceDesign: designCfg,
    granularity: {
      toolCount,
      activeToolCount,
      tierId,
      tierLabel,
      recommendation,
    },
    schemaRichnessPct,
    totalSmells: totalRawSmells,
    effectiveSmells: totalEffectiveSmells,
    tokenBudget: {
      rawTokens,
      effectiveTokens,
      savedTokens,
      savedPct,
    },
    protocolCapabilities: {
      transport: String(connector?.transport || "builtin"),
      protocolVersion: protocolProfile.protocolVersion,
      stateless: protocolProfile.stateless,
      handshakeMode: protocolProfile.handshakeMode,
      roundTripsPerCall: protocolProfile.stateless ? 1 : 3,
      supportsAsyncTasks: Boolean(protocolProfile.extensions?.asyncTasks),
      mcpAppsAdvertised: Boolean(protocolProfile.extensions?.mcpAppsAdvertised),
      mcpAppsOptIn: Boolean(protocolProfile.extensions?.mcpAppsOptIn),
      supportsResources: resources.length > 0,
      resourceCount: resources.length,
      annotationCoveragePct,
      writeToolCount,
      readToolCount,
      sessionAware: connector?.transport === "streamable_http" && !protocolProfile.stateless,
      peerConnectorCount: Array.isArray(allConnectors) ? allConnectors.length : 1,
    },
    compactSubsetPreview: selectMcpGraniteToolSubset(tools, { targetCount: 4, pinnedTools: designCfg.pinnedTools }),
    toolDesigns,
  };
}
