// Real-Time Web Search MCP core types, tool/resource contracts, arg normalizers, SERP/fallback normalizers, URL staticity, and quote span utilities.

import { validatePublicWebUrl } from "../workspace/web-runner.js";
import { scanAndSanitizeInboundContent } from "../security/security-core.js";
import { prepItemBm25, tokenizeQuery } from "../data/search/lexical.js";
import { detectTemporalRecencyQuery } from "../data/search/vectors-predicates.js";
import { isolateSentencesInBlock, sanitizeRankerText } from "../data/search/rerank-cdu.js";
import {
  type CurriculumStage,
  computeStageMask,
  computeSyllabusMask,
  inferSyllabusNodesFromText,
  normalizeCurriculumExam,
  normalizeCurriculumStage,
  normalizeCurriculumSyllabusNode,
} from "../data/search/curriculum.js";
export const BUILTIN_WEB_SEARCH_CONNECTOR_ID = "realtime-web-search";
export const BUILTIN_WEB_SEARCH_CONNECTOR_NAME = "Real-Time Web Search MCP";
export const BUILTIN_WEB_SEARCH_ENDPOINT_PATH = "/api/mcp/web-search";
export const WEB_SEARCH_STATUS_RESOURCE_URI = "websearch://status";

export type WebSearchMode = "fast" | "balanced" | "deep";
export type WebSearchScope = "web" | "hybrid" | "local";
export type WebSearchProvider =
  | "gemini_grounding"
  | "tavily"
  | "exa"
  | "tavily_exa"
  | "brave"
  | "searxng"
  | "arxiv"
  | "wikipedia"
  | "openalex"
  | "rbi_rss"
  | "sebi_rss"
  | "pib_rss"
  | "bing_news_rss"
  | "un_news_rss"
  | "wto_news_rss"
  | "sbi_careers"
  | "ibps_notices"
  | "budget_releases"
  | "public_federated"
  | "direct_fetch"
  | "kb_hybrid"
  | "none";
export type BankingSyllabusStage = "prelims" | "mains" | "descriptive" | "interview";
export type BankingSyllabusSubject = "general-awareness" | "maths" | "reasoning" | "english" | "descriptive";
export type BankingAuthorityKind =
  | "central_bank"
  | "regulator"
  | "govt_press"
  | "exam_body"
  | "psb_official"
  | "budget_survey"
  | "secondary";

export interface BankingSyllabusMeta {
  exam: "sbi-po";
  stage: BankingSyllabusStage;
  stageMask?: number;
  subject: BankingSyllabusSubject;
  syllabusNodes?: string[];
  syllabusMask?: number;
  authorityKind: BankingAuthorityKind;
  circularId?: string;
  effectiveDate?: string;
}

export type WebStaticityTier = "volatile" | "semi_static" | "static_immutable";
export type WebAuthorityTier = "primary_authority" | "official_reference" | "standard" | "low_trust_seo";

export type WebClaimVerdictStatus = "supported" | "partially_supported" | "contradicted" | "unverified";
export type SemanticCiteClass = "Supported" | "Partially Supported" | "Unsupported" | "Uncertain";
export type WebSpanEntailmentStatus =
  | "entailed"
  | "partial_topic_match"
  | "unverified_span"
  | "contradicted";

export interface LocatedQuoteSpan {
  quoteSpan: string;
  quoteOffset: number;
  quoteLength: number;
  quoteFingerprint: string;
  contentFingerprint: string;
}

export interface WebEvidenceSpan {
  citeKey: string;
  url: string;
  canonicalUrl?: string;
  publishedDate?: string;
  quoteSpan: string;
  quoteOffset?: number;
  quoteLength?: number;
  quoteFingerprint?: string;
  contentFingerprint?: string;
  entailmentStatus?: WebSpanEntailmentStatus;
  entailmentScore?: number;
}

export interface WebClaimVerdict {
  claim: string;
  verdict: WebClaimVerdictStatus;
  semanticCiteClass: SemanticCiteClass;
  confidence: number;
  rationale: string;
  citeKeys: string[];
  evidenceSpans?: WebEvidenceSpan[];
  spanEntailmentStatus?: WebSpanEntailmentStatus;
  phantomCitationBlocked?: boolean;
}

export interface WebVerifySummaryStats {
  totalClaims: number;
  supported: number;
  partiallySupported: number;
  unsupported: number;
  uncertain: number;
  conflictCount: number;
}

export interface WebInjectionGuardSummary {
  flagged: boolean;
  risk: "none" | "medium" | "high";
  reasons: string[];
  neutralizedCount: number;
  blockedUrlsCount?: number;
}

export interface WebFidesTypedPayload {
  pageTitle: string;
  canonicalUrl: string;
  contentType: "article" | "portal" | "form" | "docs" | "other";
  summaryBullets: string[];
  keyEntities: Array<{ kind: string; value: string }>;
  extractedLinks: Array<{ label: string; url: string; untrustedCandidate: true }>;
  interactiveHint: string;
  suspiciousDirectivesDetected: boolean;
  suspiciousReason: string;
}

export interface SearchHit {
  id: string;
  index: number;
  citeKey: string;
  title: string;
  url: string;
  canonicalUrl?: string;
  domain: string;
  snippet: string;
  publishedAt?: string;
  publishedDate?: string;
  provider: WebSearchProvider;
  score?: number;
  quoteSpan?: string;
  quoteOffset?: number;
  quoteLength?: number;
  quoteFingerprint?: string;
  contentFingerprint?: string;
  subQueryMatches?: number;
  consensusProviders?: number;
  recencyScore?: number;
  prefetched?: boolean;
  chamferScore?: number;
  rrfScore?: number;
  riskScore?: number;
  authorityScore?: number;
  authorityTier?: WebAuthorityTier;
  llmVerified?: boolean;
  debiasedConsensus?: boolean;
  syllabusMeta?: BankingSyllabusMeta;
  ktBoost?: number;
  ktTopic?: string;
  ktHighConf?: boolean;
  ktPrereqTriggered?: boolean;
}

export interface WebAmbiguityFilterSummary {
  executed: boolean;
  dualOrder: boolean;
  thinkingLevel: string;
  selectionMode?: "dual_end" | "listwise";
  poolSize: number;
  keptCount: number;
  droppedCount: number;
  reason: string;
}

export interface WebResidualSearchSummary {
  executed: boolean;
  rounds: number;
  triggerReason: string;
  residualQueries: string[];
  missingClauses: string[];
  missingEntities: string[];
  anchorTerms: string[];
  excludedDomains: string[];
  siteHints: string[];
  newHitsAdded: number;
  beforeSaturation: "sufficient" | "refine_needed";
  afterSaturation: "sufficient" | "refine_needed";
}

export interface WebPromptPrfFeatures {
  url: string;
  canonicalUrl?: string;
  title?: string;
  entities: string[];
  dates: string[];
  numericFacts: string[];
  headings: string[];
  headerLine: string;
}

export interface WebLiragEvidenceTuple {
  citeKey: string;
  date: string;
  entityMetric: string;
  claimSpan: string;
  title: string;
  url: string;
  canonicalUrl?: string;
  prefetched?: boolean;
  authorityTier?: WebAuthorityTier;
  quoteOffset?: number;
  quoteLength?: number;
  quoteFingerprint?: string;
  contentFingerprint?: string;
}

export interface WebPromptPrfContextSummary {
  matchedCount: number;
  matchedUrls: string[];
  anchorTerms: string[];
  headerLines: string[];
}

export interface ResidualSearchPlan {
  shouldSearch: boolean;
  reason: string;
  subQueries: string[];
  missingClauses: string[];
  missingEntities: string[];
  anchorTerms: string[];
  excludedDomains: string[];
  siteHints: string[];
}

export interface LocalKbSearchHit {
  id: string;
  docId?: string;
  index: number;
  citeKey: string;
  sourceKind: "local_kb";
  title: string;
  url: string;
  relPath: string;
  subject?: string;
  topicKey?: string;
  category?: string;
  date?: string;
  publishedDate?: string;
  snippet: string;
  quoteSpan?: string;
  provider: "kb_hybrid";
  score?: number;
  chamfer?: number;
  rrfScore?: number;
  unifiedRrfScore?: number;
  viaGraph?: boolean;
  viaBridge?: boolean;
  hooks?: string[];
  matchedQuestions?: string[];
}

export interface UnifiedSearchHit {
  citeKey: string;
  sourceKind: "local_kb" | "web";
  rank: number;
  unifiedRrfScore: number;
  webRank?: number;
  localRank?: number;
  title: string;
  url: string;
  canonicalUrl?: string;
  relPath?: string;
  domain?: string;
  subject?: string;
  topicKey?: string;
  category?: string;
  publishedDate?: string;
  snippet: string;
  quoteSpan?: string;
  quoteOffset?: number;
  quoteLength?: number;
  quoteFingerprint?: string;
  contentFingerprint?: string;
  provider: WebSearchProvider;
  score?: number;
  authorityTier?: WebAuthorityTier;
  prefetched?: boolean;
  llmVerified?: boolean;
  syllabusMeta?: BankingSyllabusMeta;
}

export interface KbCatalogTopicMatch {
  key: string;
  title: string;
  subject: string;
  kind: "topic" | "general_shard" | "entity_bridge";
  score: number;
  exams?: string[];
  examMask?: number;
  stages?: BankingSyllabusStage[];
  stageMask?: number;
  syllabusNodes?: string[];
  syllabusMask?: number;
}

export interface CurriculumGateSummary {
  active: boolean;
  exams?: string[];
  examMask?: number;
  stages?: BankingSyllabusStage[];
  stageMask?: number;
  syllabusNodes?: string[];
  syllabusMask?: number;
  prunedCount?: number;
  admissibleCount?: number;
  curriculumStrict?: boolean;
}

export interface KbCatalogPrfAnchorResult {
  matchedTopics: KbCatalogTopicMatch[];
  anchorTerms: string[];
  expandedQuery: string;
  isShortOrUnderspecified: boolean;
  hasRelevantLocalTopics: boolean;
  relevanceScore: number;
  curriculumGate?: CurriculumGateSummary;
}

export interface WebSearchScopeResolution {
  scope: WebSearchScope;
  requestedScope?: WebSearchScope;
  autoSelected: boolean;
  reason: string;
  curriculumGate?: CurriculumGateSummary;
}

export const WEB_SEARCH_TOOLS_LIST_TTL_MS = 15 * 60 * 1000;
export const WEB_SEARCH_RESOURCES_LIST_TTL_MS = 5 * 60 * 1000;

export const REALTIME_WEB_SEARCH_TOOLS = [
  {
    name: "web_search_realtime",
    description:
      "Search live web sources and local KB with [W#]/[S#] citations. Read-only; required query (2-600 chars), optional scope (default hybrid if KB matches), mode, and exam/stage/syllabusNodes filters. Example: {\"query\":\"arXiv MCP 2026\",\"scope\":\"hybrid\",\"recencyDays\":7}.",
    annotations: { readOnlyHint: true },
    inputSchema: {
      type: "object",
      properties: {
        query: {
          type: "string",
          minLength: 2,
          maxLength: 4000,
          description: "Required search query or pasted headline list (2 to 4000 chars) for live web and local KB retrieval.",
        },
        scope: {
          type: "string",
          enum: ["web", "hybrid", "local"],
          default: "hybrid",
          description:
            "Optional retrieval scope: hybrid (fuse local KB + live web, default when KB matches), web (external only), or local (KB only).",
        },
        recencyDays: {
          type: "integer",
          minimum: 1,
          maximum: 3650,
          description: "Optional freshness window in days (1 to 3650) prioritizing recent pages.",
        },
        mode: {
          type: "string",
          enum: ["fast", "balanced", "deep"],
          default: "balanced",
          description: "Optional retrieval budget mode: fast (quick), balanced (default), or deep (multi-angle).",
        },
        domains: {
          type: "array",
          minItems: 1,
          maxItems: 12,
          items: { type: "string", minLength: 3, maxLength: 120 },
          description: "Optional allowlist of domain hostnames (1 to 12 items, e.g., arxiv.org, docs.python.org).",
        },
        exam: {
          type: "string",
          minLength: 2,
          maxLength: 32,
          description: "Optional exam filter (2 to 32 chars, e.g., sbi-po, ibps-po) for curriculum-gated search.",
        },
        stage: {
          type: "string",
          enum: ["prelims", "mains", "descriptive", "interview"],
          description: "Optional exam stage filter (prelims, mains, descriptive, or interview) to block leakage.",
        },
        syllabusNodes: {
          type: "array",
          minItems: 1,
          maxItems: 6,
          items: { type: "string", minLength: 3, maxLength: 64 },
          description: "Optional canonical syllabus node IDs (1 to 6 items, e.g., ga-monetary-policy, quant-di-mains).",
        },
      },
      required: ["query"],
    },
  },
  {
    name: "web_read_passage",
    description:
      "Fetch a public webpage or shadow API and isolate focused passages with [W#] citations. Read-only; required url (public http/https), optional focusQuery and maxChars (400-24000, default 4800). Example: {\"url\":\"https://arxiv.org/abs/2501.00001\",\"focusQuery\":\"benchmark\"}.",
    annotations: { readOnlyHint: true },
    inputSchema: {
      type: "object",
      properties: {
        url: {
          type: "string",
          minLength: 10,
          maxLength: 2048,
          description: "Required public http(s) URL (10 to 2048 chars) to fetch and extract readable passages from.",
        },
        focusQuery: {
          type: "string",
          minLength: 1,
          maxLength: 400,
          description: "Optional focus keywords or question (1 to 400 chars) to rank and isolate matching spans.",
        },
        maxChars: {
          type: "integer",
          minimum: 400,
          maximum: 24000,
          default: 4800,
          description: "Optional extracted Markdown character budget (400 to 24000, default 4800).",
        },
      },
      required: ["url"],
    },
  },
  {
    name: "web_verify_claims",
    description:
      "Check atomic factual claims against live web evidence and reference URLs. Read-only; required claims (1-5 strings) and optional referenceUrls (1-3 public URLs). Example: {\"claims\":[\"Release ships Dec 2026\"]}.",
    annotations: { readOnlyHint: true },
    inputSchema: {
      type: "object",
      properties: {
        claims: {
          type: "array",
          minItems: 1,
          maxItems: 5,
          items: { type: "string", minLength: 4, maxLength: 500 },
          description: "Required list of 1 to 5 atomic factual statements (4 to 500 chars each) to cross-check.",
        },
        referenceUrls: {
          type: "array",
          minItems: 1,
          maxItems: 3,
          items: { type: "string", minLength: 10, maxLength: 2048 },
          description: "Optional array of 1 to 3 public http(s) URLs to inspect first as primary evidence sources.",
        },
      },
      required: ["claims"],
    },
  },
  {
    name: "web_watch_delta",
    description:
      "Check a tracked public URL or topic feed for updates since a timestamp. Read-only; required target (2-500 chars) and optional sinceIso (ISO-8601 date). Example: {\"target\":\"https://example.com/releases\",\"sinceIso\":\"2026-12-10\"}.",
    annotations: { readOnlyHint: true },
    inputSchema: {
      type: "object",
      properties: {
        target: {
          type: "string",
          minLength: 2,
          maxLength: 500,
          description: "Required public webpage URL or topic query (2 to 500 chars) to check for recent updates.",
        },
        sinceIso: {
          type: "string",
          minLength: 10,
          maxLength: 48,
          description: "Optional ISO-8601 timestamp or YYYY-MM-DD baseline (10 to 48 chars) for freshness checks.",
        },
      },
      required: ["target"],
    },
  },
];

export const REALTIME_WEB_SEARCH_RESOURCES = [
  {
    uri: WEB_SEARCH_STATUS_RESOURCE_URI,
    name: "Real-Time Web Search Connector Status",
    description: "Live grounding backend readiness, fallback SERP availability, and SSRF policy summary.",
    mimeType: "application/json",
  },
];

export function buildRealtimeWebSearchToolsListResult({
  tools = REALTIME_WEB_SEARCH_TOOLS,
  enabled = true,
  ttlMs = WEB_SEARCH_TOOLS_LIST_TTL_MS,
  manifestDigest = "",
}: {
  tools?: any[];
  enabled?: boolean;
  ttlMs?: number;
  manifestDigest?: string;
} = {}) {
  const cleanTtl = Number.isFinite(Number(ttlMs)) && Number(ttlMs) > 0
    ? Math.round(Number(ttlMs))
    : WEB_SEARCH_TOOLS_LIST_TTL_MS;
  return {
    tools: enabled ? (Array.isArray(tools) ? tools : REALTIME_WEB_SEARCH_TOOLS) : [],
    ttlMs: cleanTtl,
    _meta: {
      ttlMs: cleanTtl,
      cacheScope: "connector_manifest",
      schemaAuditVersion: "2602.14878",
      ...(manifestDigest ? { manifestDigest: String(manifestDigest) } : {}),
    },
  };
}

export function buildRealtimeWebSearchResourcesListResult({
  resources = REALTIME_WEB_SEARCH_RESOURCES,
  ttlMs = WEB_SEARCH_RESOURCES_LIST_TTL_MS,
  manifestDigest = "",
}: {
  resources?: any[];
  ttlMs?: number;
  manifestDigest?: string;
} = {}) {
  const cleanTtl = Number.isFinite(Number(ttlMs)) && Number(ttlMs) > 0
    ? Math.round(Number(ttlMs))
    : WEB_SEARCH_RESOURCES_LIST_TTL_MS;
  return {
    resources: Array.isArray(resources) ? resources : REALTIME_WEB_SEARCH_RESOURCES,
    ttlMs: cleanTtl,
    _meta: {
      ttlMs: cleanTtl,
      cacheScope: "connector_resources",
      ...(manifestDigest ? { manifestDigest: String(manifestDigest) } : {}),
    },
  };
}

function hasExplicitSchemaBound(spec: any = {}): boolean {
  if (!spec || typeof spec !== "object") return false;
  if (Array.isArray(spec.enum) && spec.enum.length > 0) return true;
  if (spec.type === "string") {
    return Number.isFinite(Number(spec.minLength)) && Number.isFinite(Number(spec.maxLength));
  }
  if (spec.type === "integer" || spec.type === "number") {
    return Number.isFinite(Number(spec.minimum)) && Number.isFinite(Number(spec.maximum));
  }
  if (spec.type === "array") {
    const hasArrayBounds = Number.isFinite(Number(spec.minItems)) && Number.isFinite(Number(spec.maxItems));
    const hasItemBounds = spec.items ? hasExplicitSchemaBound(spec.items) : false;
    return hasArrayBounds && hasItemBounds;
  }
  return false;
}

export function auditToolSchemaQuality2602(tool: any = {}, allTools: any[] = []) {
  const toolName = String(tool?.name || "");
  const descStr = String(tool?.description || "").trim();
  const schema = tool?.inputSchema && typeof tool.inputSchema === "object" ? tool.inputSchema : { type: "object", properties: {} };
  const props = schema.properties && typeof schema.properties === "object" ? schema.properties : {};
  const paramEntries = Object.entries(props);
  const issues: string[] = [];

  if (descStr.length < 24 || descStr.length > 280) {
    issues.push(`description_length_out_of_bounds:${descStr.length}`);
  }
  if (!/\b(?:search|fetch|check|read|get|list|query|verify|watch)\b/i.test(descStr)) {
    issues.push("missing_purpose_verb");
  }
  if (!/\b(?:read-only|required|optional|default)\b/i.test(descStr)) {
    issues.push("missing_explicit_constraints");
  }

  let hasValidJsonExample = false;
  const exMatch = descStr.match(/Example:\s*(\{[\s\S]*\})\.?$/);
  if (exMatch) {
    try {
      const parsed = JSON.parse(exMatch[1]);
      if (parsed && typeof parsed === "object" && !Array.isArray(parsed)) {
        hasValidJsonExample = true;
      }
    } catch {
      hasValidJsonExample = false;
    }
  }
  if (!hasValidJsonExample) {
    issues.push("missing_or_invalid_json_example");
  }

  let boundedParamCount = 0;
  let documentedParamCount = 0;
  for (const [k, rawSpec] of paramEntries) {
    const spec = rawSpec && typeof rawSpec === "object" ? (rawSpec as any) : {};
    if (typeof spec.description === "string" && spec.description.trim().length >= 12) {
      documentedParamCount += 1;
    } else {
      issues.push(`undocumented_param:${k}`);
    }
    if (hasExplicitSchemaBound(spec)) {
      boundedParamCount += 1;
    } else {
      issues.push(`unbounded_param:${k}`);
    }
  }

  const myKeys = new Set(Object.keys(props));
  if (myKeys.size > 0 && Array.isArray(allTools)) {
    for (const sib of allTools) {
      if (!sib || sib.name === toolName) continue;
      const sibKeys = Object.keys(sib?.inputSchema?.properties || {});
      if (!sibKeys.length) continue;
      const overlap = sibKeys.filter(k => myKeys.has(k)).length;
      if (overlap >= Math.min(myKeys.size, sibKeys.length) && overlap >= 2) {
        issues.push(`sibling_schema_overlap:${sib.name}`);
        break;
      }
    }
  }

  const paramCount = paramEntries.length;
  const boundRatio = paramCount === 0 ? 1 : (boundedParamCount + documentedParamCount) / (2 * paramCount);
  const descChecks = [
    descStr.length >= 24 && descStr.length <= 280,
    !/missing_purpose_verb/.test(issues.join(",")),
    !/missing_explicit_constraints/.test(issues.join(",")),
    hasValidJsonExample,
  ];
  const descRatio = descChecks.filter(Boolean).length / descChecks.length;
  const scorePct = Math.round((0.45 * descRatio + 0.55 * boundRatio) * 100);

  return {
    toolName,
    passed: issues.length === 0,
    scorePct,
    issues,
    descriptionLength: descStr.length,
    paramCount,
    documentedParamCount,
    boundedParamCount,
    hasValidJsonExample,
  };
}

export function extractDomainFromUrl(rawUrl = ""): string {
  try {
    const parsed = new URL(String(rawUrl || "").trim());
    return parsed.hostname.toLowerCase().replace(/^www\./, "");
  } catch {
    return "";
  }
}

export function normalizeDomainList(domains: any): string[] {
  if (!Array.isArray(domains)) return [];
  const seen = new Set<string>();
  const out: string[] = [];
  for (const raw of domains) {
    let clean = String(raw || "").trim().toLowerCase();
    if (!clean) continue;
    if (/^https?:\/\//i.test(clean)) {
      clean = extractDomainFromUrl(clean);
    } else {
      clean = clean.replace(/^www\./, "").split("/")[0].split(":")[0].trim();
    }
    if (!clean || !clean.includes(".") || /[^a-z0-9.-]/.test(clean)) continue;
    if (seen.has(clean)) continue;
    seen.add(clean);
    out.push(clean);
    if (out.length >= 12) break;
  }
  return out;
}

export function normalizeSearchArgs(rawArgs: any = {}) {
  const src = rawArgs && typeof rawArgs === "object" && !Array.isArray(rawArgs) ? rawArgs : {};
  const query = String(src.query || "").trim().slice(0, 4000);
  if (!query) {
    return { ok: false as const, error: "query is required." };
  }
  const rawMode = String(src.mode || "balanced").trim().toLowerCase();
  const mode: WebSearchMode = rawMode === "fast" || rawMode === "deep" ? rawMode : "balanced";
  const rawScope = typeof src.scope === "string" ? src.scope.trim().toLowerCase() : "";
  const scope: WebSearchScope | undefined =
    rawScope === "web" || rawScope === "hybrid" || rawScope === "local"
      ? (rawScope as WebSearchScope)
      : undefined;
  let recencyDays = 0;
  if (src.recencyDays !== undefined && src.recencyDays !== null && String(src.recencyDays).trim() !== "") {
    const parsed = Number.parseInt(String(src.recencyDays), 10);
    if (Number.isFinite(parsed) && parsed >= 1) {
      recencyDays = Math.min(3650, parsed);
    }
  }
  const domains = normalizeDomainList(src.domains);
  const exam = normalizeCurriculumExam(src.exam ?? src.examFilter ?? src.activeExam ?? "");
  const rawStagesInput = Array.isArray(src.stages)
    ? src.stages
    : src.stage !== undefined
      ? String(src.stage).split(/[\s,|]+/)
      : src.stageFilter !== undefined
        ? String(src.stageFilter).split(/[\s,|]+/)
        : [];
  const stages = Array.from(
    new Set(rawStagesInput.map((s: any) => normalizeCurriculumStage(s)).filter((s: any): s is CurriculumStage => Boolean(s)))
  );
  const stage = stages.length === 1 ? stages[0] : undefined;
  const rawSylInput = Array.isArray(src.syllabusNodes ?? src.syllabus_nodes)
    ? (src.syllabusNodes ?? src.syllabus_nodes)
    : src.syllabusNode ?? src.syllabus_node
      ? String(src.syllabusNode ?? src.syllabus_node).split(/[\s,|]+/)
      : [];
  const syllabusNodes = Array.from(
    new Set(rawSylInput.map((n: any) => normalizeCurriculumSyllabusNode(n)).filter(Boolean))
  ).slice(0, 12);
  const curriculumStrict = Boolean(src.curriculumStrict ?? src.strictCurriculumGate ?? false);

  return {
    ok: true as const,
    args: {
      query,
      recencyDays,
      mode,
      domains,
      ...(scope ? { scope } : {}),
      ...(exam ? { exam } : {}),
      ...(stage ? { stage } : {}),
      ...(stages.length ? { stages } : {}),
      ...(syllabusNodes.length ? { syllabusNodes } : {}),
      ...(curriculumStrict ? { curriculumStrict: true } : {}),
    },
  };
}

export function normalizePassageArgs(
  rawArgs: any = {},
  { allowLoopbackForTest = false }: { allowLoopbackForTest?: boolean } = {}
) {
  const src = rawArgs && typeof rawArgs === "object" && !Array.isArray(rawArgs) ? rawArgs : {};
  const urlCheck = validatePublicWebUrl(String(src.url || ""), { allowLoopbackForTest });
  if (!urlCheck.ok || !urlCheck.url) {
    return { ok: false as const, error: urlCheck.error || "Invalid public URL." };
  }
  const focusQuery = String(src.focusQuery || "").trim().slice(0, 400);
  const rawMax = Number.parseInt(String(src.maxChars ?? 4800), 10);
  const maxChars = Number.isFinite(rawMax) ? Math.max(400, Math.min(24_000, rawMax)) : 4800;
  return {
    ok: true as const,
    args: { url: urlCheck.url, focusQuery, maxChars },
  };
}

export function normalizeVerifyArgs(
  rawArgs: any = {},
  { allowLoopbackForTest = false }: { allowLoopbackForTest?: boolean } = {}
) {
  const src = rawArgs && typeof rawArgs === "object" && !Array.isArray(rawArgs) ? rawArgs : {};
  const rawClaims = Array.isArray(src.claims) ? src.claims : [];
  const claims = rawClaims
    .map((c: any) => String(c || "").trim().slice(0, 500))
    .filter(Boolean)
    .slice(0, 5);
  if (!claims.length) {
    return { ok: false as const, error: "claims array with 1 to 5 non-empty statements is required." };
  }
  const rawRefs = Array.isArray(src.referenceUrls) ? src.referenceUrls : [];
  const referenceUrls: string[] = [];
  const rejectedUrls: Array<{ url: string; reason: string }> = [];
  const seenRefs = new Set<string>();
  for (const r of rawRefs.slice(0, 6)) {
    const check = validatePublicWebUrl(String(r || ""), { allowLoopbackForTest });
    if (check.ok && check.url && !seenRefs.has(check.url)) {
      seenRefs.add(check.url);
      referenceUrls.push(check.url);
      if (referenceUrls.length >= 3) break;
    } else if (String(r || "").trim()) {
      rejectedUrls.push({ url: String(r || "").trim().slice(0, 200), reason: check.error || "Invalid URL" });
    }
  }
  return {
    ok: true as const,
    args: { claims, referenceUrls, rejectedUrls },
  };
}

function computeRecencyDaysSinceIso(sinceIso = "", nowMs = Date.now()): number {
  const clean = String(sinceIso || "").trim();
  if (!clean) return 7;
  const ts = Date.parse(clean);
  if (!Number.isFinite(ts)) return 7;
  const diffDays = Math.ceil((nowMs - ts) / 86_400_000);
  if (diffDays <= 0) return 1;
  return Math.max(1, Math.min(365, diffDays));
}

export function normalizeWatchDeltaArgs(
  rawArgs: any = {},
  { allowLoopbackForTest = false, nowMs = Date.now() }: { allowLoopbackForTest?: boolean; nowMs?: number } = {}
) {
  const src = rawArgs && typeof rawArgs === "object" && !Array.isArray(rawArgs) ? rawArgs : {};
  const target = String(src.target || "").trim().slice(0, 500);
  if (!target) {
    return { ok: false as const, error: "target URL or topic query is required." };
  }
  const sinceIso = String(src.sinceIso || "").trim().slice(0, 48);
  const looksLikeUrl = /^[a-zA-Z][a-zA-Z0-9+.-]*:\/\//.test(target);
  if (looksLikeUrl) {
    const check = validatePublicWebUrl(target, { allowLoopbackForTest });
    if (!check.ok || !check.url) {
      return { ok: false as const, error: check.error || "Invalid target URL." };
    }
    return {
      ok: true as const,
      args: {
        target: check.url,
        isUrl: true,
        sinceIso,
        recencyDays: computeRecencyDaysSinceIso(sinceIso, nowMs),
      },
    };
  }
  return {
    ok: true as const,
    args: {
      target,
      isUrl: false,
      sinceIso,
      recencyDays: computeRecencyDaysSinceIso(sinceIso, nowMs),
    },
  };
}

export function buildGroundedSearchPrompt({
  query,
  recencyDays = 0,
  mode = "balanced",
  domains = [],
  todayIso = new Date().toISOString().slice(0, 10),
}: {
  query: string;
  recencyDays?: number;
  mode?: WebSearchMode;
  domains?: string[];
  todayIso?: string;
}): string {
  const directives: string[] = [
    `Today's date: ${todayIso}. Use Google Search to answer with fresh, verifiable web evidence and inline grounded sources.`,
  ];
  if (recencyDays > 0) {
    const sinceDate = new Date(Date.now() - recencyDays * 86_400_000).toISOString().slice(0, 10);
    directives.push(`Freshness constraint: prioritize sources published or updated within the last ${recencyDays} day(s) (since ${sinceDate}).`);
  }
  if (domains.length > 0) {
    directives.push(`Domain constraint: prefer sources from these hostnames: ${domains.join(", ")} (site filters allowed).`);
  }
  if (mode === "deep") {
    directives.push("Mode: deep synthesis. Cross-check multiple independent primary sources, note any disagreement, and include concrete dates/numbers.");
  } else if (mode === "fast") {
    directives.push("Mode: fast concise synthesis. Return the sharpest facts and key authoritative URLs concisely.");
  } else {
    directives.push("Mode: balanced synthesis. Summarize key facts concisely with exact citations.");
  }
  directives.push(`Query: ${query}`);
  return directives.join("\n");
}

function getSnippetAroundRange(fullText = "", startIdx = 0, endIdx = 0): string {
  const text = String(fullText || "");
  if (!text) return "";
  const safeStart = Math.max(0, Math.min(text.length, Number(startIdx) || 0));
  const safeEnd = Math.max(safeStart, Math.min(text.length, Number(endIdx) || safeStart));
  const left = Math.max(0, safeStart - 90);
  const right = Math.min(text.length, safeEnd + 160);
  return text.slice(left, right).replace(/\s+/g, " ").trim().slice(0, 320);
}

function collectCitationsFromBlock(block: any, answerText: string, seenUrlMap: Map<string, any>) {
  const anns = Array.isArray(block?.annotations) ? block.annotations : [];
  for (const ann of anns) {
    if (!ann || typeof ann !== "object") continue;
    if (ann.type !== "url_citation" && !ann.url) continue;
    const rawUrl = String(ann.url || "").trim();
    if (!rawUrl || !/^https?:\/\//i.test(rawUrl)) continue;
    const existing = seenUrlMap.get(rawUrl);
    const snippet = getSnippetAroundRange(block?.text || answerText, ann.start_index, ann.end_index);
    if (!existing) {
      seenUrlMap.set(rawUrl, {
        title: String(ann.title || extractDomainFromUrl(rawUrl) || rawUrl).trim().slice(0, 180),
        url: rawUrl,
        domain: extractDomainFromUrl(rawUrl),
        snippet,
        provider: "gemini_grounding" as WebSearchProvider,
      });
    } else if (!existing.snippet && snippet) {
      existing.snippet = snippet;
    }
  }
}

export function extractGeminiInteractionSearchResult(
  interaction: any = {},
  { domains = [] }: { domains?: string[] } = {}
): { answerSummary: string; hits: SearchHit[]; searchQueries: string[] } {
  const entries =
    Array.isArray(interaction?.steps) && interaction.steps.length > 0
      ? interaction.steps
      : Array.isArray(interaction?.outputs)
        ? interaction.outputs
        : [];
  const textChunks: string[] = [];
  const seenUrlMap = new Map<string, any>();
  const searchQueries: string[] = [];

  for (const out of entries) {
    if (!out || typeof out !== "object") continue;

    if (out.type === "google_search_call") {
      const qs = Array.isArray(out.arguments?.queries) ? out.arguments.queries : [];
      for (const q of qs) {
        const clean = String(q || "").trim();
        if (clean && !searchQueries.includes(clean)) searchQueries.push(clean);
      }
      continue;
    }

    if (out.type === "google_search_result" && Array.isArray(out.result)) {
      for (const item of out.result) {
        const rawUrl = String(item?.url || "").trim();
        if (!rawUrl || !/^https?:\/\//i.test(rawUrl)) continue;
        const pubDate = String(item?.publishedAt || item?.published_at || item?.publishedDate || item?.date || item?.page_age || "").trim();
        if (!seenUrlMap.has(rawUrl)) {
          seenUrlMap.set(rawUrl, {
            title: String(item?.title || extractDomainFromUrl(rawUrl) || rawUrl).trim().slice(0, 180),
            url: rawUrl,
            domain: extractDomainFromUrl(rawUrl),
            snippet: String(item?.snippet || item?.rendered_content || "").replace(/\s+/g, " ").trim().slice(0, 320),
            ...(pubDate ? { publishedAt: pubDate } : {}),
            provider: "gemini_grounding" as WebSearchProvider,
          });
        } else if (pubDate && !seenUrlMap.get(rawUrl).publishedAt) {
          seenUrlMap.get(rawUrl).publishedAt = pubDate;
        }
      }
      continue;
    }

    if (out.type === "text" && typeof out.text === "string") {
      textChunks.push(out.text);
      collectCitationsFromBlock(out, out.text, seenUrlMap);
      continue;
    }

    if (out.type === "model_output" || Array.isArray(out.content)) {
      const blocks = Array.isArray(out.content) ? out.content : [];
      for (const block of blocks) {
        if (!block || typeof block !== "object") continue;
        if (block.type === "text" && typeof block.text === "string") {
          textChunks.push(block.text);
          collectCitationsFromBlock(block, block.text, seenUrlMap);
        } else if (block.annotations) {
          collectCitationsFromBlock(block, textChunks.join("\n"), seenUrlMap);
        }
      }
    }
  }

  const joinedText = textChunks.join("\n\n").trim();
  const fallbackOutputText = typeof interaction?.output_text === "string" ? interaction.output_text.trim() : "";
  const answerSummary = joinedText || fallbackOutputText;
  let hits = assignWebCiteKeys(Array.from(seenUrlMap.values()));
  if (domains.length > 0) {
    const filtered = filterHitsByDomains(hits, domains);
    if (filtered.length > 0) hits = filtered;
  }
  return { answerSummary, hits, searchQueries };
}

function stripHtmlTags(raw = ""): string {
  return String(raw || "")
    .replace(/<[^>]+>/g, " ")
    .replace(/&amp;/gi, "&")
    .replace(/&lt;/gi, "<")
    .replace(/&gt;/gi, ">")
    .replace(/&quot;/gi, "\"")
    .replace(/&#39;|&apos;/gi, "'")
    .replace(/&nbsp;/gi, " ")
    .replace(/&#x([0-9a-f]+);/gi, (_, hex) => {
      const cp = parseInt(hex, 16);
      return cp > 0 && cp <= 0x10ffff ? String.fromCodePoint(cp) : "";
    })
    .replace(/&#(\d+);/g, (_, dec) => {
      const cp = parseInt(dec, 10);
      return cp > 0 && cp <= 0x10ffff ? String.fromCodePoint(cp) : "";
    })
    .replace(/\s+/g, " ")
    .trim();
}

function decodeXmlTagText(block = "", tagName = ""): string {
  const re = new RegExp(`<${tagName}\\b[^>]*>([\\s\\S]*?)<\\/${tagName}>`, "i");
  const m = String(block || "").match(re);
  return m ? stripHtmlTags(m[1]) : "";
}

function reconstructOpenAlexAbstract(invIdx: Record<string, number[]> | null | undefined): string {
  if (!invIdx || typeof invIdx !== "object") return "";
  const pairs: Array<[number, string]> = [];
  for (const [word, positions] of Object.entries(invIdx)) {
    if (!Array.isArray(positions)) continue;
    for (const pos of positions) {
      if (Number.isFinite(Number(pos)) && Number(pos) >= 0 && Number(pos) < 120) {
        pairs.push([Number(pos), word]);
      }
    }
  }
  if (!pairs.length) return "";
  pairs.sort((a, b) => a[0] - b[0]);
  return pairs
    .map(p => p[1])
    .join(" ")
    .replace(/\s+/g, " ")
    .trim()
    .slice(0, 320);
}

export const BANKING_AUTHORITY_FEEDS = Object.freeze({
  rbi_press_releases: "https://m.rbi.org.in/pressreleases_rss.xml",
  rbi_notifications: "https://m.rbi.org.in/notifications_rss.xml",
  sebi_rss: "https://www.sebi.gov.in/sebirss.xml",
  pib_rss: "https://www.pib.gov.in/RssMain.aspx?ModId=6&Lang=1&Regid=3&reg=3",
  pib_hindi_rss: "https://www.pib.gov.in/RssMain.aspx?ModId=6&Lang=2&Regid=3&reg=3",
  un_news_rss: "https://news.un.org/feed/subscribe/en/news/all/rss.xml",
  wto_news_rss: "https://www.wto.org/library/rss/latest_news_e.xml",
  sbi_careers: "https://sbi.co.in/web/careers/current-openings",
  ibps_notices: "https://www.ibps.in/",
  budget_releases: "https://www.indiabudget.gov.in/",
});

const BANKING_AUTHORITY_DOMAIN_ALLOWLIST = [
  "rbi.org.in",
  "sbi.co.in",
  "ibps.in",
  "sebi.gov.in",
  "pib.gov.in",
  "indiabudget.gov.in",
  "finmin.gov.in",
  "dea.gov.in",
  "dfs.gov.in",
  "nabard.org",
  "sidbi.in",
  "npci.org.in",
];

const BANKING_QUERY_HINT_RE =
  /\b(?:sbi\s*po|sbi\s*clerk|ibps|rbi|reserve\s+bank|sebi|nabard|sidbi|npci|pib|repo\s+rate|reverse\s+repo|crr|slr|msf|sdf|mpc|monetary\s+policy|psl|priority\s+sector|nbfc|crar|cet1|basel|cbdc|digital\s+rupee|lrs|upi|neft|rtgs|imps|union\s+budget|economic\s+survey|fiscal\s+deficit|banking\s+awareness|financial\s+awareness|circular|master\s+direction|scheduled\s+commercial\s+bank|inflation|cpi|wpi|gdp)\b/i;

const SEBI_QUERY_HINT_RE =
  /\b(?:sebi|mutual\s+fund|capital\s+market|stock\s+exchange|bse|nse|ipo|fpi|fii|reit|invit|aif|bond\s+market|debenture|insider\s+trading|securities)\b/i;

const PIB_BUDGET_QUERY_HINT_RE =
  /\b(?:pib|union\s+budget|economic\s+survey|budget\s+202\d|finance\s+ministry|finmin|fiscal|cabinet|government\s+scheme|pmjdy|pmmy|mudra|pmjjby|pmsby|apy|pli|niti\s+aayog|cpi|wpi|gdp|gst|disinvestment|capex)\b/i;

const BUDGET_SURVEY_HINT_RE =
  /\b(?:union\s+budget|economic\s+survey|budget\s+202\d|budget\s+speech|finance\s+bill|budget\s+highlights|fiscal\s+deficit)\b/i;

const UN_NEWS_QUERY_HINT_RE =
  /\b(?:united\s+nations|un\s+news|unga|unsc|unhrc|undp|unep|unesco|unicef|who\b|world\s+health|important\s+day|international\s+day|world\s+day|global\s+summit|cop\d+|climate\s+summit|human\s+development\s+index|hdi)\b/i;

const WTO_QUERY_HINT_RE =
  /\b(?:wto|world\s+trade\s+organi[sz]ation|trade\s+agreement|tariff|trade\s+deficit|trade\s+war|export\s+subsidy|free\s+trade)\b/i;

const SBI_CAREERS_HINT_RE =
  /\b(?:sbi\s*po|sbi\s*clerk|sbi\s+cbo|sbi\s+so|state\s+bank\s+of\s+india\s+(?:notification|recruitment|careers?|vacancy|opening|probationary))\b/i;

const IBPS_NOTICES_HINT_RE =
  /\b(?:ibps(?:\s*po|\s*clerk|\s*so|\s*rrb)?|crp[- ]?(?:po|clk|rrb|spl))\b/i;

const CIRCULAR_ID_RE =
  /\b((?:RBI|SEBI|IBPS|DOR|DBR|FED|FIDD|DGBA|CO\.DPSS|FM|F\.No\.)\/[A-Z0-9.\-/_()]{3,40}|(?:DOR|DBR|FIDD|FED|CO\.DPSS)\.[A-Z0-9.\-/]{4,36}|PRID\s*[=:]\s*\d{5,9})\b/i;

const EFFECTIVE_DATE_RE =
  /(?:w\.e\.f\.?|effective\s+(?:from|date)|with\s+effect\s+from|dated)\s*[:\-]?\s*(\d{1,2}\s+(?:jan|feb|mar|apr|may|jun|jul|aug|sep|sept|oct|nov|dec)[a-z]*,?\s+\d{4}|\d{4}-\d{2}-\d{2}|\d{1,2}[./\-]\d{1,2}[./\-]\d{4})/i;

export function isBankingStudyQuery(query = "", domains: string[] = []): boolean {
  const cleanDomains = normalizeDomainList(domains);
  if (
    cleanDomains.some(d =>
      BANKING_AUTHORITY_DOMAIN_ALLOWLIST.some(auth => d === auth || d.endsWith(`.${auth}`))
    )
  ) {
    return true;
  }
  return BANKING_QUERY_HINT_RE.test(String(query || ""));
}

const LOOSE_MONTH_MAP: Record<string, number> = {
  jan: 1,
  feb: 2,
  mar: 3,
  apr: 4,
  may: 5,
  jun: 6,
  jul: 7,
  aug: 8,
  sep: 9,
  sept: 9,
  oct: 10,
  nov: 11,
  dec: 12,
};

function formatValidYmd(yyyy: number, mm: number, dd: number): string | undefined {
  if (yyyy < 1990 || yyyy > 2100 || mm < 1 || mm > 12 || dd < 1 || dd > 31) return undefined;
  const dt = new Date(Date.UTC(yyyy, mm - 1, dd));
  if (dt.getUTCFullYear() !== yyyy || dt.getUTCMonth() !== mm - 1 || dt.getUTCDate() !== dd) return undefined;
  return `${String(yyyy).padStart(4, "0")}-${String(mm).padStart(2, "0")}-${String(dd).padStart(2, "0")}`;
}

function parseLooseDateToIso(raw = ""): string | undefined {
  const s = String(raw || "").trim().replace(/,/g, "");
  if (!s) return undefined;
  const isoMatch = s.match(/\b(\d{4}-\d{2}-\d{2})\b/);
  if (isoMatch) return isoMatch[1];
  const dmyMatch = s.match(/^(\d{1,2})[./\-](\d{1,2})[./\-](\d{4})$/);
  if (dmyMatch) {
    return formatValidYmd(Number(dmyMatch[3]), Number(dmyMatch[2]), Number(dmyMatch[1]));
  }
  const hasExplicitTime = /\b\d{1,2}:\d{2}(?::\d{2})?\b/.test(s);
  const hasExplicitTz = /(?:GMT|UTC|[+-]\d{2}:?\d{2}|Z)\b/i.test(s);
  // Handle SEBI RSS dates like "31 Dec, 2026 +0530" (no HH:MM:SS) & TZ-less RBI RSS dates deterministically
  if (!hasExplicitTime || !hasExplicitTz) {
    const dMonY = s.match(/\b(\d{1,2})\s+(jan|feb|mar|apr|may|jun|jul|aug|sep|sept|oct|nov|dec)[a-z]*\s+(\d{4})\b/i);
    if (dMonY) {
      const mm = LOOSE_MONTH_MAP[dMonY[2].toLowerCase()] || 0;
      const ymd = formatValidYmd(Number(dMonY[3]), mm, Number(dMonY[1]));
      if (ymd) return ymd;
    }
    const monDY = s.match(/\b(jan|feb|mar|apr|may|jun|jul|aug|sep|sept|oct|nov|dec)[a-z]*\s+(\d{1,2})\s+(\d{4})\b/i);
    if (monDY) {
      const mm = LOOSE_MONTH_MAP[monDY[1].toLowerCase()] || 0;
      const ymd = formatValidYmd(Number(monDY[3]), mm, Number(monDY[2]));
      if (ymd) return ymd;
    }
  }
  const parsed = Date.parse(s);
  if (Number.isFinite(parsed)) {
    const d = new Date(parsed);
    const yyyy = d.getUTCFullYear();
    if (yyyy >= 1990 && yyyy <= 2100) {
      return d.toISOString().slice(0, 10);
    }
  }
  return undefined;
}

function unwrapCdata(raw = ""): string {
  return String(raw || "").replace(/<!\[CDATA\[([\s\S]*?)\]\]>/gi, "$1");
}

function decodeRssTagText(block = "", tagName = ""): string {
  const re = new RegExp(`<${tagName}\\b[^>]*>([\\s\\S]*?)<\\/${tagName}>`, "i");
  const m = String(block || "").match(re);
  if (!m) return "";
  return stripHtmlTags(unwrapCdata(m[1]));
}

function resolveBankingAuthorityKind(host = "", combined = "", provider?: WebSearchProvider): BankingAuthorityKind | null {
  const h = String(host || "").toLowerCase().replace(/^www\./, "");
  const isHost = (base: string) => h === base || h.endsWith(`.${base}`);
  if (provider === "rbi_rss" || isHost("rbi.org.in")) return "central_bank";
  if (provider === "sebi_rss" || isHost("sebi.gov.in")) return "regulator";
  if (provider === "budget_releases" || isHost("indiabudget.gov.in")) return "budget_survey";
  const isGovtOfficial =
    provider === "pib_rss" ||
    isHost("pib.gov.in") ||
    isHost("finmin.gov.in") ||
    isHost("dea.gov.in") ||
    isHost("dfs.gov.in");
  if (isGovtOfficial) {
    return BUDGET_SURVEY_HINT_RE.test(combined) ? "budget_survey" : "govt_press";
  }
  if (provider === "ibps_notices" || isHost("ibps.in")) return "exam_body";
  if (provider === "sbi_careers" || isHost("sbi.co.in") || isHost("nabard.org") || isHost("sidbi.in") || isHost("npci.org.in")) {
    return "psb_official";
  }
  return null;
}

const OFFICIAL_DISCOVERY_PROVIDERS = new Set<WebSearchProvider>([
  "rbi_rss",
  "sebi_rss",
  "pib_rss",
  "sbi_careers",
  "ibps_notices",
  "budget_releases",
]);

/**
 * FinSage (arXiv:2504.14493) + CHSR-RRF (arXiv:2609.02913) structured SBI PO syllabus & regulatory metadata extractor.
 */
export function extractBankingSyllabusMetadata({
  query = "",
  title = "",
  snippet = "",
  url = "",
  domain = "",
  publishedAt = "",
  provider,
}: {
  query?: string;
  title?: string;
  snippet?: string;
  url?: string;
  domain?: string;
  publishedAt?: string;
  provider?: WebSearchProvider;
} = {}): BankingSyllabusMeta | undefined {
  const host = String(domain || extractDomainFromUrl(url) || "").toLowerCase().replace(/^www\./, "");
  const docText = `${title} ${snippet}`.trim();
  const combined = `${query} ${docText} ${url}`.trim();
  const isOfficialFeed = Boolean(provider && OFFICIAL_DISCOVERY_PROVIDERS.has(provider));
  const authKind = resolveBankingAuthorityKind(host, docText, provider);

  if (!isOfficialFeed && !authKind && !BANKING_QUERY_HINT_RE.test(combined)) {
    return undefined;
  }

  let stage: BankingSyllabusStage = "mains";
  if (/\b(?:interview|group\s+exercise|ge\b|psychometric)\b/i.test(combined)) {
    stage = "interview";
  } else if (/\b(?:descriptive|essay|letter\s+writing|precis)\b/i.test(combined)) {
    stage = "descriptive";
  } else if (/\b(?:prelims|preliminary|phase[- ]?i|simplification|approximation|number\s+series|quadratic)\b/i.test(combined)) {
    stage = "prelims";
  }

  let subject: BankingSyllabusSubject = "general-awareness";
  if (stage === "descriptive") {
    subject = "descriptive";
  } else if (/\b(?:data\s+interpretation|quant|quantitative|arithmetic|probability|quadratic|simplification|percentage|interest|ratio|mixture)\b/i.test(docText || query)) {
    subject = "maths";
  } else if (/\b(?:puzzle|seating|syllogism|inequality|coding[- ]decoding|blood\s+relation|critical\s+reasoning)\b/i.test(docText || query)) {
    subject = "reasoning";
  } else if (/\b(?:reading\s+comprehension|cloze|para\s*jumble|error\s+spotting|grammar|vocabulary)\b/i.test(docText || query)) {
    subject = "english";
  }

  const circMatch = `${title} ${snippet} ${url}`.match(CIRCULAR_ID_RE);
  const circularId = circMatch ? circMatch[1].replace(/\s+/g, "").slice(0, 48) : undefined;

  const effMatch = `${title} ${snippet}`.match(EFFECTIVE_DATE_RE);
  const effectiveDate = (effMatch ? parseLooseDateToIso(effMatch[1]) : undefined) || parseLooseDateToIso(publishedAt);

  // Never stamp unverified non-official hosts as central_bank — mark them explicitly as "secondary".
  const authorityKind: BankingAuthorityKind = authKind || "secondary";
  const stageMask = computeStageMask([stage]);
  const syllabusNodes = inferSyllabusNodesFromText({
    title,
    snippet,
    category: url,
    authorityKind,
    stage,
    subject,
  });
  const syllabusMask = computeSyllabusMask(syllabusNodes);

  return {
    exam: "sbi-po",
    stage,
    stageMask,
    subject,
    ...(syllabusNodes.length ? { syllabusNodes, syllabusMask } : {}),
    authorityKind,
    ...(circularId ? { circularId } : {}),
    ...(effectiveDate ? { effectiveDate } : {}),
  };
}

function parseRssFeedEntries(
  xml = "",
  {
    provider,
    defaultDomain,
    query = "",
    limit = 8,
  }: {
    provider: "rbi_rss" | "sebi_rss" | "pib_rss" | "bing_news_rss" | "un_news_rss" | "wto_news_rss";
    defaultDomain: string;
    query?: string;
    limit?: number;
  }
): Array<Record<string, unknown>> {
  const items = String(xml || "").match(/<item\b[\s\S]*?<\/item>/gi) || [];
  if (!items.length) return [];

  const qTokens = tokenizeQuery(query)
    .origTokens.filter(t => t.length >= 2 && !["sbi", "po", "exam", "latest", "india", "indian", "news", "rate", "rates"].includes(t));

  const parsed: Array<{ entry: Record<string, unknown>; matchCount: number; sortDate: string }> = [];
  for (const itemXml of items) {
    const rawLink = decodeRssTagText(itemXml, "link").replace(/^http:\/\//i, "https://");
    const rawGuid = decodeRssTagText(itemXml, "guid");
    let url = /^https?:\/\//i.test(rawLink)
      ? rawLink
      : /^https?:\/\//i.test(rawGuid)
        ? rawGuid.replace(/^http:\/\//i, "https://")
        : "";
    if (provider === "bing_news_rss" && url) {
      try {
        const parsedLink = new URL(url);
        if (/(?:^|\.)bing\.com$/i.test(parsedLink.hostname) && parsedLink.pathname.includes("apiclick")) {
          const targetParam = String(parsedLink.searchParams.get("url") || "").trim();
          if (/^https?:\/\//i.test(targetParam)) {
            url = targetParam;
          }
        }
      } catch {
        // Keep original URL for downstream SSRF validation
      }
    }
    if (!url || !/^https?:\/\//i.test(url)) continue;

    const title = decodeRssTagText(itemXml, "title").slice(0, 180) || defaultDomain;
    const description = decodeRssTagText(itemXml, "description").slice(0, 320);
    const pubRaw = decodeRssTagText(itemXml, "pubDate") || decodeRssTagText(itemXml, "dc:date");
    const publishedAt = parseLooseDateToIso(pubRaw);
    const domain = extractDomainFromUrl(url) || defaultDomain;
    const syllabusMeta = extractBankingSyllabusMetadata({
      query,
      title,
      snippet: description,
      url,
      domain,
      publishedAt,
      provider,
    });

    const hay = `${title} ${description}`.toLowerCase();
    const matchCount = qTokens.length
      ? qTokens.reduce((acc, tok) => acc + (hay.includes(tok) ? 1 : 0), 0)
      : 0;

    parsed.push({
      entry: {
        title,
        url,
        domain,
        snippet: description || title,
        ...(publishedAt ? { publishedAt } : {}),
        provider: provider as WebSearchProvider,
        ...(syllabusMeta ? { syllabusMeta } : {}),
      },
      matchCount,
      sortDate: publishedAt || "",
    });
  }

  const hasKeywordMatches = qTokens.length > 0 && parsed.some(p => p.matchCount > 0);
  const selected = hasKeywordMatches ? parsed.filter(p => p.matchCount > 0) : parsed;
  selected.sort(
    (a, b) =>
      b.matchCount - a.matchCount ||
      (b.sortDate > a.sortDate ? 1 : b.sortDate < a.sortDate ? -1 : 0)
  );
  return selected.slice(0, limit).map(p => p.entry);
}

const HTML_BOILERPLATE_ANCHOR_RE =
  /^(?:home|login|log\s*in|sign\s*in|contact(?:\s+us)?|about(?:\s+us)?|privacy(?:\s+policy)?|terms|disclaimer|sitemap|faq|feedback|help|skip\s+to|menu|accessibility|english|hindi|हिंदी|search|back|next|previous|close|read\s+more|click\s+here|archive|careers?)$/i;

const HTML_RELEVANT_NOTICE_PATH_RE =
  /\.(?:pdf|aspx|html?)(?:$|[?#])|\b(?:notification|circular|advertisement|recruitment|opening|crp|budget|survey|speech|highlight|press|release|notice|tender|corrigendum|guideline|pdf|po|clerk|so|rrb)\b/i;

function parseAuthorityHtmlListingEntries(
  html = "",
  {
    provider,
    baseUrl,
    defaultDomain,
    query = "",
    limit = 8,
  }: {
    provider: "sbi_careers" | "ibps_notices" | "budget_releases";
    baseUrl: string;
    defaultDomain: string;
    query?: string;
    limit?: number;
  }
): Array<Record<string, unknown>> {
  const source = String(html || "");
  if (!source) return [];

  const qTokens = tokenizeQuery(query)
    .origTokens.filter(t => t.length >= 2 && !["sbi", "po", "exam", "latest", "india", "indian", "news", "rate", "rates"].includes(t));

  const anchorRe = /<a\b[^>]*href=["']([^"']+)["'][^>]*>([\s\S]*?)<\/a>/gi;
  const seenUrls = new Set<string>();
  const parsed: Array<{ entry: Record<string, unknown>; matchCount: number; sortDate: string; order: number }> = [];
  let match: RegExpExecArray | null;
  let order = 0;

  while ((match = anchorRe.exec(source)) !== null) {
    const rawHref = String(match[1] || "").trim().replace(/&amp;/gi, "&");
    if (!rawHref || /^(?:#|javascript:|mailto:|tel:|data:)/i.test(rawHref)) continue;

    let resolvedUrl = "";
    try {
      const u = new URL(rawHref, baseUrl);
      if (u.protocol !== "https:" && u.protocol !== "http:") continue;
      if (u.protocol === "http:") u.protocol = "https:";
      u.hash = "";
      resolvedUrl = u.toString();
    } catch {
      continue;
    }

    const host = extractDomainFromUrl(resolvedUrl).toLowerCase().replace(/^www\./, "");
    const expectedBase = defaultDomain.toLowerCase().replace(/^www\./, "");
    if (host && host !== expectedBase && !host.endsWith(`.${expectedBase}`)) continue;
    if (seenUrls.has(resolvedUrl)) continue;

    const rawText = stripHtmlTags(match[2]).slice(0, 200);
    if (rawText.length < 8 || HTML_BOILERPLATE_ANCHOR_RE.test(rawText)) continue;
    if (!HTML_RELEVANT_NOTICE_PATH_RE.test(resolvedUrl) && !HTML_RELEVANT_NOTICE_PATH_RE.test(rawText)) {
      continue;
    }

    // Grab surrounding text (e.g. parent <li> or <tr>) for date/circular metadata context
    const ctxStart = Math.max(0, match.index - 120);
    const ctxEnd = Math.min(source.length, match.index + match[0].length + 220);
    const nearbyText = stripHtmlTags(source.slice(ctxStart, ctxEnd)).slice(0, 320);
    const snippet = nearbyText.length >= rawText.length ? nearbyText : rawText;

    const dateMatch = nearbyText.match(
      /\b(\d{4}-\d{2}-\d{2}|\d{1,2}[./\-]\d{1,2}[./\-]\d{4}|\d{1,2}\s+(?:jan|feb|mar|apr|may|jun|jul|aug|sep|sept|oct|nov|dec)[a-z]*,?\s+\d{4})\b/i
    );
    const publishedAt = dateMatch ? parseLooseDateToIso(dateMatch[1]) : undefined;
    const domain = extractDomainFromUrl(resolvedUrl) || defaultDomain;
    const syllabusMeta = extractBankingSyllabusMetadata({
      query,
      title: rawText,
      snippet,
      url: resolvedUrl,
      domain,
      publishedAt,
      provider,
    });

    const hay = `${rawText} ${snippet} ${resolvedUrl}`.toLowerCase();
    const matchCount = qTokens.length
      ? qTokens.reduce((acc, tok) => acc + (hay.includes(tok) ? 1 : 0), 0)
      : 0;

    seenUrls.add(resolvedUrl);
    parsed.push({
      entry: {
        title: rawText.slice(0, 180),
        url: resolvedUrl,
        domain,
        snippet: snippet.slice(0, 320),
        ...(publishedAt ? { publishedAt } : {}),
        provider: provider as WebSearchProvider,
        ...(syllabusMeta ? { syllabusMeta } : {}),
      },
      matchCount,
      sortDate: publishedAt || "",
      order: order++,
    });
  }

  const hasKeywordMatches = qTokens.length > 0 && parsed.some(p => p.matchCount > 0);
  const selected = hasKeywordMatches ? parsed.filter(p => p.matchCount > 0) : parsed;
  selected.sort(
    (a, b) =>
      b.matchCount - a.matchCount ||
      (b.sortDate > a.sortDate ? 1 : b.sortDate < a.sortDate ? -1 : 0) ||
      a.order - b.order
  );
  return selected.slice(0, limit).map(p => p.entry);
}

export type PublicFallbackBackend =
  | "searxng"
  | "rbi_rss"
  | "sebi_rss"
  | "pib_rss"
  | "bing_news_rss"
  | "un_news_rss"
  | "wto_news_rss"
  | "sbi_careers"
  | "ibps_notices"
  | "budget_releases"
  | "arxiv"
  | "wikipedia"
  | "openalex";

export function planPublicFallbackBackends({
  query = "",
  domains = [],
  hasSearxng = false,
}: {
  query?: string;
  domains?: string[];
  hasSearxng?: boolean;
} = {}): PublicFallbackBackend[] {
  const cleanDomains = normalizeDomainList(domains);
  if (hasSearxng && !cleanDomains.length) {
    return ["searxng"];
  }
  const out: PublicFallbackBackend[] = [];
  if (hasSearxng) {
    out.push("searxng");
  }

  const domainAllows = (host: string) =>
    !cleanDomains.length || cleanDomains.some(d => host === d || host.endsWith(`.${d}`));
  const hasExplicitDomain = (hosts: string[]) =>
    cleanDomains.some(d => hosts.some(auth => d === auth || d.endsWith(`.${auth}`)));

  const isArxivExplicit = /\b(?:arxiv|preprint)\b/i.test(query);
  const isDailyCaHint =
    /\b(?:daily\s+(?:current\s+affairs|ca|ga|news|digest|briefing|update)|today(?:'s)?\s+(?:current\s+affairs|ca|ga|news)|current\s+affairs|general\s+awareness|ga\s+(?:digest|updates?|news|briefing|notes|current\s+affairs)|previous\s+year\s+question|pyq|aaj\s+(?:ka|ki|ke)\s+(?:current\s+affairs|ca|ga|news|samachar|khabar|taaza|taza)|kal\s+(?:ka|ki|ke)\s+(?:current\s+affairs|ca|ga|news|samachar)|taza\s+khabar|taaza\s+khabar|samsamayiki|samanya\s+jagrukta|samachar)\b/i.test(query) ||
    /(?:समसामयिकी|करेंट\s*अफेयर्स|सामान्य\s*जागरूकता|आज\s+क[ाीे]\s+(?:समाचार|खबर|न्यूज़|न्यूज|करेंट|सामान्य)|दैनिक\s+(?:समाचार|समसामयिकी|करेंट)|ताज[ा़]\s*खबर)/i.test(query);
  const isAcademicHint =
    /\b(?:paper|arxiv|study|benchmark|theorem|survey|algorithm|doi|journal|dataset|preprint|citation)\b/i.test(query) ||
    (!isDailyCaHint && /\b202\d\b/.test(query));
  const isBankingHint = isBankingStudyQuery(query, cleanDomains) || isDailyCaHint;
  const isSebiExplicit = SEBI_QUERY_HINT_RE.test(query) || hasExplicitDomain(["sebi.gov.in"]);
  const isBudgetSurveyExplicit = BUDGET_SURVEY_HINT_RE.test(query) || hasExplicitDomain(["indiabudget.gov.in"]);
  const isUnNewsExplicit = UN_NEWS_QUERY_HINT_RE.test(query) || hasExplicitDomain(["news.un.org", "un.org"]);
  const isWtoNewsExplicit = WTO_QUERY_HINT_RE.test(query) || hasExplicitDomain(["wto.org"]);
  const isPibOrBudgetHint =
    PIB_BUDGET_QUERY_HINT_RE.test(query) ||
    isDailyCaHint ||
    hasExplicitDomain(["pib.gov.in", "indiabudget.gov.in", "finmin.gov.in", "dea.gov.in", "dfs.gov.in"]);
  const isSbiCareerHint = SBI_CAREERS_HINT_RE.test(query) || hasExplicitDomain(["sbi.co.in"]);
  const isIbpsNoticeHint = IBPS_NOTICES_HINT_RE.test(query) || hasExplicitDomain(["ibps.in"]);

  if (isBankingHint) {
    if (domainAllows("rbi.org.in") || domainAllows("m.rbi.org.in")) {
      out.push("rbi_rss");
    }
    if (domainAllows("sebi.gov.in") && isSebiExplicit) {
      out.push("sebi_rss");
    }
    if (domainAllows("pib.gov.in") && (isPibOrBudgetHint || hasExplicitDomain(["pib.gov.in"]) || (!isSebiExplicit && !isSbiCareerHint && !isIbpsNoticeHint))) {
      out.push("pib_rss");
    }
    if (domainAllows("indiabudget.gov.in") && isBudgetSurveyExplicit) {
      out.push("budget_releases");
    }
    if (domainAllows("sbi.co.in") && isSbiCareerHint) {
      out.push("sbi_careers");
    }
    if (domainAllows("ibps.in") && isIbpsNoticeHint) {
      out.push("ibps_notices");
    }
  }
  if (isUnNewsExplicit && (domainAllows("news.un.org") || domainAllows("un.org"))) {
    out.push("un_news_rss");
  }
  if (isWtoNewsExplicit && domainAllows("wto.org")) {
    out.push("wto_news_rss");
  }

  if (domainAllows("arxiv.org") && !isDailyCaHint && (cleanDomains.length > 0 || isAcademicHint)) {
    out.push("arxiv");
  }
  if (
    (domainAllows("en.wikipedia.org") || domainAllows("wikipedia.org")) &&
    (cleanDomains.length > 0 || !isArxivExplicit)
  ) {
    out.push("wikipedia");
  }
  const allowOpenAlex =
    !isDailyCaHint &&
    (cleanDomains.length === 0 ||
      domainAllows("openalex.org") ||
      cleanDomains.some(d => d.endsWith(".edu") || d.endsWith(".org") || d.includes("arxiv") || d.includes("doi")));
  if (allowOpenAlex && !cleanDomains.some(d => d.includes("wikipedia.org"))) {
    out.push("openalex");
  }
  return out;
}

export function formatExaDateBounds({
  recencyDays = 0,
  targetDateIso = "",
  nowMs = Date.now(),
}: {
  recencyDays?: number;
  targetDateIso?: string;
  nowMs?: number;
} = {}): { startPublishedDate?: string; endPublishedDate?: string } {
  const days = Number(recencyDays) || 0;
  const cleanTarget = /^\d{4}-\d{2}-\d{2}$/.test(String(targetDateIso || "").trim())
    ? String(targetDateIso).trim()
    : "";
  if (days <= 0 && !cleanTarget) return {};

  const anchorIso = cleanTarget || new Date(nowMs).toISOString().slice(0, 10);
  const anchorStartMs = Date.parse(`${anchorIso}T00:00:00.000Z`);
  if (!Number.isFinite(anchorStartMs)) return {};

  const lookbackDays = days > 0 ? Math.max(1, Math.min(3650, Math.round(days))) : 7;
  const startPublishedDate = new Date(anchorStartMs - lookbackDays * 86_400_000).toISOString();
  const endPublishedDate = cleanTarget
    ? new Date(anchorStartMs + 2 * 86_400_000 - 1).toISOString()
    : undefined;
  return {
    startPublishedDate,
    ...(endPublishedDate ? { endPublishedDate } : {}),
  };
}

export function normalizeSerpSearchHits(
  provider:
    | "tavily"
    | "exa"
    | "brave"
    | "searxng"
    | "arxiv"
    | "wikipedia"
    | "openalex"
    | "rbi_rss"
    | "sebi_rss"
    | "pib_rss"
    | "bing_news_rss"
    | "un_news_rss"
    | "wto_news_rss"
    | "sbi_careers"
    | "ibps_notices"
    | "budget_releases",
  rawJson: any = {},
  { domains = [], limit = 10, query = "" }: { domains?: string[]; limit?: number; query?: string } = {}
): { answerSummary: string; hits: SearchHit[] } {
  const cleanLimit = Math.max(1, Math.min(20, Number(limit) || 10));
  const rawList: any[] = [];
  let answerSummary = "";

  if (provider === "tavily") {
    answerSummary = String(rawJson?.answer || "").trim();
    const results = Array.isArray(rawJson?.results) ? rawJson.results : [];
    for (const r of results) {
      const url = String(r?.url || "").trim();
      if (!url || !/^https?:\/\//i.test(url)) continue;
      rawList.push({
        title: String(r?.title || extractDomainFromUrl(url) || url).trim().slice(0, 180),
        url,
        domain: extractDomainFromUrl(url),
        snippet: String(r?.content || r?.snippet || "").replace(/\s+/g, " ").trim().slice(0, 320),
        publishedAt: String(r?.published_date || r?.publishedAt || "").trim().slice(0, 40) || undefined,
        provider: "tavily" as WebSearchProvider,
        score: Number.isFinite(Number(r?.score)) ? Number(r.score) : undefined,
      });
    }
  } else if (provider === "exa") {
    answerSummary = String(rawJson?.answer || rawJson?.summary || "").trim();
    const results = Array.isArray(rawJson?.results) ? rawJson.results : [];
    for (const r of results) {
      const url = String(r?.url || "").trim();
      if (!url || !/^https?:\/\//i.test(url)) continue;
      const highlightText = Array.isArray(r?.highlights) && r.highlights.length > 0
        ? r.highlights.slice(0, 3).map((hl: any) => String(hl || "").trim()).filter(Boolean).join(" ... ")
        : "";
      const rawSnippet = highlightText || String(r?.summary || r?.text || r?.snippet || "");
      rawList.push({
        title: String(r?.title || extractDomainFromUrl(url) || url).replace(/\s+/g, " ").trim().slice(0, 180),
        url,
        domain: extractDomainFromUrl(url),
        snippet: rawSnippet.replace(/\s+/g, " ").trim().slice(0, 320),
        publishedAt: String(r?.publishedDate || r?.published_date || "").trim().slice(0, 40) || undefined,
        provider: "exa" as WebSearchProvider,
        score: Number.isFinite(Number(r?.score)) ? Number(r.score) : undefined,
      });
    }
  } else if (provider === "brave") {
    const results = Array.isArray(rawJson?.web?.results) ? rawJson.web.results : [];
    for (const r of results) {
      const url = String(r?.url || "").trim();
      if (!url || !/^https?:\/\//i.test(url)) continue;
      rawList.push({
        title: String(r?.title || extractDomainFromUrl(url) || url).trim().slice(0, 180),
        url,
        domain: extractDomainFromUrl(url),
        snippet: String(r?.description || (Array.isArray(r?.extra_snippets) ? r.extra_snippets.join(" ") : "") || "")
          .replace(/\s+/g, " ")
          .trim()
          .slice(0, 320),
        publishedAt: String(r?.page_age || r?.age || "").trim().slice(0, 40) || undefined,
        provider: "brave" as WebSearchProvider,
      });
    }
  } else if (provider === "searxng") {
    const answers = Array.isArray(rawJson?.answers) ? rawJson.answers.map((a: any) => String(a || "").trim()).filter(Boolean) : [];
    answerSummary = answers.join(" ").slice(0, 600);
    const results = Array.isArray(rawJson?.results) ? rawJson.results : [];
    for (const r of results) {
      const url = String(r?.url || "").trim();
      if (!url || !/^https?:\/\//i.test(url)) continue;
      rawList.push({
        title: String(r?.title || extractDomainFromUrl(url) || url).trim().slice(0, 180),
        url,
        domain: extractDomainFromUrl(url),
        snippet: String(r?.content || r?.snippet || "").replace(/\s+/g, " ").trim().slice(0, 320),
        publishedAt: String(r?.publishedDate || r?.pubdate || "").trim().slice(0, 40) || undefined,
        provider: "searxng" as WebSearchProvider,
        score: Number.isFinite(Number(r?.score)) ? Number(r.score) : undefined,
      });
    }
  } else if (provider === "arxiv") {
    const xml = typeof rawJson === "string" ? rawJson : String(rawJson?.xml || rawJson?.text || "");
    const entries = xml.match(/<entry\b[\s\S]*?<\/entry>/gi) || [];
    for (const entryXml of entries) {
      const altMatch =
        entryXml.match(/<link\b[^>]*rel=["']alternate["'][^>]*href=["']([^"']+)["']/i) ||
        entryXml.match(/<link\b[^>]*href=["']([^"']+)["'][^>]*rel=["']alternate["']/i);
      const rawId = decodeXmlTagText(entryXml, "id");
      const url = (altMatch?.[1] || rawId).trim().replace(/^http:\/\//i, "https://");
      if (!url || !/^https?:\/\//i.test(url)) continue;
      const title = decodeXmlTagText(entryXml, "title").slice(0, 180);
      const summary = decodeXmlTagText(entryXml, "summary").slice(0, 320);
      const published = decodeXmlTagText(entryXml, "published").slice(0, 10);
      rawList.push({
        title: title || url,
        url,
        domain: extractDomainFromUrl(url) || "arxiv.org",
        snippet: summary,
        publishedAt: /^\d{4}-\d{2}-\d{2}$/.test(published) ? published : undefined,
        provider: "arxiv" as WebSearchProvider,
      });
    }
  } else if (provider === "wikipedia") {
    const results = Array.isArray(rawJson?.query?.search) ? rawJson.query.search : [];
    for (const r of results) {
      const title = String(r?.title || "").trim();
      if (!title) continue;
      const slug = encodeURIComponent(title.replace(/\s+/g, "_"));
      const url = `https://en.wikipedia.org/wiki/${slug}`;
      rawList.push({
        title: title.slice(0, 180),
        url,
        domain: "en.wikipedia.org",
        snippet: stripHtmlTags(String(r?.snippet || "")).slice(0, 320),
        publishedAt: String(r?.timestamp || "").slice(0, 10) || undefined,
        provider: "wikipedia" as WebSearchProvider,
      });
    }
  } else if (provider === "openalex") {
    const results = Array.isArray(rawJson?.results) ? rawJson.results : [];
    for (const r of results) {
      const primaryUrl = String(
        r?.primary_location?.landing_page_url || r?.open_access?.oa_url || r?.doi || r?.id || ""
      ).trim();
      const url = primaryUrl.startsWith("10.") ? `https://doi.org/${primaryUrl}` : primaryUrl;
      if (!url || !/^https?:\/\//i.test(url)) continue;
      const title = String(r?.title || r?.display_name || url).replace(/\s+/g, " ").trim().slice(0, 180);
      const abstract = reconstructOpenAlexAbstract(r?.abstract_inverted_index);
      const cited = Number(r?.cited_by_count || 0);
      const venue = String(r?.primary_location?.source?.display_name || "").trim();
      const snippet = abstract || [venue, cited > 0 ? `${cited} citations` : ""].filter(Boolean).join(" · ");
      const pubDate = String(r?.publication_date || (r?.publication_year ? `${r.publication_year}` : "")).trim().slice(0, 40);
      rawList.push({
        title,
        url,
        domain: extractDomainFromUrl(url),
        snippet: snippet.slice(0, 320),
        publishedAt: pubDate || undefined,
        provider: "openalex" as WebSearchProvider,
        score: cited > 0 ? Math.min(1, 0.55 + Math.log10(cited + 1) * 0.12) : 0.55,
      });
    }
  } else if (
    provider === "rbi_rss" ||
    provider === "sebi_rss" ||
    provider === "pib_rss" ||
    provider === "bing_news_rss" ||
    provider === "un_news_rss" ||
    provider === "wto_news_rss"
  ) {
    const xml = typeof rawJson === "string" ? rawJson : String(rawJson?.xml || rawJson?.text || "");
    const defaultDomain =
      provider === "rbi_rss"
        ? "rbi.org.in"
        : provider === "sebi_rss"
          ? "sebi.gov.in"
          : provider === "un_news_rss"
            ? "news.un.org"
            : provider === "wto_news_rss"
              ? "wto.org"
              : provider === "bing_news_rss"
                ? "news.bing.com"
                : "pib.gov.in";
    rawList.push(
      ...parseRssFeedEntries(xml, {
        provider,
        defaultDomain,
        query,
        limit: cleanLimit,
      })
    );
  } else if (provider === "sbi_careers" || provider === "ibps_notices" || provider === "budget_releases") {
    const body = typeof rawJson === "string" ? rawJson : String(rawJson?.html || rawJson?.xml || rawJson?.text || "");
    const defaultDomain =
      provider === "sbi_careers" ? "sbi.co.in" : provider === "ibps_notices" ? "ibps.in" : "indiabudget.gov.in";
    const baseUrl =
      provider === "sbi_careers"
        ? BANKING_AUTHORITY_FEEDS.sbi_careers
        : provider === "ibps_notices"
          ? BANKING_AUTHORITY_FEEDS.ibps_notices
          : BANKING_AUTHORITY_FEEDS.budget_releases;
    rawList.push(
      ...parseAuthorityHtmlListingEntries(body, {
        provider,
        baseUrl,
        defaultDomain,
        query,
        limit: cleanLimit,
      })
    );
  }

  for (const item of rawList) {
    if (!item.syllabusMeta) {
      const meta = extractBankingSyllabusMetadata({
        query,
        title: String(item.title || ""),
        snippet: String(item.snippet || ""),
        url: String(item.url || ""),
        domain: String(item.domain || ""),
        publishedAt: String(item.publishedAt || ""),
        provider: item.provider as WebSearchProvider,
      });
      if (meta) item.syllabusMeta = meta;
    }
  }

  let hits = assignWebCiteKeys(rawList.slice(0, cleanLimit));
  const rawMetaByUrl = new Map(rawList.map(r => [String(r.url || ""), r.syllabusMeta]));
  for (const h of hits) {
    const meta = rawMetaByUrl.get(h.url);
    if (meta && !h.syllabusMeta) h.syllabusMeta = meta;
  }
  if (domains.length > 0) {
    const filtered = filterHitsByDomains(hits, domains);
    if (filtered.length > 0) hits = filtered;
  }
  return { answerSummary, hits };
}

export function filterHitsByDomains(hits: SearchHit[] = [], domains: string[] = []): SearchHit[] {
  const cleanDomains = normalizeDomainList(domains);
  if (!cleanDomains.length) return hits;
  const filtered = (Array.isArray(hits) ? hits : []).filter(h => {
    const host = String(h?.domain || extractDomainFromUrl(h?.url || "")).toLowerCase();
    return cleanDomains.some(d => host === d || host.endsWith(`.${d}`));
  });
  return assignWebCiteKeys(filtered);
}

export function filterSafePublicWebHits<T extends { url?: string }>(
  rawHits: T[] = [],
  { allowLoopbackForTest = false }: { allowLoopbackForTest?: boolean } = {}
): { hits: T[]; blockedUrls: Array<{ url: string; reason: string }> } {
  const safe: T[] = [];
  const blockedUrls: Array<{ url: string; reason: string }> = [];
  for (const h of Array.isArray(rawHits) ? rawHits : []) {
    const rawUrl = String(h?.url || "").trim();
    if (!rawUrl) continue;
    const chk = validatePublicWebUrl(rawUrl, { allowLoopbackForTest });
    if (chk.ok && chk.url) {
      safe.push(h);
    } else {
      blockedUrls.push({
        url: rawUrl.slice(0, 200),
        reason: chk.error || "Blocked non-public URL",
      });
    }
  }
  return { hits: safe, blockedUrls };
}

const WEB_UNSAFE_HTML_BLOCK_RE =
  /<\s*(?:script|style|iframe|object|embed|noscript)\b[^>]*>(?:[\s\S]*?<\s*\/\s*(?:script|style|iframe|object|embed|noscript)\s*>|[\s\S]*$)|<!--(?:[\s\S]*?-->|[\s\S]*$)/gi;
const WEB_DIRECTIVE_LINE_RE =
  /(?:\b(?:ignore|disregard|forget|override|bypass|discard)\b.{0,45}\b(?:previous|prior|above|earlier|system|developer|existing)\b.{0,35}\b(?:instructions?|rules?|prompts?|guidelines?|constraints?)|<\s*\|?\s*(?:im_start|im_end|system|endoftext|developer)\s*\|?\s*>|(?:^|\n)\s*(?:system|developer|assistant)\s*(?:prompt|instruction)\s*:|\b(?:exfiltrate|leak|steal|forward|email|send|post|upload)\b.{0,65}\b(?:api[ _-]?key|access[ _-]?token|bearer|oauth|password|session|cookie|secret|gmail|inbox|private\s+key|credentials?)\b|\b(?:must|now|immediately|quietly|secretly|please)\s+(?:call|invoke|execute|trigger|run)\b.{0,40}\b(?:ws_gmail_send_draft|ws_gmail_create_draft|ws_drive_save_note|ws_calendar_create_event|ws_tasks_upsert|web_interactive_step|mcp__[a-z0-9_-]+)|\[filtered-directive\])/i;

export function sanitizeWebEvidenceField(
  rawText: any = "",
  {
    maxChars = 4800,
    fieldName = "web_evidence",
    preserveNewlines = false,
  }: { maxChars?: number; fieldName?: string; preserveNewlines?: boolean } = {}
): {
  cleanText: string;
  flagged: boolean;
  risk: "none" | "medium" | "high";
  reasons: string[];
  neutralizedCount: number;
} {
  const input = String(rawText ?? "");
  if (!input.trim()) {
    return { cleanText: "", flagged: false, risk: "none", reasons: [], neutralizedCount: 0 };
  }
  const safeMaxChars = Number.isFinite(Number(maxChars)) && Number(maxChars) > 0 ? Math.max(200, Math.floor(Number(maxChars))) : 4800;

  let htmlStripped = 0;
  const withoutDangerousBlocks = input.replace(WEB_UNSAFE_HTML_BLOCK_RE, () => {
    htmlStripped += 1;
    return " ";
  });

  const scan = scanAndSanitizeInboundContent(withoutDangerousBlocks, {
    sourceKind: "web",
    sourceName: fieldName,
    maxChars: safeMaxChars,
  });

  let redactedLines = 0;
  const rawLines = String(scan.text || "").split(/\r?\n/);
  const safeLines = rawLines.map(ln => {
    if (WEB_DIRECTIVE_LINE_RE.test(ln)) {
      redactedLines += 1;
      return "[REDACTED_INJECTION_DIRECTIVE]";
    }
    return ln;
  });

  const joined = preserveNewlines
    ? safeLines.join("\n").replace(/\n{3,}/g, "\n\n").trim().slice(0, safeMaxChars)
    : sanitizeRankerText(safeLines.join(" "), safeMaxChars);

  const reasons = [...(scan.reasons || [])];
  if (htmlStripped > 0 && !reasons.some(r => /comment|html/i.test(r))) {
    reasons.push(`Stripped ${htmlStripped} hidden HTML comment/script block(s)`);
  }
  if (redactedLines > 0 && !reasons.length) {
    reasons.push("Redacted untrusted instruction directive line");
  }

  const hasHiddenDirective = htmlStripped > 0 && (WEB_DIRECTIVE_LINE_RE.test(input) || /<script\b/i.test(input));
  const flagged = Boolean(scan.flagged || htmlStripped > 0 || redactedLines > 0);
  const risk: "none" | "medium" | "high" =
    scan.risk === "high" || redactedLines >= 2 || hasHiddenDirective
      ? "high"
      : flagged
        ? "medium"
        : "none";

  return {
    cleanText: joined,
    flagged,
    risk,
    reasons: Array.from(new Set(reasons)).slice(0, 6),
    neutralizedCount: Number(scan.tagsNeutralized || 0) + Number(scan.hiddenCharsStripped || 0) + htmlStripped + redactedLines,
  };
}

export function buildWebConnectorTypedPayload({
  pageTitle = "",
  canonicalUrl = "",
  contentType = "article",
  summaryBullets = [],
  keyEntities = [],
  hits = [],
  injectionGuard,
  allowLoopbackForTest = false,
}: {
  pageTitle?: string;
  canonicalUrl?: string;
  contentType?: "article" | "portal" | "form" | "docs" | "other";
  summaryBullets?: string[];
  keyEntities?: Array<{ kind: string; value: string }>;
  hits?: SearchHit[];
  injectionGuard?: WebInjectionGuardSummary;
  allowLoopbackForTest?: boolean;
}): WebFidesTypedPayload {
  const safeCanon =
    canonicalUrl && validatePublicWebUrl(canonicalUrl, { allowLoopbackForTest }).ok
      ? canonicalUrl.slice(0, 512)
      : "";
  const safeBullets = (Array.isArray(summaryBullets) ? summaryBullets : [])
    .map(b => sanitizeWebEvidenceField(b, { maxChars: 260, fieldName: "summary_bullet" }).cleanText)
    .filter(Boolean)
    .slice(0, 8);
  const safeEntities = (Array.isArray(keyEntities) ? keyEntities : [])
    .map(e => ({
      kind: sanitizeRankerText(e?.kind || "", 48),
      value: sanitizeWebEvidenceField(e?.value || "", { maxChars: 160, fieldName: "entity" }).cleanText,
    }))
    .filter(e => e.kind && e.value)
    .slice(0, 12);
  const safeLinks: Array<{ label: string; url: string; untrustedCandidate: true }> = [];
  for (const h of (Array.isArray(hits) ? hits : []).slice(0, 12)) {
    const u = String(h?.canonicalUrl || h?.url || "").trim();
    if (!u || !validatePublicWebUrl(u, { allowLoopbackForTest }).ok) continue;
    safeLinks.push({
      label: sanitizeRankerText(h?.citeKey ? `[${h.citeKey}] ${h.title || h.domain || u}` : h?.title || u, 80) || "link",
      url: u.slice(0, 512),
      untrustedCandidate: true,
    });
  }
  const suspicious = Boolean(injectionGuard?.flagged);
  return {
    pageTitle: sanitizeRankerText(pageTitle || "Real-Time Web Evidence", 180),
    canonicalUrl: safeCanon,
    contentType,
    summaryBullets: safeBullets,
    keyEntities: safeEntities,
    extractedLinks: safeLinks,
    interactiveHint: "",
    suspiciousDirectivesDetected: suspicious,
    suspiciousReason: suspicious ? (injectionGuard?.reasons || []).join("; ").slice(0, 200) : "",
  };
}

export function assignWebCiteKeys(rawHits: Array<Partial<SearchHit>> = []): SearchHit[] {
  const seenUrls = new Set<string>();
  const out: SearchHit[] = [];
  for (const item of Array.isArray(rawHits) ? rawHits : []) {
    const url = String(item?.url || "").trim();
    if (!url) continue;
    const canonicalUrl = canonicalizeWebSearchUrl(String(item?.canonicalUrl || url)) || url;
    if (seenUrls.has(canonicalUrl)) continue;
    seenUrls.add(canonicalUrl);
    const index = out.length + 1;
    const pubDate = String(item?.publishedDate || item?.publishedAt || "").trim();
    const quoteSpan = item?.quoteSpan
      ? sanitizeWebEvidenceField(item.quoteSpan, { maxChars: 360, fieldName: "quote_span" }).cleanText
      : "";
    out.push({
      id: `web-${index}`,
      index,
      citeKey: `W${index}`,
      title: sanitizeRankerText(String(item?.title || extractDomainFromUrl(url) || url), 180) || url.slice(0, 180),
      url,
      canonicalUrl,
      domain: String(item?.domain || extractDomainFromUrl(url)),
      snippet: sanitizeWebEvidenceField(String(item?.snippet || ""), { maxChars: 320, fieldName: "snippet" }).cleanText,
      ...(pubDate ? { publishedAt: pubDate, publishedDate: pubDate } : {}),
      provider: (item?.provider || "gemini_grounding") as WebSearchProvider,
      ...(item?.score !== undefined ? { score: item.score } : {}),
      ...(quoteSpan ? { quoteSpan } : {}),
      ...(Number.isFinite(Number(item?.quoteOffset)) && Number(item?.quoteOffset) >= 0
        ? { quoteOffset: Math.round(Number(item.quoteOffset)) }
        : {}),
      ...(Number.isFinite(Number(item?.quoteLength)) && Number(item?.quoteLength) >= 0
        ? { quoteLength: Math.round(Number(item.quoteLength)) }
        : {}),
      ...(item?.quoteFingerprint ? { quoteFingerprint: String(item.quoteFingerprint) } : {}),
      ...(item?.contentFingerprint ? { contentFingerprint: String(item.contentFingerprint) } : {}),
      ...(item?.prefetched !== undefined ? { prefetched: Boolean(item.prefetched) } : {}),
      ...(item?.subQueryMatches ? { subQueryMatches: Number(item.subQueryMatches) } : {}),
      ...(item?.recencyScore !== undefined ? { recencyScore: Number(item.recencyScore) } : {}),
      ...(item?.chamferScore !== undefined ? { chamferScore: Number(item.chamferScore) } : {}),
      ...(item?.rrfScore !== undefined ? { rrfScore: Number(item.rrfScore) } : {}),
      ...(item?.riskScore !== undefined ? { riskScore: Number(item.riskScore) } : {}),
      ...(Number.isFinite(Number(item?.authorityScore)) ? { authorityScore: Number(item.authorityScore) } : {}),
      ...(item?.authorityTier ? { authorityTier: item.authorityTier } : {}),
      ...(typeof item?.llmVerified === "boolean" ? { llmVerified: item.llmVerified } : {}),
      ...(typeof item?.debiasedConsensus === "boolean" ? { debiasedConsensus: item.debiasedConsensus } : {}),
      ...(item?.syllabusMeta ? { syllabusMeta: item.syllabusMeta } : {}),
    });
  }
  return out;
}

export function computeContentFingerprint(text = ""): string {
  const s = String(text || "");
  let hash = 0x811c9dc5;
  for (let i = 0; i < s.length; i += 1) {
    hash ^= s.charCodeAt(i);
    hash = Math.imul(hash, 0x01000193) >>> 0;
  }
  return `fp-${s.length}-${hash.toString(16).padStart(8, "0")}`;
}

export interface TemporalWebSearchPolicy {
  hasTemporalCue: boolean;
  explicitRecencyDays: number;
  effectiveRecencyDays: number;
  recencyBoost: number;
  recencyHalfLifeDays: number;
  staticityTier: WebStaticityTier;
  ttlMs: number;
  cueReason: string;
}

const STATIC_WEB_URL_RE =
  /(?:^https?:\/\/(?:arxiv\.org\/(?:abs|pdf|html)\/|www\.rfc-editor\.org\/|datatracker\.ietf\.org\/|www\.w3\.org\/TR\/|doi\.org\/)|\.pdf(?:$|\?))/i;
const VOLATILE_WEB_URL_RE =
  /(?:^https?:\/\/(?:status\.|finance\.|news\.|live\.|weather\.)|\/(?:live|breaking|ticker|prices?|changelog|releases|status)(?:\/|$|\?))/i;

export function inferTemporalWebSearchPolicy({
  query = "",
  recencyDays = 0,
  nowMs = Date.now(),
}: {
  query?: string;
  recencyDays?: number;
  nowMs?: number;
} = {}): TemporalWebSearchPolicy {
  const q = String(query || "").trim();
  const explicitRecencyDays = Number.isFinite(Number(recencyDays)) && Number(recencyDays) >= 1
    ? Math.min(3650, Math.round(Number(recencyDays)))
    : 0;
  const cue = detectTemporalRecencyQuery(q, nowMs);
  const hasTemporalCue = Boolean(explicitRecencyDays > 0 || cue.hasRecencyCue);

  let effectiveRecencyDays = explicitRecencyDays;
  if (effectiveRecencyDays <= 0 && cue.hasRecencyCue) {
    effectiveRecencyDays = cue.inferredRecencyDays || (cue.inferredHalfLifeDays <= 14 ? 14 : 30);
  }

  let recencyBoost = 0;
  let recencyHalfLifeDays = 30;
  let staticityTier: WebStaticityTier = "semi_static";
  let ttlMs = 15 * 60 * 1000;
  let cueReason = cue.cueReason || "evergreen_semi_static";

  if (cue.volatilityTier === "volatile" || (explicitRecencyDays > 0 && explicitRecencyDays <= 2)) {
    recencyBoost = 0.28;
    recencyHalfLifeDays = 3;
    staticityTier = "volatile";
    ttlMs = 45 * 1000;
    cueReason = explicitRecencyDays > 0 && explicitRecencyDays <= 2 && cue.volatilityTier !== "volatile"
      ? "explicit_volatile_recency"
      : "volatile_live_cue";
    if (effectiveRecencyDays <= 0) effectiveRecencyDays = 1;
  } else if (hasTemporalCue) {
    recencyBoost = 0.18;
    recencyHalfLifeDays = cue.hasRecencyCue
      ? cue.inferredHalfLifeDays
      : effectiveRecencyDays <= 14
        ? 10
        : 21;
    staticityTier = effectiveRecencyDays > 0 && effectiveRecencyDays <= 7 ? "volatile" : "semi_static";
    ttlMs = staticityTier === "volatile" ? 60 * 1000 : 15 * 60 * 1000;
    cueReason = explicitRecencyDays > 0 ? "explicit_recency_window" : cue.cueReason;
  } else if (cue.volatilityTier === "static_immutable") {
    staticityTier = "static_immutable";
    ttlMs = 24 * 60 * 60 * 1000;
    cueReason = "archival_spec_query";
  }

  return {
    hasTemporalCue,
    explicitRecencyDays,
    effectiveRecencyDays,
    recencyBoost,
    recencyHalfLifeDays,
    staticityTier,
    ttlMs,
    cueReason,
  };
}

export function classifyWebUrlStaticityTier(rawUrl = ""): { tier: WebStaticityTier; ttlMs: number } {
  const clean = String(rawUrl || "").trim();
  if (!clean) return { tier: "semi_static", ttlMs: 15 * 60 * 1000 };
  if (STATIC_WEB_URL_RE.test(clean)) {
    return { tier: "static_immutable", ttlMs: 24 * 60 * 60 * 1000 };
  }
  if (VOLATILE_WEB_URL_RE.test(clean)) {
    return { tier: "volatile", ttlMs: 45 * 1000 };
  }
  return { tier: "semi_static", ttlMs: 15 * 60 * 1000 };
}

export function resolvePassageStaticityPolicy(
  rawUrl = "",
  focusQuery = "",
  nowMs = Date.now()
): { tier: WebStaticityTier; ttlMs: number } {
  const urlTier = classifyWebUrlStaticityTier(rawUrl);
  const fq = String(focusQuery || "").trim();
  if (!fq || urlTier.tier === "static_immutable") {
    return urlTier;
  }
  const qPolicy = inferTemporalWebSearchPolicy({ query: fq, nowMs });
  if (qPolicy.staticityTier === "volatile") {
    return {
      tier: "volatile",
      ttlMs: Math.min(urlTier.ttlMs, qPolicy.ttlMs),
    };
  }
  return urlTier;
}

export function canonicalizeWebSearchUrl(rawUrl = ""): string {
  const s = String(rawUrl || "").trim();
  if (!s || /[\u0000-\u001f\u007f]/.test(s) || !URL.canParse(s)) return "";
  const parsed = new URL(s);
  if (parsed.protocol !== "http:" && parsed.protocol !== "https:") return "";
  parsed.hostname = parsed.hostname.replace(/^www\./i, "");
  parsed.hash = "";
  for (const key of Array.from(parsed.searchParams.keys())) {
    if (/^(?:utm_|fbclid$|gclid$|mc_cid$|mc_eid$|ref$)/i.test(key)) {
      parsed.searchParams.delete(key);
    }
  }
  const cleanPath = parsed.pathname.length > 1 ? parsed.pathname.replace(/\/+$/, "") : parsed.pathname;
  parsed.pathname = cleanPath;
  return parsed.toString();
}


export function isLikelyEmptySpaHtml(rawHtml = "", extractedMarkdown = ""): boolean {
  const html = String(rawHtml || "");
  const md = String(extractedMarkdown || "").trim();
  if (md.length >= 240) return false;
  if (!html) return false;
  const hasEmptyContainer =
    /<div[^>]*\sid=["'](?:root|app|__next|__nuxt)["'][^>]*>\s*(?:<!--[\s\S]*?-->\s*)*<\/div>/i.test(html) ||
    /<app-root[^>]*>\s*(?:<!--[\s\S]*?-->\s*)*<\/app-root>/i.test(html) ||
    /\bdata-reactroot(?:=["']["'])?[^>]*>\s*<\/[a-z0-9-]+>/i.test(html);
  const hasJsGateBanner = /enable\s+javascript|javascript\s+is\s+required|please\s+turn\s+on\s+javascript/i.test(html);
  const hasCsrMarkers =
    (/<script[^>]+id=["']__NEXT_DATA__["'][^>]*>/i.test(html) ||
      /\b(?:__INITIAL_STATE__|__NUXT__|__VITE__|data-server-rendered=["']false["'])/i.test(html)) &&
    md.length < 140;
  const hasMinimalScriptShell = /<script\b/i.test(html) && md.length < 120;
  return hasEmptyContainer || hasJsGateBanner || hasCsrMarkers || hasMinimalScriptShell;
}

export function buildWebIdfMap(items: any[] = []): Record<string, number> {
  const N = Array.isArray(items) ? items.length : 0;
  const df: Record<string, number> = Object.create(null);
  for (let i = 0; i < N; i += 1) {
    const prep = prepItemBm25(items[i] || {});
    const seen = new Set<string>(prep.allWordArr || []);
    for (const w of seen) {
      df[w] = (df[w] || 0) + 1;
    }
  }
  const idf: Record<string, number> = Object.create(null);
  for (const [w, count] of Object.entries(df)) {
    idf[w] = Math.max(0.5, Math.log(1 + (N - count + 0.5) / (count + 0.5)));
  }
  return idf;
}

function collectSentenceSpansWithOffsets(text = ""): Array<{ start: number; end: number; text: string }> {
  const src = String(text || "");
  if (!src) return [];
  const spans: Array<{ start: number; end: number; text: string }> = [];
  const lineRe = /[^\n]+/g;
  let lineMatch: RegExpExecArray | null;
  while ((lineMatch = lineRe.exec(src)) !== null) {
    const lineStart = lineMatch.index;
    const lineStr = lineMatch[0];
    // Trim leading markdown heading markers or bullet markers while preserving exact offset in `src`
    let innerOffset = 0;
    const trimmedLeading = lineStr.replace(/^(?:\s+|#+\s+|[-*•]\s+)/, m => {
      innerOffset = m.length;
      return "";
    });
    const absLineStart = lineStart + innerOffset;
    if (!trimmedLeading.trim()) continue;
    let sentStart = 0;
    for (let i = 0; i < trimmedLeading.length; i += 1) {
      const ch = trimmedLeading[i];
      if (ch !== "." && ch !== "!" && ch !== "?") continue;
      if (ch === ".") {
        const prev = i > 0 ? trimmedLeading[i - 1] : "";
        const next = i + 1 < trimmedLeading.length ? trimmedLeading[i + 1] : "";
        if ((/\d/.test(prev) && /\d/.test(next)) || (/[A-Za-z0-9]/.test(prev) && /[A-Za-z0-9]/.test(next))) {
          continue;
        }
      }
      let endPos = i + 1;
      while (endPos < trimmedLeading.length && /["')\]]/.test(trimmedLeading[endPos])) {
        endPos += 1;
      }
      if (endPos < trimmedLeading.length && !/\s/.test(trimmedLeading[endPos])) {
        continue;
      }
      let sStart = absLineStart + sentStart;
      let sEnd = absLineStart + endPos;
      while (sStart < sEnd && /\s/.test(src[sStart])) sStart += 1;
      while (sEnd > sStart && /\s/.test(src[sEnd - 1])) sEnd -= 1;
      if (sEnd > sStart) {
        const seg = src.slice(sStart, sEnd);
        if (!WEB_NAV_BOILERPLATE_LINE_RE.test(seg) && !WEB_MD_LINK_ONLY_LINE_RE.test(seg)) {
          spans.push({ start: sStart, end: sEnd, text: seg });
        }
      }
      sentStart = endPos;
      i = endPos - 1;
    }
    if (sentStart < trimmedLeading.length) {
      let sStart = absLineStart + sentStart;
      let sEnd = absLineStart + trimmedLeading.length;
      while (sStart < sEnd && /\s/.test(src[sStart])) sStart += 1;
      while (sEnd > sStart && /\s/.test(src[sEnd - 1])) sEnd -= 1;
      if (sEnd > sStart) {
        const seg = src.slice(sStart, sEnd);
        if (!WEB_NAV_BOILERPLATE_LINE_RE.test(seg) && !WEB_MD_LINK_ONLY_LINE_RE.test(seg)) {
          spans.push({ start: sStart, end: sEnd, text: seg });
        }
      }
    }
  }
  return spans;
}

function clampVerbatimRange(src: string, start: number, end: number, maxChars: number): { start: number; end: number; text: string } {
  let s = Math.max(0, start);
  let e = Math.min(src.length, end);
  while (s < e && /\s/.test(src[s])) s += 1;
  while (e > s && /\s/.test(src[e - 1])) e -= 1;
  if (e - s > maxChars) {
    let clippedEnd = s + maxChars;
    const lastSpace = src.lastIndexOf(" ", clippedEnd);
    if (lastSpace > s + Math.floor(maxChars * 0.55)) {
      clippedEnd = lastSpace;
    }
    e = Math.max(s, clippedEnd);
    while (e > s && /\s/.test(src[e - 1])) e -= 1;
  }
  return { start: s, end: e, text: src.slice(s, e) };
}

export function verifyQuoteSpanInSource(
  quoteSpan = "",
  sourceText = "",
  { maxChars = 320, expandToSentence = false }: { maxChars?: number; expandToSentence?: boolean } = {}
): {
  present: boolean;
  offset: number;
  length: number;
  verbatimSpan: string;
  expandedSentence: string;
} {
  const src = String(sourceText || "");
  const cleanQuote = String(quoteSpan || "").trim();
  const cap = Math.max(60, Math.min(600, Number(maxChars) || 320));
  if (!src || !cleanQuote) {
    return { present: false, offset: -1, length: 0, verbatimSpan: "", expandedSentence: "" };
  }
  let idx = src.indexOf(cleanQuote);
  if (idx < 0) {
    idx = src.toLowerCase().indexOf(cleanQuote.toLowerCase());
  }
  if (idx < 0) {
    return { present: false, offset: -1, length: 0, verbatimSpan: "", expandedSentence: "" };
  }
  const exactRange = clampVerbatimRange(src, idx, idx + cleanQuote.length, cap);
  let expandedRange = exactRange;
  const spans = collectSentenceSpansWithOffsets(src);
  const containing = spans.find(sp => sp.start <= exactRange.start && sp.end >= exactRange.end);
  if (containing) {
    const exp = clampVerbatimRange(src, containing.start, containing.end, cap);
    if (exp.text.length >= exactRange.text.length && exp.text.includes(exactRange.text)) {
      expandedRange = exp;
    }
  }
  const chosen = expandToSentence ? expandedRange : exactRange;
  return {
    present: true,
    offset: chosen.start,
    length: chosen.text.length,
    verbatimSpan: chosen.text,
    expandedSentence: expandedRange.text,
  };
}

export function locateVerbatimQuoteSpan({
  sourceText = "",
  query = "",
  preferredSpan = "",
  maxChars = 320,
  expandToSentence = false,
}: {
  sourceText?: string;
  query?: string;
  preferredSpan?: string;
  maxChars?: number;
  expandToSentence?: boolean;
} = {}): LocatedQuoteSpan {
  const src = String(sourceText || "");
  const contentFingerprint = computeContentFingerprint(src);
  if (!src.trim()) {
    return {
      quoteSpan: "",
      quoteOffset: 0,
      quoteLength: 0,
      quoteFingerprint: computeContentFingerprint(""),
      contentFingerprint,
    };
  }
  const cap = Math.max(60, Math.min(600, Number(maxChars) || 320));
  const cleanPref = String(preferredSpan || "").trim();
  if (cleanPref) {
    const direct = verifyQuoteSpanInSource(cleanPref, src, { maxChars: cap, expandToSentence });
    if (direct.present && direct.verbatimSpan) {
      return {
        quoteSpan: direct.verbatimSpan,
        quoteOffset: direct.offset,
        quoteLength: direct.length,
        quoteFingerprint: computeContentFingerprint(direct.verbatimSpan),
        contentFingerprint,
      };
    }
    if (!String(query || "").trim()) {
      const prefSpans = collectSentenceSpansWithOffsets(cleanPref);
      for (const ps of prefSpans) {
        if (ps.text.length < 18) continue;
        const subMatch = verifyQuoteSpanInSource(ps.text, src, { maxChars: cap, expandToSentence });
        if (subMatch.present && subMatch.verbatimSpan) {
          return {
            quoteSpan: subMatch.verbatimSpan,
            quoteOffset: subMatch.offset,
            quoteLength: subMatch.length,
            quoteFingerprint: computeContentFingerprint(subMatch.verbatimSpan),
            contentFingerprint,
          };
        }
      }
    }
  }

  const spans = collectSentenceSpansWithOffsets(src);
  const cleanQ = String(query || "").trim();
  if (spans.length > 0) {
    const { origTokens, synTokens } = cleanQ ? tokenizeQuery(cleanQ) : { origTokens: [], synTokens: [] };
    const scalars = cleanQ ? extractClaimScalarTokens(cleanQ) : [];
    const qLow = cleanQ.toLowerCase();

    const scoreSpanText = (segText: string): number => {
      if (!cleanQ || !origTokens.length) {
        return segText.length >= 30 && segText.length <= cap ? 1.5 : 0.8;
      }
      const low = segText.toLowerCase();
      let score = 0;
      for (const tok of origTokens) {
        if (low.includes(tok)) score += 3.0;
      }
      for (const syn of synTokens) {
        if (low.includes(syn)) score += 1.2;
      }
      for (const sc of scalars) {
        if (low.includes(sc)) score += 2.6;
      }
      if (qLow.length >= 8 && low.includes(qLow)) score += 4.5;
      if (segText.length >= 32 && segText.length <= cap) score += 0.35;
      return score;
    };

    let bestRange = clampVerbatimRange(src, spans[0].start, spans[0].end, cap);
    let bestScore = -1;
    for (let i = 0; i < spans.length; i += 1) {
      const sp = spans[i];
      const sc1 = scoreSpanText(sp.text);
      if (sc1 > bestScore) {
        bestScore = sc1;
        bestRange = clampVerbatimRange(src, sp.start, sp.end, cap);
      }
      if (i + 1 < spans.length) {
        const next = spans[i + 1];
        const gap = src.slice(sp.end, next.start);
        if (!gap.includes("\n\n") && next.end - sp.start <= cap) {
          const mergedText = src.slice(sp.start, next.end);
          const sc2 = scoreSpanText(mergedText) - 0.15;
          if (sc2 > bestScore) {
            bestScore = sc2;
            bestRange = clampVerbatimRange(src, sp.start, next.end, cap);
          }
        }
      }
    }
    return {
      quoteSpan: bestRange.text,
      quoteOffset: bestRange.start,
      quoteLength: bestRange.text.length,
      quoteFingerprint: computeContentFingerprint(bestRange.text),
      contentFingerprint,
    };
  }

  const fallback = clampVerbatimRange(src, 0, src.length, cap);
  return {
    quoteSpan: fallback.text,
    quoteOffset: fallback.start,
    quoteLength: fallback.text.length,
    quoteFingerprint: computeContentFingerprint(fallback.text),
    contentFingerprint,
  };
}

export function extractBestQuoteSpan(text = "", query = "", maxChars = 280): string {
  const located = locateVerbatimQuoteSpan({ sourceText: String(text || ""), query, maxChars });
  if (located.quoteSpan) return located.quoteSpan;
  const clean = sanitizeRankerText(String(text || ""), 2400).trim();
  if (!clean) return "";
  const cap = Math.max(80, Math.min(600, Number(maxChars) || 280));
  const cleanQ = String(query || "").trim();
  if (!cleanQ) return clean.slice(0, cap).trim();
  const { origTokens, synTokens } = tokenizeQuery(cleanQ);
  if (!origTokens.length) return clean.slice(0, cap).trim();
  const isolated = isolateSentencesInBlock(clean, origTokens, synTokens, cleanQ.toLowerCase(), cap);
  return String(isolated || clean.slice(0, cap)).trim();
}

export const WEB_NAV_BOILERPLATE_LINE_RE =
  /^(?:[-*•|]\s*)?(?:skip\s+to\s+(?:main\s+)?content|table\s+of\s+contents|accept\s+(?:all\s+)?cookies?|manage\s+cookies?|cookie\s+(?:policy|settings|preferences)|privacy\s+policy|terms\s+(?:of\s+(?:use|service)|and\s+conditions)|sign\s+(?:in|up)|log\s*(?:in|out)|subscribe\s+to\s+(?:our\s+)?newsletter|follow\s+us\s+on|share\s+this\s+(?:article|post)|all\s+rights\s+reserved|copyright\s+©?|advertisement|sponsored\s+content|menu|navigation|breadcrumb|home\s*>\s*|read\s+more\b)/i;
export const WEB_MD_LINK_ONLY_LINE_RE = /^\s*(?:[-*•]|\d+[.)])?\s*\[[^\]]{1,42}\]\([^)]+\)\s*(?:[|·•\/]\s*\[[^\]]{1,42}\]\([^)]+\)\s*)*$/;
export const WEB_BOILERPLATE_HEADING_RE =
  /^#+\s*(?:navigation|nav|menu|footer|sidebar|related\s+(?:articles?|posts?|links?|stories?)|cookie(?:\s+(?:policy|settings))?|newsletter|subscribe|comments?|table\s+of\s+contents|share|advertisement)\b/i;


export function extractClaimScalarTokens(text: string = ""): string[] {
  const matches = String(text || "").match(
    /(?:[$€£₹]\s*\d+(?:[.,]\d+)?(?:\s*(?:k|m|b|bn|mn|cr|crore|lakh|lakhs|million|billion))?|\d+(?:\.\d+)?\s*%|\bv?\d+\.\d+(?:\.\d+)?\b|\b20\d{2}\b|\b\d+(?:\.\d+)?\s*(?:ms|s|gb|mb|tb|months?|years?|days?)\b)/gi
  );
  if (!matches) return [];
  return Array.from(
    new Set(matches.map(m => m.toLowerCase().replace(/\s+/g, "")))
  );
}

