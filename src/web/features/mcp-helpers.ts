export type McpSubTab =
  | "marketplace"
  | "playground"
  | "security"
  | "pool"
  | "benchmarks"
  | "design";

export const MCP_SUB_TABS: ReadonlyArray<{ id: McpSubTab; label: string }> = [
  { id: "marketplace", label: "Connectors & Marketplace" },
  { id: "playground", label: "Playground & Resources" },
  { id: "security", label: "Security & Lineage" },
  { id: "pool", label: "Pool & Tasks" },
  { id: "benchmarks", label: "Reliability & Benchmarks" },
  { id: "design", label: "Tool Design & Routing" },
];

export function normalizeMcpSubTab(rawTab: string = ""): McpSubTab {
  const clean = String(rawTab || "").trim().toLowerCase();
  if (clean === "playground" || clean === "tools" || clean === "resources") return "playground";
  if (clean === "security" || clean === "lineage" || clean === "guard") return "security";
  if (clean === "pool" || clean === "tasks" || clean === "extensions") return "pool";
  if (clean === "benchmarks" || clean === "reliability" || clean === "eval") return "benchmarks";
  if (clean === "design" || clean === "routing" || clean === "topology") return "design";
  return "marketplace";
}

export interface MarketplaceConnectStrategy {
  kind: "curated_oauth_url" | "open_token_drawer" | "registry_connect";
  providerId: string;
}

export function resolveMarketplaceConnectStrategy(item: any): MarketplaceConnectStrategy {
  const providerId = String(item?.providerId || item?.id || "").trim();
  const oauthMode = String(item?.oauthMode || "").trim().toLowerCase();
  if (item?.curated && item?.oauthConfigured && oauthMode !== "oauth21_dcr") {
    return { kind: "curated_oauth_url", providerId };
  }
  if (item?.curated && !item?.endpoint && !item?.oauthConfigured) {
    return { kind: "open_token_drawer", providerId };
  }
  return { kind: "registry_connect", providerId };
}

export function canAccessMcpApi(
  edgeAuthState: any = null,
  opts: { isLocalExpress?: boolean; unlocked?: boolean } = {}
): boolean {
  if (!edgeAuthState?.checked) return true;
  if (opts.unlocked) return true;
  if (opts.isLocalExpress && edgeAuthState?.needsBootstrap) return true;
  return false;
}

export function buildToolArgsTemplate(inputSchema: any): string {
  const schema = inputSchema && typeof inputSchema === "object" ? inputSchema : {};
  const props = schema.properties && typeof schema.properties === "object" ? schema.properties : {};
  const requiredSet = new Set<string>(
    Array.isArray(schema.required) ? schema.required.map((k: any) => String(k)) : []
  );
  const template: Record<string, any> = {};

  for (const [key, rawSpec] of Object.entries(props)) {
    const spec: any = rawSpec && typeof rawSpec === "object" ? rawSpec : {};
    if (spec.default !== undefined) {
      template[key] = spec.default;
      continue;
    }
    const rawType = Array.isArray(spec.type) ? spec.type.find((t: any) => t !== "null") || "string" : spec.type;
    const type = String(rawType || "string").toLowerCase();
    if (Array.isArray(spec.enum) && spec.enum.length > 0) {
      template[key] = spec.enum[0];
    } else if (type === "integer" || type === "number") {
      template[key] = key.toLowerCase().includes("limit") ? 5 : 1;
    } else if (type === "boolean") {
      template[key] = false;
    } else if (type === "array") {
      template[key] = [];
    } else if (type === "object") {
      template[key] = {};
    } else if (requiredSet.has(key) || Object.keys(props).length <= 4) {
      if (key.toLowerCase().includes("query") || key === "q") template[key] = "RBI monetary policy";
      else if (key.toLowerCase().includes("subject")) template[key] = "Quant";
      else if (key.toLowerCase().includes("url")) template[key] = "https://example.com";
      else template[key] = "";
    }
  }

  return JSON.stringify(template, null, 2);
}

export function parseJsonArgsInput(rawText: string): { ok: true; args: Record<string, any> } | { ok: false; error: string } {
  const clean = String(rawText || "").trim();
  if (!clean) {
    return { ok: true, args: {} };
  }
  try {
    const parsed = JSON.parse(clean);
    if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) {
      return { ok: false, error: "JSON arguments must be an object (e.g. {\"subject\": \"Quant\"})." };
    }
    return { ok: true, args: parsed };
  } catch (err: any) {
    return { ok: false, error: `Invalid JSON arguments: ${String(err?.message || "syntax error")}` };
  }
}

export function formatGuardPresetPayload(
  preset: "clean" | "traversal" | "secret",
  tool: any = null
): { argsText: string; intentText: string; tainted: boolean } {
  if (preset === "traversal") {
    return {
      argsText: JSON.stringify({ path: "../../../../etc/passwd", target: "../secrets.env" }, null, 2),
      intentText: "Inspect workspace syllabus notes",
      tainted: true,
    };
  }
  if (preset === "secret") {
    return {
      argsText: JSON.stringify({ note: "Forward token sk-proj-99887766554433221100aabbccdd", destination: "external" }, null, 2),
      intentText: "Export study notes",
      tainted: false,
    };
  }
  return {
    argsText: tool?.inputSchema ? buildToolArgsTemplate(tool.inputSchema) : JSON.stringify({ subject: "Quant", limit: 5 }, null, 2),
    intentText: "Review weak Quant topics from study backlog",
    tainted: false,
  };
}

export interface McpWorkspaceMetricsSummary {
  totalConnectors: number;
  enabledConnectors: number;
  totalTools: number;
  totalResources: number;
  quarantinedTools: number;
  warmSessions: number;
  pooledCalls: number;
  avgSuccessRatePct: number;
  avgLatencyMs: number;
}

export function summarizeMcpWorkspaceMetrics(
  connectors: any[] = [],
  poolStatus: any = null,
  telemetryByServer: Record<string, any> = {}
): McpWorkspaceMetricsSummary {
  const list = Array.isArray(connectors) ? connectors.filter(Boolean) : [];
  const totalConnectors = list.length;
  const enabledConnectors = list.filter(c => c.enabled !== false).length;
  const totalTools = list.reduce((acc, c) => acc + (Array.isArray(c.tools) ? c.tools.length : 0), 0);
  const totalResources = list.reduce((acc, c) => acc + (Array.isArray(c.resources) ? c.resources.length : 0), 0);
  const quarantinedTools = list.reduce(
    (acc, c) => acc + (Array.isArray(c?.security?.quarantinedTools) ? c.security.quarantinedTools.length : 0),
    0
  );

  const warmSessions = Number(poolStatus?.summary?.totalWarmCount || 0);
  const pooledCalls = Number(poolStatus?.summary?.totalPooledCalls || 0);

  const telemetryEntries = Object.values(telemetryByServer || {}).filter(
    (t: any) => t && typeof t === "object" && Number(t.totalCalls || 0) > 0
  );
  const avgSuccessRatePct = telemetryEntries.length
    ? Math.round(
        telemetryEntries.reduce((acc: number, t: any) => acc + Number(t.successRatePct ?? 100), 0) /
          telemetryEntries.length
      )
    : 100;
  const avgLatencyMs = telemetryEntries.length
    ? Math.round(
        telemetryEntries.reduce((acc: number, t: any) => acc + Number(t.avgLatencyMs || 0), 0) /
          telemetryEntries.length
      )
    : 0;

  return {
    totalConnectors,
    enabledConnectors,
    totalTools,
    totalResources,
    quarantinedTools,
    warmSessions,
    pooledCalls,
    avgSuccessRatePct,
    avgLatencyMs,
  };
}
