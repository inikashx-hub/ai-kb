// MisEdu-RAG (arXiv:2604.04036) + MiRAGE (arXiv:2511.01182) Dual-Hypergraph Index.
// Links concept hyperedges (formulas/rules/circulars) with error-instance hyperedges
// ([TRACK | ...] learner mistakes + MCP web-extracted distractor/trap patterns).
// Runtime-agnostic pure TypeScript (zero node:* imports, zero DOM APIs, zero `any`).

export type ErrorCategory =
  | "Conceptual"
  | "Calculation"
  | "Time-Trap"
  | "Reading"
  | "Guessing"
  | "Unknown";

export type ConfidenceLevel = "High" | "Med" | "Low" | "";

export type TrackSourceKind =
  | "track_tag"
  | "mentor_profile"
  | "radar"
  | "web_trap"
  | "session_log";

export interface ConceptHyperedge {
  id: string;
  label: string;
  subject: string;
  concepts: string[];
  normalizedTerms: string[];
  contrastPair?: [string, string];
  source: "canonical" | "kb" | "web";
}

export interface ErrorInstanceNode {
  id: string;
  subject: string;
  topic: string;
  normalizedTopic: string;
  errorType: ErrorCategory;
  conf: ConfidenceLevel;
  action: string;
  platform: string;
  date: string;
  source: TrackSourceKind;
  count: number;
  linkedConcepts: string[];
  trapSummary: string;
}

export interface TrapPattern {
  id: string;
  subject: string;
  topic: string;
  normalizedTopic: string;
  errorType: ErrorCategory;
  trapText: string;
  pairSource: string;
  pairTarget: string;
  sourceUrl: string;
  sourceTitle: string;
  date: string;
  linkedConcepts: string[];
  occurrences: number;
}

export interface ErrorHyperedge {
  id: string;
  label: string;
  subject: string;
  normalizedTopic: string;
  errorType: ErrorCategory;
  errorInstanceIds: string[];
  trapIds: string[];
  conceptHyperedgeIds: string[];
  highConfCount: number;
  totalCount: number;
  weight: number;
  latestDate: string;
  topAction: string;
  topTrap: string;
}

export interface DualHypergraphBridgeEdge {
  id: string;
  conceptHyperedgeId: string;
  errorHyperedgeId: string;
  weight: number;
  highConfBoost: boolean;
  reason: string;
}

export interface DualHypergraphStats {
  conceptHyperedgeCount: number;
  errorInstanceCount: number;
  highConfCount: number;
  webTrapCount: number;
  errorHyperedgeCount: number;
  bridgeEdgeCount: number;
  updatedAt: string;
}

export interface DualHypergraphIndex {
  version: number;
  conceptHyperedges: ConceptHyperedge[];
  errorInstances: ErrorInstanceNode[];
  webTraps: TrapPattern[];
  errorHyperedges: ErrorHyperedge[];
  bridgeEdges: DualHypergraphBridgeEdge[];
  stats: DualHypergraphStats;
}

export interface ConceptInputGroup {
  id?: string;
  label?: string;
  subject?: string;
  concepts: string[];
  contrastPair?: [string, string];
  source?: "canonical" | "kb" | "web";
}

export interface BuildDualHypergraphInput {
  tracks?: Array<Partial<ErrorInstanceNode> & { topic?: string; subject?: string }>;
  webTraps?: TrapPattern[];
  concepts?: ConceptInputGroup[];
  existingIndex?: DualHypergraphIndex | null;
  includeCanonicalConcepts?: boolean;
  nowMs?: number;
}

export interface LookupUnitMisconceptionsInput {
  title?: string;
  topicKey?: string;
  subject?: string;
  keywords?: string[];
  concepts?: string[];
  limit?: number;
  nowMs?: number;
}

export interface MatchedErrorView {
  id: string;
  topic: string;
  subject: string;
  errorType: ErrorCategory;
  conf: ConfidenceLevel;
  action: string;
  date: string;
  count: number;
  score: number;
}

export interface MatchedTrapView {
  id: string;
  trapText: string;
  errorType: ErrorCategory;
  pairTarget: string;
  sourceUrl: string;
  sourceTitle: string;
  score: number;
}

export interface UnitMisconceptionOverlay {
  conceptHyperedgeIds: string[];
  confusableNeighbor: string;
  hasHighConfMistake: boolean;
  dominantErrorType: ErrorCategory;
  exactTrap: string;
  actionDrill: string;
  diagnosticPrompt: string;
  matchedErrors: MatchedErrorView[];
  matchedTraps: MatchedTrapView[];
  score: number;
}

export const CANONICAL_ERROR_CATEGORIES: readonly ErrorCategory[] = [
  "Conceptual",
  "Calculation",
  "Time-Trap",
  "Reading",
  "Guessing",
];

export const DEFAULT_BANKING_CONCEPT_HYPEREDGES: readonly ConceptHyperedge[] = [
  {
    id: "concept:ga:laf-corridor-sdf",
    label: "LAF Corridor: SDF vs Reverse Repo",
    subject: "general awareness",
    concepts: [
      "standing deposit facility",
      "sdf",
      "reverse repo",
      "fixed reverse repo",
      "laf corridor",
      "collateral",
    ],
    normalizedTerms: ["standing deposit facility", "sdf", "reverse repo", "laf", "collateral"],
    contrastPair: ["SDF (no collateral)", "Reverse Repo (collateralized)"],
    source: "canonical",
  },
  {
    id: "concept:ga:policy-rates",
    label: "RBI Policy Rates: Repo, MSF & Bank Rate",
    subject: "general awareness",
    concepts: ["repo rate", "msf", "marginal standing facility", "bank rate", "mpc"],
    normalizedTerms: ["repo", "repo rate", "msf", "marginal standing facility", "bank rate", "mpc"],
    contrastPair: ["Repo Rate", "MSF / Bank Rate"],
    source: "canonical",
  },
  {
    id: "concept:ga:reserve-ratios",
    label: "Reserve Ratios: CRR vs SLR",
    subject: "general awareness",
    concepts: ["crr", "cash reserve ratio", "slr", "statutory liquidity ratio", "ndtl"],
    normalizedTerms: ["crr", "cash reserve ratio", "slr", "statutory liquidity ratio", "ndtl"],
    contrastPair: ["CRR (cash w/ RBI)", "SLR (liquid assets w/ bank)"],
    source: "canonical",
  },
  {
    id: "concept:ga:psl-subtargets",
    label: "Priority Sector Lending Sub-Targets",
    subject: "general awareness",
    concepts: ["psl", "priority sector lending", "smf", "small and marginal farmers", "weaker sections", "anbc"],
    normalizedTerms: ["psl", "priority sector lending", "smf", "weaker sections", "anbc"],
    contrastPair: ["PSL SMF (10%)", "Weaker Sections (12%)"],
    source: "canonical",
  },
  {
    id: "concept:ga:basel-capital",
    label: "Basel III Capital Buffers",
    subject: "general awareness",
    concepts: ["basel", "basel iii", "cet1", "ccb", "tier 1", "crar", "rwa"],
    normalizedTerms: ["basel", "cet1", "ccb", "tier 1", "crar", "rwa"],
    contrastPair: ["CET1 (5.5%)", "CCB (2.5%)"],
    source: "canonical",
  },
  {
    id: "concept:quant:si-ci",
    label: "Simple vs Compound Interest Difference",
    subject: "quant",
    concepts: ["simple interest", "compound interest", "si", "ci", "effective rate", "2yr diff", "3yr diff"],
    normalizedTerms: ["simple interest", "compound interest", "si", "ci", "interest"],
    contrastPair: ["SI", "CI (2yr/3yr diff)"],
    source: "canonical",
  },
  {
    id: "concept:quant:percent-base",
    label: "Percentage Change Base vs Successive %",
    subject: "quant",
    concepts: ["percentage", "percent change", "base value", "successive percentage", "data interpretation"],
    normalizedTerms: ["percentage", "percent", "base", "successive"],
    contrastPair: ["% Change Base", "Successive %"],
    source: "canonical",
  },
  {
    id: "concept:quant:profit-discount",
    label: "Markup, Discount & Effective Profit",
    subject: "quant",
    concepts: ["profit", "loss", "markup", "discount", "cost price", "marked price", "selling price"],
    normalizedTerms: ["profit", "loss", "markup", "discount", "marked price"],
    contrastPair: ["Markup / Discount %", "Effective Profit %"],
    source: "canonical",
  },
  {
    id: "concept:quant:ratio-alligation",
    label: "Ratio Bundling vs Mixture Alligation",
    subject: "quant",
    concepts: ["ratio", "mixture", "alligation", "replacement", "concentration"],
    normalizedTerms: ["ratio", "mixture", "alligation", "replacement"],
    contrastPair: ["Ratio bundling", "Alligation cross-rule"],
    source: "canonical",
  },
  {
    id: "concept:quant:work-pipes",
    label: "Time & Work vs Pipes & Cisterns",
    subject: "quant",
    concepts: ["time and work", "pipes", "cistern", "efficiency", "negative rate"],
    normalizedTerms: ["time", "work", "pipes", "cistern", "efficiency"],
    contrastPair: ["Time & Work bundling", "Pipes (+/- rate)"],
    source: "canonical",
  },
  {
    id: "concept:quant:tsd-relative",
    label: "Average Speed vs Relative Speed",
    subject: "quant",
    concepts: ["speed", "distance", "tsd", "boat", "stream", "train", "relative speed", "average speed"],
    normalizedTerms: ["speed", "distance", "tsd", "boat", "stream", "train"],
    contrastPair: ["Average Speed", "Relative Speed"],
    source: "canonical",
  },
  {
    id: "concept:quant:prob-pnc",
    label: "Probability At-Least vs Exact Case",
    subject: "quant",
    concepts: ["probability", "permutation", "combination", "at least", "complement"],
    normalizedTerms: ["probability", "permutation", "combination", "complement"],
    contrastPair: ["At least (complement)", "Exact case"],
    source: "canonical",
  },
  {
    id: "concept:reasoning:syllogism-only-a-few",
    label: "Syllogism: Only a Few vs Only",
    subject: "reasoning",
    concepts: ["syllogism", "only a few", "only", "some not", "possibility", "definite"],
    normalizedTerms: ["syllogism", "only a few", "some not", "possibility", "definite"],
    contrastPair: ["Only a few", "Only"],
    source: "canonical",
  },
  {
    id: "concept:reasoning:inequality-signs",
    label: "Inequality Unknown-Sign Case Split",
    subject: "reasoning",
    concepts: ["inequality", "cross multiply", "unknown sign", "either or", "neither nor"],
    normalizedTerms: ["inequality", "cross multiply", "unknown sign", "either", "neither"],
    contrastPair: ["Unknown-sign cross-multiply", "Sign case-split"],
    source: "canonical",
  },
  {
    id: "concept:reasoning:seating-puzzles",
    label: "Uncertain vs Fixed-Slot Seating",
    subject: "reasoning",
    concepts: ["seating", "puzzle", "floor", "box", "uncertain", "fixed slot"],
    normalizedTerms: ["seating", "puzzle", "floor", "box", "uncertain"],
    contrastPair: ["Uncertain seating/floor", "Fixed-slot seating"],
    source: "canonical",
  },
  {
    id: "concept:english:quantifiers",
    label: "Quantifiers: Few/Little vs Fewer/Less",
    subject: "english",
    concepts: ["quantifier", "few", "little", "fewer", "less", "countable", "uncountable"],
    normalizedTerms: ["quantifier", "few", "little", "fewer", "less"],
    contrastPair: ["Few / Little", "Fewer / Less"],
    source: "canonical",
  },
  {
    id: "concept:english:inversion",
    label: "Negative-Adverb Inversion",
    subject: "english",
    concepts: ["inversion", "rarely", "hardly", "seldom", "scarcely", "never", "auxiliary"],
    normalizedTerms: ["inversion", "rarely", "hardly", "seldom", "scarcely", "never"],
    contrastPair: ["Negative-adverb inversion", "Standard S-V order"],
    source: "canonical",
  },
  {
    id: "concept:english:latinate-comparative",
    label: "Latinate Comparatives (-ior + to)",
    subject: "english",
    concepts: ["latinate", "senior", "junior", "preferable", "inferior", "superior", "comparative"],
    normalizedTerms: ["latinate", "senior", "junior", "preferable", "comparative"],
    contrastPair: ["Latinate (-ior + to)", "Standard (-er + than)"],
    source: "canonical",
  },
];

const STOP_WORDS: readonly string[] = [
  "the", "and", "for", "with", "from", "into", "that", "this", "when", "then",
  "than", "also", "very", "only", "over", "under", "about", "after", "before",
  "between", "against", "during", "within", "without", "your", "their", "have",
  "has", "had", "was", "were", "are", "not", "but", "can", "will", "would",
  "should", "could", "must", "may", "might", "each", "both", "such", "more",
  "most", "some", "any", "all", "one", "two", "sbi", "po", "exam", "prelims",
  "mains", "question", "questions", "rule", "rules", "topic", "concept",
  "error", "errors", "mistake", "mistakes", "trap", "traps", "study", "unit",
];

const TRACK_TAG_REGEX = /\[TRACK\s*\|([^\]]+)\]/gi;

function normText(raw: string): string {
  return String(raw || "")
    .toLowerCase()
    .replace(/[^a-z0-9%+/.\s-]+/g, " ")
    .replace(/\s+/g, " ")
    .trim();
}

export function normalizeConceptId(raw: string): string {
  return String(raw || "")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "");
}

function normalizeSubject(raw: string): string {
  const clean = normText(raw).replace(/-/g, " ");
  if (!clean || clean === "all study" || clean === "all" || clean === "study" || clean === "general" || clean === "mixed") {
    return "";
  }
  if (
    clean.includes("quant") ||
    clean.includes("math") ||
    clean === "di" ||
    clean.includes("data interpretation") ||
    clean.includes("arithmetic")
  ) {
    return "quant";
  }
  if (clean.includes("reason") || clean === "lr" || clean.includes("puzzle") || clean.includes("syllogism")) {
    return "reasoning";
  }
  if (clean.includes("eng") || clean.includes("grammar") || clean.includes("vocab") || clean.includes("reading comprehension")) {
    return "english";
  }
  if (
    clean === "ga" ||
    clean.includes("general awareness") ||
    clean.includes("banking") ||
    clean.includes("financial") ||
    clean.includes("monetary") ||
    clean.includes("rbi") ||
    clean.includes("economy") ||
    clean.includes("descriptive")
  ) {
    return "general awareness";
  }
  return clean;
}

export function normalizeErrorCategory(raw: string): ErrorCategory {
  const clean = normText(raw);
  if (!clean) return "Unknown";
  if (clean.includes("concept") || clean.includes("formula") || clean.includes("logic") || clean.includes("rule") || clean.includes("confus")) {
    return "Conceptual";
  }
  if (clean.includes("calc") || clean.includes("arith") || clean.includes("sign") || clean.includes("silly") || clean.includes("decimal") || clean.includes("base")) {
    return "Calculation";
  }
  if (clean.includes("time") || clean.includes("speed") || clean.includes("pace") || clean.includes("slow") || clean.includes("skip")) {
    return "Time-Trap";
  }
  if (clean.includes("read") || clean.includes("misread") || clean.includes("wording") || clean.includes("statement") || clean.includes("negat")) {
    return "Reading";
  }
  if (clean.includes("guess") || clean.includes("fluke") || clean.includes("blind") || clean.includes("random")) {
    return "Guessing";
  }
  return "Unknown";
}

export function normalizeConfidenceLevel(raw: string): ConfidenceLevel {
  const clean = normText(raw);
  if (!clean) return "";
  if (clean.startsWith("hi") || clean.includes("sure")) return "High";
  if (clean.startsWith("med")) return "Med";
  if (clean.startsWith("lo")) return "Low";
  return "";
}

function normalizeDateIso(raw: string): string {
  const s = String(raw || "").trim();
  if (!s) return "";
  const iso = s.match(/^(\d{4})-(\d{2})-(\d{2})/);
  if (iso) return `${iso[1]}-${iso[2]}-${iso[3]}`;
  const ts = Date.parse(s);
  if (Number.isFinite(ts)) {
    return new Date(ts).toISOString().slice(0, 10);
  }
  return "";
}

function stripFencedCode(md: string): string {
  return String(md || "").replace(/```[\s\S]*?```/g, " ");
}

function isTemplatePlaceholder(val: string): boolean {
  const s = String(val || "").trim();
  if (!s) return true;
  if (/^<[^>]+>$/.test(s)) return true;
  if (s.includes("<Exact Topic>") || s.includes("<Specific 1-line") || s.includes("<Quant/")) return true;
  return false;
}

function tokenizeSignificant(text: string): string[] {
  const raw = normText(text)
    .replace(/[/.+-]+/g, " ")
    .split(/\s+/);
  const out: string[] = [];
  const seen = new Set<string>();
  for (const tok of raw) {
    if (tok.length < 2) continue;
    if (tok.length === 2 && !["si", "ci", "di", "lr", "ga", "ps", "cp", "sp", "mp"].includes(tok)) continue;
    if (STOP_WORDS.includes(tok) || seen.has(tok)) continue;
    seen.add(tok);
    out.push(tok);
  }
  return out;
}

function truncateText(raw: string, maxLen: number): string {
  const clean = String(raw || "").replace(/[|\r\n]+/g, " ").replace(/\s+/g, " ").trim();
  if (clean.length <= maxLen) return clean;
  return clean.slice(0, Math.max(1, maxLen - 1)).trimEnd() + "…";
}

function inferErrorCategoryFromText(text: string): ErrorCategory {
  const low = normText(text);
  if (/(time trap|time-consuming|lengthy|skip first|spend too much time|waste time|speed trap|slow)/.test(low)) {
    return "Time-Trap";
  }
  if (/(calculat|decimal|rounding|percent base|wrong base|denominator|numerator|sign error|arithmetic|plug.?in)/.test(low)) {
    return "Calculation";
  }
  if (/(misread|read carefully|wording|except|not true|incorrect statement|only a few|at least|never assume)/.test(low)) {
    return "Reading";
  }
  if (/(wild guess|negative marking|blind guess|elimination guess)/.test(low)) {
    return "Guessing";
  }
  return "Conceptual";
}

function extractContrastFromText(sentence: string): [string, string] | null {
  const clean = String(sentence || "").replace(/\s+/g, " ").trim();
  const patterns: RegExp[] = [
    /(?:do\s+not|don['’]?t|never|often|frequently|students?\s+(?:often\s+)?)\s*confuse\s+([A-Za-z0-9 %()./&'-]{2,42}?)\s+with\s+([A-Za-z0-9 %()./&'-]{2,42}?)(?:[.,;:!?]|$|\s+(?:as|because|since|while|when|in|for|under|during)\b)/i,
    /([A-Za-z0-9 %()./&'-]{2,42}?)\s+is\s+(?:often\s+)?confused\s+with\s+([A-Za-z0-9 %()./&'-]{2,42}?)(?:[.,;:!?]|$|\s+(?:as|because|since|while|when|in|for|during)\b)/i,
    /([A-Za-z0-9 %()./&'-]{2,42}?)\s+not\s+to\s+be\s+confused\s+with\s+([A-Za-z0-9 %()./&'-]{2,42}?)(?:[.,;:!?]|$|\s+(?:as|because|since|while|when|in|for|during)\b)/i,
    /unlike\s+([A-Za-z0-9 %()./&'-]{2,38}?)\s*,\s*([A-Za-z0-9 %()./&'-]{2,38}?)(?:\s+(?:is|are|does|do|carries|requires|has|uses)\b|[.,;:!?]|$)/i,
    /\b([A-Za-z0-9 %()'-]{2,30})\s+vs\.?\s+([A-Za-z0-9 %()'-]{2,30})\b/i,
  ];
  for (const re of patterns) {
    const m = clean.match(re);
    if (!m) continue;
    const a = String(m[1] || "").trim().replace(/^[,.\s]+|[,.\s]+$/g, "");
    const b = String(m[2] || "").trim().replace(/^[,.\s]+|[,.\s]+$/g, "");
    if (a.length >= 2 && b.length >= 2 && normText(a) !== normText(b)) {
      return [truncateText(a, 46), truncateText(b, 46)];
    }
  }
  return null;
}

function stableErrorNodeId(subject: string, normalizedTopic: string, errorType: ErrorCategory): string {
  const s = normalizeConceptId(subject || "general") || "general";
  const t = normalizeConceptId(normalizedTopic || "general") || "general";
  const e = normalizeConceptId(errorType || "unknown") || "unknown";
  return `err:${s}:${t}:${e}`;
}

function stableTrapId(trapText: string, sourceUrl: string): string {
  const slug = normalizeConceptId(trapText).slice(0, 48) || "trap";
  const srcSlug = normalizeConceptId(sourceUrl).slice(0, 24) || "web";
  return `trap:${slug}:${srcSlug}`;
}

function recencyFactor(dateIso: string, nowMs: number): number {
  if (!dateIso) return 0.72;
  const ts = Date.parse(dateIso);
  if (!Number.isFinite(ts)) return 0.72;
  const ageDays = Math.max(0, (nowMs - ts) / 86_400_000);
  if (ageDays <= 3) return 1.0;
  if (ageDays <= 14) return 0.92;
  if (ageDays <= 45) return 0.78;
  return Math.max(0.45, 0.78 * Math.exp(-(ageDays - 45) / 120));
}

function countPhraseMatch(hayNorm: string, phrase: string): number {
  const p = normText(phrase);
  if (!p) return 0;
  if (p.includes(" ")) {
    return hayNorm.includes(p) ? 2 : 0;
  }
  const re = new RegExp(`\\b${p.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}\\b`);
  return re.test(hayNorm) ? 1 : 0;
}

function findMatchingConceptIds(
  concepts: ConceptHyperedge[],
  subjectNorm: string,
  text: string
): string[] {
  const hay = normText(text);
  if (!hay) return [];
  const scored: Array<{ id: string; score: number }> = [];
  for (const ch of concepts) {
    const chSubj = normalizeSubject(ch.subject);
    let score = 0;
    for (const term of ch.normalizedTerms) {
      score += countPhraseMatch(hay, term);
    }
    if (score === 0) continue;
    if (subjectNorm && chSubj && subjectNorm !== chSubj && score < 2) {
      continue;
    }
    if (subjectNorm && chSubj && subjectNorm === chSubj) score += 1;
    scored.push({ id: ch.id, score });
  }
  scored.sort((a, b) => b.score - a.score);
  return scored.slice(0, 3).map((s) => s.id);
}

export function createEmptyDualHypergraphIndex(nowMs = Date.now()): DualHypergraphIndex {
  return {
    version: 1,
    conceptHyperedges: [],
    errorInstances: [],
    webTraps: [],
    errorHyperedges: [],
    bridgeEdges: [],
    stats: {
      conceptHyperedgeCount: 0,
      errorInstanceCount: 0,
      highConfCount: 0,
      webTrapCount: 0,
      errorHyperedgeCount: 0,
      bridgeEdgeCount: 0,
      updatedAt: new Date(nowMs).toISOString(),
    },
  };
}

export function parseTrackTagEntries(
  markdownText: string,
  meta: { source?: TrackSourceKind; date?: string; defaultSubject?: string } = {}
): ErrorInstanceNode[] {
  const scan = stripFencedCode(markdownText);
  const out: ErrorInstanceNode[] = [];
  const source: TrackSourceKind = meta.source || "track_tag";
  const fallbackDate = normalizeDateIso(meta.date || "");
  const regex = new RegExp(TRACK_TAG_REGEX.source, "gi");
  let match: RegExpExecArray | null;
  while ((match = regex.exec(scan)) !== null) {
    const body = String(match[1] || "");
    const fields: Record<string, string> = {};
    for (const seg of body.split("|")) {
      const colonIdx = seg.indexOf(":");
      if (colonIdx === -1) continue;
      const k = seg.slice(0, colonIdx).trim().toLowerCase();
      const v = seg.slice(colonIdx + 1).trim();
      if (k && v) fields[k] = v;
    }
    const rawSubj = fields.subject || meta.defaultSubject || "";
    const rawTopic = fields.topic || "";
    const rawError = fields.error || "";
    const rawAction = fields.action || "";
    const rawConf = fields.conf || fields.confidence || "";
    if (
      isTemplatePlaceholder(rawSubj) ||
      isTemplatePlaceholder(rawTopic) ||
      (rawError && isTemplatePlaceholder(rawError))
    ) {
      continue;
    }
    const subject = normalizeSubject(rawSubj) || "general awareness";
    const topic = rawTopic.trim();
    const normalizedTopic = normText(topic);
    if (!normalizedTopic) continue;
    const errorType = normalizeErrorCategory(rawError);
    const conf = normalizeConfidenceLevel(rawConf);
    const action = isTemplatePlaceholder(rawAction) ? "" : truncateText(rawAction, 160);
    const platform = isTemplatePlaceholder(fields.platform || "") ? "Self" : truncateText(fields.platform || "Self", 40);
    const date = normalizeDateIso(fields.date || "") || fallbackDate;
    const linkedConcepts = tokenizeSignificant(`${subject} ${topic} ${action}`).slice(0, 8);
    const trapSummary = action
      ? `${errorType}${conf === "High" ? " (High-Conf)" : ""}: ${action}`
      : `${errorType}${conf === "High" ? " (High-Conf)" : ""} trap on ${topic}`;

    out.push({
      id: stableErrorNodeId(subject, normalizedTopic, errorType),
      subject,
      topic,
      normalizedTopic,
      errorType,
      conf,
      action,
      platform,
      date,
      source,
      count: 1,
      linkedConcepts,
      trapSummary: truncateText(trapSummary, 180),
    });
  }
  return out;
}

const TRAP_SIGNAL_RE =
  /\b(common\s+trap|common\s+mistake|frequent(?:ly)?\s+confus\w*|students?\s+(?:often\s+)?confus\w*|watch\s+out|be\s+careful|distractor|pitfall|trick\s+question|edge\s+case|misconception|do\s+not\s+confuse|don['’]?t\s+confuse|not\s+to\s+be\s+confused|negative\s+marking\s+trap|wrong\s+option|often\s+confused\s+with)\b/i;

export function extractWebTrapPatterns(
  text: string,
  meta: {
    url?: string;
    title?: string;
    subject?: string;
    topic?: string;
    syllabusNodes?: string[];
    date?: string;
    maxPatterns?: number;
  } = {}
): TrapPattern[] {
  const cleanText = String(text || "").replace(/\r\n/g, "\n");
  if (!cleanText.trim()) return [];
  const maxPatterns = Math.max(1, Math.min(12, Number(meta.maxPatterns) || 6));
  const title = String(meta.title || "").trim();
  const sourceUrl = String(meta.url || "").trim();
  const subject = normalizeSubject(meta.subject || "") || inferSubjectFromText(`${title} ${cleanText}`);
  const topic = String(meta.topic || title || "General").trim();
  const normalizedTopic = normText(topic) || "general";
  const date = normalizeDateIso(meta.date || "");

  const segments = cleanText
    .split(/(?<=[.!?])\s+|\n+/)
    .map((s) => s.replace(/^[-*#>\d.)\s]+/, "").trim())
    .filter((s) => s.length >= 20 && s.length <= 360);

  const out: TrapPattern[] = [];
  const seen = new Set<string>();
  for (const seg of segments) {
    if (!TRAP_SIGNAL_RE.test(seg)) continue;
    const normSeg = normText(seg);
    if (!normSeg || seen.has(normSeg)) continue;
    seen.add(normSeg);

    const contrast = extractContrastFromText(seg);
    const errorType = inferErrorCategoryFromText(seg);
    const linked = tokenizeSignificant(
      `${topic} ${contrast ? `${contrast[0]} ${contrast[1]}` : ""} ${(meta.syllabusNodes || []).join(" ")} ${seg}`
    ).slice(0, 10);

    out.push({
      id: stableTrapId(seg, sourceUrl),
      subject,
      topic: truncateText(topic, 80),
      normalizedTopic,
      errorType,
      trapText: truncateText(seg, 200),
      pairSource: contrast ? contrast[0] : "",
      pairTarget: contrast ? contrast[1] : "",
      sourceUrl,
      sourceTitle: truncateText(title, 90),
      date,
      linkedConcepts: linked,
      occurrences: 1,
    });
    if (out.length >= maxPatterns) break;
  }
  return out;
}

function inferSubjectFromText(text: string): string {
  const low = normText(text);
  if (/(rbi|repo|sdf|reverse repo|crr|slr|psl|basel|sebi|nabard|ibps|monetary|mpc|inflation|gdp|ndtl|nbfc)/.test(low)) {
    return "general awareness";
  }
  if (/(syllogism|seating|puzzle|inequality|coding decoding|blood relation|direction sense|floor)/.test(low)) {
    return "reasoning";
  }
  if (/(percentage|compound interest|simple interest|alligation|mixture|ratio|profit|discount|time and work|probability|data interpretation|pipes)/.test(low)) {
    return "quant";
  }
  if (/(grammar|phrasal verb|inversion|quantifier|preposition|error spotting|cloze|parajumble|modifier|latinate)/.test(low)) {
    return "english";
  }
  return "general awareness";
}

function mergeErrorInstance(target: ErrorInstanceNode, incoming: ErrorInstanceNode): void {
  target.count += Math.max(1, incoming.count || 1);
  if (incoming.conf === "High" || (incoming.conf === "Med" && target.conf === "Low") || (!target.conf && incoming.conf)) {
    target.conf = incoming.conf;
  }
  if (incoming.date && (!target.date || incoming.date > target.date)) {
    target.date = incoming.date;
  }
  if (incoming.action && (!target.action || incoming.action.length > target.action.length)) {
    target.action = incoming.action;
  }
  const conceptSet = new Set([...target.linkedConcepts, ...incoming.linkedConcepts]);
  target.linkedConcepts = Array.from(conceptSet).slice(0, 12);
  target.trapSummary = truncateText(
    `${target.errorType}${target.conf === "High" ? " (High-Conf)" : ""}: ${target.action || incoming.trapSummary}`,
    180
  );
}

export function buildDualHypergraphIndex(input: BuildDualHypergraphInput = {}): DualHypergraphIndex {
  const nowMs = Number(input.nowMs || Date.now()) || Date.now();
  const existing = input.existingIndex || null;
  const includeCanonical = input.includeCanonicalConcepts !== false;

  // 1. Concept Hypergraph
  const conceptMap = new Map<string, ConceptHyperedge>();
  const addConcept = (edge: ConceptHyperedge) => {
    const id = edge.id || `concept:${normalizeConceptId(edge.subject || "general")}:${normalizeConceptId(edge.label)}`;
    const prev = conceptMap.get(id);
    if (!prev) {
      conceptMap.set(id, {
        ...edge,
        id,
        subject: normalizeSubject(edge.subject) || edge.subject || "general awareness",
        concepts: Array.from(new Set(edge.concepts.map((c) => c.trim()).filter(Boolean))),
        normalizedTerms: Array.from(new Set(edge.normalizedTerms.map((t) => normText(t)).filter(Boolean))),
      });
    } else {
      prev.concepts = Array.from(new Set([...prev.concepts, ...edge.concepts.map((c) => c.trim()).filter(Boolean)]));
      prev.normalizedTerms = Array.from(
        new Set([...prev.normalizedTerms, ...edge.normalizedTerms.map((t) => normText(t)).filter(Boolean)])
      );
      if (!prev.contrastPair && edge.contrastPair) prev.contrastPair = edge.contrastPair;
    }
  };

  if (includeCanonical) {
    for (const c of DEFAULT_BANKING_CONCEPT_HYPEREDGES) addConcept(c);
  }
  for (const c of existing?.conceptHyperedges || []) addConcept(c);
  for (const g of input.concepts || []) {
    if (!Array.isArray(g.concepts) || g.concepts.length === 0) continue;
    const subject = normalizeSubject(g.subject || "") || inferSubjectFromText(g.concepts.join(" "));
    const label = g.label || g.concepts.slice(0, 2).join(" vs ");
    const normTerms = g.concepts.flatMap((c) => [normText(c), ...tokenizeSignificant(c)]);
    addConcept({
      id: g.id || `concept:${normalizeConceptId(subject)}:${normalizeConceptId(label)}`,
      label,
      subject,
      concepts: g.concepts,
      normalizedTerms: normTerms,
      contrastPair: g.contrastPair,
      source: g.source || "kb",
    });
  }

  // 2. Error Instances (from [TRACK | ...], mentor-profile, radar, existing)
  const errorMap = new Map<string, ErrorInstanceNode>();
  const addError = (raw: Partial<ErrorInstanceNode>) => {
    const topic = String(raw.topic || "").trim();
    const normalizedTopic = normText(raw.normalizedTopic || topic);
    if (!normalizedTopic || isTemplatePlaceholder(topic)) return;
    const subject = normalizeSubject(raw.subject || "") || inferSubjectFromText(topic);
    const errorType = normalizeErrorCategory(raw.errorType || "");
    const conf = normalizeConfidenceLevel(raw.conf || "");
    const action = truncateText(String(raw.action || "").trim(), 160);
    const id = raw.id || stableErrorNodeId(subject, normalizedTopic, errorType);
    const normalized: ErrorInstanceNode = {
      id,
      subject,
      topic: truncateText(topic, 90),
      normalizedTopic,
      errorType,
      conf,
      action,
      platform: truncateText(String(raw.platform || "Self"), 40),
      date: normalizeDateIso(raw.date || ""),
      source: raw.source || "track_tag",
      count: Math.max(1, Number(raw.count || 1) || 1),
      linkedConcepts:
        Array.isArray(raw.linkedConcepts) && raw.linkedConcepts.length > 0
          ? raw.linkedConcepts
          : tokenizeSignificant(`${subject} ${topic} ${action}`).slice(0, 8),
      trapSummary: truncateText(
        raw.trapSummary || `${errorType}${conf === "High" ? " (High-Conf)" : ""}: ${action || topic}`,
        180
      ),
    };
    const prev = errorMap.get(id);
    if (!prev) {
      errorMap.set(id, normalized);
    } else {
      mergeErrorInstance(prev, normalized);
    }
  };

  for (const e of existing?.errorInstances || []) addError(e);
  for (const e of input.tracks || []) addError(e);

  // 3. Web Trap / Distractor Patterns
  const trapMap = new Map<string, TrapPattern>();
  const addTrap = (t: TrapPattern) => {
    if (!t || !t.trapText) return;
    const id = t.id || stableTrapId(t.trapText, t.sourceUrl);
    const prev = trapMap.get(id);
    if (!prev) {
      const subject = normalizeSubject(t.subject) || inferSubjectFromText(`${t.topic} ${t.trapText}`);
      trapMap.set(id, {
        ...t,
        id,
        subject,
        normalizedTopic: normText(t.normalizedTopic || t.topic) || "general",
        errorType: normalizeErrorCategory(t.errorType),
        occurrences: Math.max(1, Number(t.occurrences || 1) || 1),
      });
    } else {
      prev.occurrences += Math.max(1, Number(t.occurrences || 1) || 1);
      if (!prev.pairTarget && t.pairTarget) {
        prev.pairSource = t.pairSource;
        prev.pairTarget = t.pairTarget;
      }
      if (t.date && (!prev.date || t.date > prev.date)) prev.date = t.date;
    }

    // Also promote extracted web contrast pairs into the concept hypergraph.
    if (t.pairSource && t.pairTarget) {
      const subj = normalizeSubject(t.subject) || inferSubjectFromText(`${t.pairSource} ${t.pairTarget}`);
      addConcept({
        id: `concept:web:${normalizeConceptId(subj)}:${normalizeConceptId(t.pairSource)}-${normalizeConceptId(t.pairTarget)}`,
        label: `${t.pairSource} vs ${t.pairTarget}`,
        subject: subj,
        concepts: [t.pairSource, t.pairTarget, t.topic],
        normalizedTerms: [
          normText(t.pairSource),
          normText(t.pairTarget),
          ...tokenizeSignificant(`${t.pairSource} ${t.pairTarget}`),
        ],
        contrastPair: [t.pairSource, t.pairTarget],
        source: "web",
      });
    }
  };

  for (const t of existing?.webTraps || []) addTrap(t);
  for (const t of input.webTraps || []) addTrap(t);

  const conceptHyperedges = Array.from(conceptMap.values());
  const errorInstances = Array.from(errorMap.values());
  const webTraps = Array.from(trapMap.values());

  // 4. Build Error-Instance Hyperedges grouped by (subject, normalizedTopic, errorType)
  const ehMap = new Map<string, ErrorHyperedge>();
  const ensureEh = (subject: string, normalizedTopic: string, topicLabel: string, errorType: ErrorCategory): ErrorHyperedge => {
    const id = `eh:${normalizeConceptId(subject || "general")}:${normalizeConceptId(normalizedTopic || "general")}:${normalizeConceptId(errorType)}`;
    let eh = ehMap.get(id);
    if (!eh) {
      eh = {
        id,
        label: `${topicLabel} (${errorType})`,
        subject,
        normalizedTopic,
        errorType,
        errorInstanceIds: [],
        trapIds: [],
        conceptHyperedgeIds: [],
        highConfCount: 0,
        totalCount: 0,
        weight: 0,
        latestDate: "",
        topAction: "",
        topTrap: "",
      };
      ehMap.set(id, eh);
    }
    return eh;
  };

  for (const err of errorInstances) {
    const eh = ensureEh(err.subject, err.normalizedTopic, err.topic, err.errorType);
    if (!eh.errorInstanceIds.includes(err.id)) eh.errorInstanceIds.push(err.id);
    eh.totalCount += err.count;
    if (err.conf === "High") eh.highConfCount += err.count;
    if (err.date && (!eh.latestDate || err.date > eh.latestDate)) eh.latestDate = err.date;
    if (err.action && (!eh.topAction || err.conf === "High")) eh.topAction = err.action;
    if (!eh.topTrap || err.conf === "High") eh.topTrap = err.trapSummary;
    const matched = findMatchingConceptIds(
      conceptHyperedges,
      err.subject,
      `${err.topic} ${err.action} ${err.linkedConcepts.join(" ")}`
    );
    for (const cid of matched) {
      if (!eh.conceptHyperedgeIds.includes(cid)) eh.conceptHyperedgeIds.push(cid);
    }
  }

  for (const trap of webTraps) {
    const eh = ensureEh(trap.subject, trap.normalizedTopic, trap.topic, trap.errorType);
    if (!eh.trapIds.includes(trap.id)) eh.trapIds.push(trap.id);
    eh.totalCount += trap.occurrences;
    if (trap.date && (!eh.latestDate || trap.date > eh.latestDate)) eh.latestDate = trap.date;
    if (!eh.topTrap) eh.topTrap = trap.trapText;
    const matched = findMatchingConceptIds(
      conceptHyperedges,
      trap.subject,
      `${trap.topic} ${trap.pairSource} ${trap.pairTarget} ${trap.trapText}`
    );
    for (const cid of matched) {
      if (!eh.conceptHyperedgeIds.includes(cid)) eh.conceptHyperedgeIds.push(cid);
    }
  }

  const errorHyperedges = Array.from(ehMap.values());
  const bridgeEdges: DualHypergraphBridgeEdge[] = [];
  for (const eh of errorHyperedges) {
    const confMult = eh.highConfCount > 0 ? 1.85 : 1.0;
    const rec = recencyFactor(eh.latestDate, nowMs);
    eh.weight = Number((Math.log1p(eh.totalCount) * confMult * rec).toFixed(4));
    for (const cid of eh.conceptHyperedgeIds) {
      bridgeEdges.push({
        id: `bridge:${cid}->${eh.id}`,
        conceptHyperedgeId: cid,
        errorHyperedgeId: eh.id,
        weight: eh.weight,
        highConfBoost: eh.highConfCount > 0,
        reason: eh.highConfCount > 0 ? "high_conf_hypercorrection" : eh.trapIds.length > 0 ? "web_trap_link" : "track_error_link",
      });
    }
  }

  bridgeEdges.sort((a, b) => b.weight - a.weight);

  const highConfCount = errorInstances.filter((e) => e.conf === "High").reduce((acc, e) => acc + e.count, 0);

  return {
    version: 1,
    conceptHyperedges,
    errorInstances,
    webTraps,
    errorHyperedges,
    bridgeEdges,
    stats: {
      conceptHyperedgeCount: conceptHyperedges.length,
      errorInstanceCount: errorInstances.length,
      highConfCount,
      webTrapCount: webTraps.length,
      errorHyperedgeCount: errorHyperedges.length,
      bridgeEdgeCount: bridgeEdges.length,
      updatedAt: new Date(nowMs).toISOString(),
    },
  };
}

export function mergeDualHypergraphDelta(
  existingIndex: DualHypergraphIndex | null | undefined,
  delta: Omit<BuildDualHypergraphInput, "existingIndex"> = {}
): DualHypergraphIndex {
  return buildDualHypergraphIndex({
    ...delta,
    existingIndex: existingIndex || null,
    includeCanonicalConcepts: delta.includeCanonicalConcepts ?? true,
  });
}

function chooseContrastSide(pair: [string, string], hayNorm: string): string {
  const aCore = normText(pair[0].replace(/\([^)]*\)/g, ""));
  const bCore = normText(pair[1].replace(/\([^)]*\)/g, ""));
  const aHit = aCore ? countPhraseMatch(hayNorm, aCore) > 0 : false;
  const bHit = bCore ? countPhraseMatch(hayNorm, bCore) > 0 : false;
  if (aHit && !bHit) return pair[1];
  if (bHit && !aHit) return pair[0];
  return `${pair[0]} vs. ${pair[1]}`;
}

export function lookupUnitMisconceptions(
  dualIndex: DualHypergraphIndex | null | undefined,
  input: LookupUnitMisconceptionsInput = {}
): UnitMisconceptionOverlay | null {
  if (!dualIndex) return null;
  const nowMs = Number(input.nowMs || Date.now()) || Date.now();
  const title = String(input.title || "").trim();
  const topicKey = String(input.topicKey || "").trim();
  const subjectNorm = normalizeSubject(input.subject || "");
  const keywords = Array.isArray(input.keywords) ? input.keywords : [];
  const concepts = Array.isArray(input.concepts) ? input.concepts : [];
  const limit = Math.max(1, Math.min(8, Number(input.limit) || 3));

  const queryText = `${title} ${topicKey} ${keywords.join(" ")} ${concepts.join(" ")}`.trim();
  const queryNorm = normText(queryText);
  if (!queryNorm) return null;
  const queryTokens = new Set(tokenizeSignificant(queryText));

  // 1. Match concept hyperedges
  const matchedConcepts: Array<{ ch: ConceptHyperedge; score: number }> = [];
  for (const ch of dualIndex.conceptHyperedges || []) {
    const chSubj = normalizeSubject(ch.subject);
    let score = 0;
    for (const term of ch.normalizedTerms) {
      score += countPhraseMatch(queryNorm, term);
    }
    if (score === 0) continue;
    if (subjectNorm && chSubj && subjectNorm !== chSubj && score < 2) continue;
    if (subjectNorm && chSubj && subjectNorm === chSubj) score += 1;
    matchedConcepts.push({ ch, score });
  }
  matchedConcepts.sort((a, b) => b.score - a.score);
  const conceptHyperedgeIds = matchedConcepts.slice(0, 4).map((m) => m.ch.id);
  const conceptIdSet = new Set(conceptHyperedgeIds);

  // Build lookup map for error hyperedges bridged to matched concepts
  const bridgedErrorIds = new Set<string>();
  const bridgedTrapIds = new Set<string>();
  const ehById = new Map<string, ErrorHyperedge>();
  for (const eh of dualIndex.errorHyperedges || []) ehById.set(eh.id, eh);
  for (const br of dualIndex.bridgeEdges || []) {
    if (!conceptIdSet.has(br.conceptHyperedgeId)) continue;
    const eh = ehById.get(br.errorHyperedgeId);
    if (!eh) continue;
    for (const eid of eh.errorInstanceIds) bridgedErrorIds.add(eid);
    for (const tid of eh.trapIds) bridgedTrapIds.add(tid);
  }

  // 2. Rank matched error instances
  const matchedErrors: MatchedErrorView[] = [];
  for (const err of dualIndex.errorInstances || []) {
    const errSubj = normalizeSubject(err.subject);
    const viaBridge = bridgedErrorIds.has(err.id);
    const errTokens = tokenizeSignificant(`${err.topic} ${err.linkedConcepts.join(" ")}`);
    let tokenHits = 0;
    for (const tok of errTokens) {
      if (queryTokens.has(tok)) tokenHits += 1;
    }
    const phraseHit = countPhraseMatch(queryNorm, err.normalizedTopic) > 0;
    if (!viaBridge && !phraseHit && tokenHits === 0) continue;
    if (subjectNorm && errSubj && subjectNorm !== errSubj && !phraseHit && tokenHits < 2) continue;
    const confBoost = err.conf === "High" ? 1.85 : err.conf === "Med" ? 1.15 : 1.0;
    const rec = recencyFactor(err.date, nowMs);
    const rawScore = ((phraseHit ? 4 : 0) + tokenHits * 1.5 + (viaBridge ? 2.5 : 0) + Math.log1p(err.count)) * confBoost * rec;
    matchedErrors.push({
      id: err.id,
      topic: err.topic,
      subject: err.subject,
      errorType: err.errorType,
      conf: err.conf,
      action: err.action,
      date: err.date,
      count: err.count,
      score: Number(rawScore.toFixed(4)),
    });
  }
  matchedErrors.sort((a, b) => {
    const aHi = a.conf === "High" ? 1 : 0;
    const bHi = b.conf === "High" ? 1 : 0;
    if (aHi !== bHi && Math.abs(b.score - a.score) < 2.0) return bHi - aHi;
    return b.score - a.score;
  });

  // 3. Rank matched web traps
  const matchedTraps: MatchedTrapView[] = [];
  for (const trap of dualIndex.webTraps || []) {
    const tSubj = normalizeSubject(trap.subject);
    const viaBridge = bridgedTrapIds.has(trap.id);
    const tTokens = tokenizeSignificant(`${trap.topic} ${trap.pairSource} ${trap.pairTarget} ${trap.linkedConcepts.join(" ")}`);
    let tokenHits = 0;
    for (const tok of tTokens) {
      if (queryTokens.has(tok)) tokenHits += 1;
    }
    const pairHit =
      (trap.pairSource && countPhraseMatch(queryNorm, trap.pairSource) > 0) ||
      (trap.pairTarget && countPhraseMatch(queryNorm, trap.pairTarget) > 0);
    if (!viaBridge && !pairHit && tokenHits === 0) continue;
    if (subjectNorm && tSubj && subjectNorm !== tSubj && !pairHit && tokenHits < 2) continue;
    const score = (pairHit ? 3.5 : 0) + tokenHits * 1.2 + (viaBridge ? 2.0 : 0) + Math.log1p(trap.occurrences);
    matchedTraps.push({
      id: trap.id,
      trapText: trap.trapText,
      errorType: trap.errorType,
      pairTarget: trap.pairTarget,
      sourceUrl: trap.sourceUrl,
      sourceTitle: trap.sourceTitle,
      score: Number(score.toFixed(4)),
    });
  }
  matchedTraps.sort((a, b) => b.score - a.score);

  if (matchedErrors.length === 0 && matchedTraps.length === 0) {
    return null;
  }

  // Pick best confusable neighbor: prioritize web-trap contrast pair linked to matched error, else concept hyperedge pair.
  let confusableNeighbor = "";
  const topTrapWithPair = matchedTraps.find((t) => Boolean(t.pairTarget));
  if (topTrapWithPair) {
    const fullTrap = (dualIndex.webTraps || []).find((wt) => wt.id === topTrapWithPair.id);
    confusableNeighbor = fullTrap?.pairSource && fullTrap?.pairTarget
      ? chooseContrastSide([fullTrap.pairSource, fullTrap.pairTarget], queryNorm)
      : topTrapWithPair.pairTarget;
  }
  if (!confusableNeighbor) {
    const withContrast = matchedConcepts.find((m) => Array.isArray(m.ch.contrastPair));
    if (withContrast?.ch.contrastPair) {
      confusableNeighbor = chooseContrastSide(withContrast.ch.contrastPair, queryNorm);
    }
  }

  const topErr = matchedErrors[0] || null;
  const topTrap = matchedTraps[0] || null;
  const hasHighConfMistake = matchedErrors.some((e) => e.conf === "High");
  const dominantErrorType: ErrorCategory = topErr?.errorType || topTrap?.errorType || "Conceptual";
  const exactTrap = topErr
    ? `${topErr.errorType}${topErr.conf === "High" ? " (High-Conf)" : ""}: ${topErr.action || `Previous mistake on ${topErr.topic}`}`
    : topTrap
      ? topTrap.trapText
      : "";
  const actionDrill = topErr?.action || "";
  const diagnosticPrompt = confusableNeighbor
    ? `Check contrast vs. ${confusableNeighbor} before answering — guard against ${dominantErrorType}${hasHighConfMistake ? " (High-Conf)" : ""} trap.`
    : `Verify the ${dominantErrorType}${hasHighConfMistake ? " (High-Conf)" : ""} condition before committing to an option.`;

  const overallScore = Number(
    Math.max(topErr?.score || 0, topTrap?.score || 0).toFixed(4)
  );

  return {
    conceptHyperedgeIds,
    confusableNeighbor: truncateText(confusableNeighbor, 70),
    hasHighConfMistake,
    dominantErrorType,
    exactTrap: truncateText(exactTrap, 180),
    actionDrill: truncateText(actionDrill, 140),
    diagnosticPrompt: truncateText(diagnosticPrompt, 180),
    matchedErrors: matchedErrors.slice(0, limit),
    matchedTraps: matchedTraps.slice(0, limit),
    score: overallScore,
  };
}
