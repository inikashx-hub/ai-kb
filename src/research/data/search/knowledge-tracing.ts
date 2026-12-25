// Restored from compiled artifact: dist/research/data/search/knowledge-tracing.js
export type KtScaffoldTier = "Scaffold" | "Drill" | "Verify" | "Maintain" | string;
export type KtSearchMode = "fast" | "balanced" | "deep";
export type KtContentVolatility = "volatile" | "procedural" | "conceptual";
export interface KtPrerequisiteEdge {
    from: string;
    to: string;
    weight: number;
    reason: string;
}
export interface KtTopicRecord {
    topicKey: string;
    subject: string;
    topic: string;
    normalizedTopic: string;
    errorCount: number;
    highConfCount: number;
    ageDays: number;
    lastSeenDate: string;
    lastCorrectDate: string;
    rawPriority: number;
    scaffoldTier: KtScaffoldTier;
    confusablePair: string;
    actionDrill: string;
    dueForRevision: boolean;
    volatility: KtContentVolatility;
    aliases: string[];
    source: "radar_due" | "radar_top" | "radar_log" | "track_tag" | "manual";
}
export interface KtNodePriority {
    topicKey: string;
    subject: string;
    topic: string;
    normalizedTopic: string;
    errorCount: number;
    highConfCount: number;
    ageDays: number;
    dueForRevision: boolean;
    volatility: KtContentVolatility;
    rawMastery: number;
    stabilityDays: number;
    retention: number;
    directUrgency: number;
    prerequisitePenalty: number;
    effectiveMastery: number;
    effectiveUrgency: number;
    continuityScore: number;
    recommendedMode: KtSearchMode;
    boostFactor: number;
    refreshPriority: number;
    nextReviewDays: number;
    triggeredByPrereqs: string[];
    dependentTopicsAffected: string[];
    confusablePair: string;
    actionDrill: string;
    aliases: string[];
    lastSeenDate: string;
}
export interface KnowledgeTracingSummary {
    topicCount: number;
    dueTodayCount: number;
    highConfTopicCount: number;
    deepModeTopicCount: number;
    prereqPenalizedCount: number;
    avgRetention: number;
    avgEffectiveMastery: number;
    topPriorityTopics: string[];
}
export interface KnowledgeTracingState {
    version: number;
    generatedDate: string;
    trackedMistakesCount: number;
    nowMs: number;
    topics: KtNodePriority[];
    byTopicKey: Record<string, KtNodePriority>;
    edges: KtPrerequisiteEdge[];
    dueTodayKeys: string[];
    highConfKeys: string[];
    summary: KnowledgeTracingSummary;
}
export interface KtMatchedTopicView {
    topicKey: string;
    subject: string;
    topic: string;
    matchKind: "direct" | "alias" | "prerequisite_downstream" | "prerequisite_upstream";
    matchScore: number;
    retention: number;
    effectiveMastery: number;
    effectiveUrgency: number;
    prerequisitePenalty: number;
    highConfCount: number;
    dueForRevision: boolean;
    recommendedMode: KtSearchMode;
    triggeredByPrereqs: string[];
    dependentTopicsAffected: string[];
    confusablePair: string;
    actionDrill: string;
}
export interface KtQueryProfile {
    matched: boolean;
    query: string;
    matchedTopics: KtMatchedTopicView[];
    primaryTopic: KtMatchedTopicView | null;
    maxUrgency: number;
    minEffectiveMastery: number;
    minRetention: number;
    hasHighConfMistake: boolean;
    dueForRevision: boolean;
    prerequisitePenalty: number;
    continuityScore: number;
    recommendedMode: KtSearchMode;
    boostFactor: number;
    shouldForceResidualRound2: boolean;
    extraSubQueries: number;
    extraMaxHits: number;
    triggeredByPrereqs: string[];
    dependentTopicsAffected: string[];
    drillKeywords: string[];
    reason: string;
}
export interface KtRefreshQueueItem {
    topicKey: string;
    subject: string;
    topic: string;
    refreshPriority: number;
    recommendedQuery: string;
    recommendedMode: KtSearchMode;
    recencyDays: number;
    nextReviewDays: number;
    retention: number;
    effectiveMastery: number;
    effectiveUrgency: number;
    hasHighConfMistake: boolean;
    isPrerequisite: boolean;
    dependentTopicsAffected: string[];
    triggeredByPrereqs: string[];
    confusablePair: string;
    actionDrill: string;
    volatility: KtContentVolatility;
    reasons: string[];
}
export interface KtHitBoostResult {
    factor: number;
    matchedTopicKey: string;
    matchedTopic: string;
    highConfBoost: boolean;
    prereqTriggered: boolean;
    drillMatch: boolean;
    reasons: string[];
}
export interface ParseWeakAreasRadarOptions {
    extraMarkdown?: string;
    nowMs?: number;
}
export interface BuildKnowledgeTracingInput {
    radarMarkdown?: string;
    mentorMarkdown?: string;
    records?: Array<Partial<KtTopicRecord> & {
        topic: string;
        subject?: string;
    }>;
    prerequisiteEdges?: KtPrerequisiteEdge[];
    includeDefaultPrereqs?: boolean;
    nowMs?: number;
}
/**
 * Parse `core/Weak Areas & Mistake Radar.md` (distill.py format) plus optional
 * `mentor-profile.md` `[TRACK | ...]` tags into normalized KT topic records.
 */
/**
 * Compute CPF (arXiv:2404.12127) + KARL (arXiv:2402.12291) personalized forgetting
 * and prerequisite propagation across the topic graph.
 */
/**
 * Evaluate how strongly a search query touches weak, decaying, high-confidence-error,
 * or prerequisite-penalized topics in the learner's Knowledge Tracing graph.
 */
/**
 * Compute bounded per-hit reranking boost factor for `rerankAndPruneWebHits`.
 * Untrusted SEO or injection-flagged hits are NEVER boosted.
 */
/**
 * Rank topics for proactive `web_watch_delta` refreshes using KARL retention decay,
 * `Conf: High` hypercorrection urgency, and CPF downstream prerequisite blast radius.
 */

// CaRe-KT (arXiv:2611.03744) + TutorLLM (arXiv:2502.15709) + CPF (arXiv:2404.12127)
// + KARL (arXiv:2402.12291): Knowledge-Tracing & Personalized Forgetting Engine.
// Parses Weak Areas & Mistake Radar.md / [TRACK | ...] tags, computes per-topic
// mastery decay + precursor-successor prerequisite penalties, drives QBAT budget
// escalation (mode: "deep" + round-2 residual search), rerankAndPruneWebHits
// priority multipliers, and proactive web_watch_delta refresh scheduling.
// Runtime-agnostic pure TypeScript (zero node:* imports, zero DOM APIs, zero `any`).
export const DEFAULT_SBI_PREREQUISITE_EDGES = [
    // Quant chains
    {
        from: "quant::percent-change-base",
        to: "quant::data-interpretation",
        weight: 0.78,
        reason: "DI growth/share questions rely directly on choosing the right percentage change base",
    },
    {
        from: "quant::percent-change-base",
        to: "quant::compound-interest",
        weight: 0.72,
        reason: "CI compounding is successive percentage change over a moving principal base",
    },
    {
        from: "quant::percent-change-base",
        to: "quant::profit-loss-discount",
        weight: 0.65,
        reason: "Markup, discount, and effective profit require switching between CP, MP, and SP bases",
    },
    {
        from: "quant::percent-change-base",
        to: "quant::successive-percent",
        weight: 0.80,
        reason: "Successive percentage rules generalize single-step percentage base change",
    },
    {
        from: "quant::ratio-proportion",
        to: "quant::data-interpretation",
        weight: 0.66,
        reason: "Pie/bar/caselet DI conversions depend on rapid ratio-to-share scaling",
    },
    {
        from: "quant::ratio-proportion",
        to: "quant::mixture-alligation",
        weight: 0.74,
        reason: "Alligation cross-differences yield inverse component ratios",
    },
    {
        from: "quant::ratio-proportion",
        to: "quant::time-work",
        weight: 0.56,
        reason: "Work-rate bundling uses efficiency ratios inversely proportional to time",
    },
    {
        from: "quant::simple-interest",
        to: "quant::compound-interest",
        weight: 0.62,
        reason: "2yr/3yr SI-CI difference identities anchor on baseline simple interest",
    },
    {
        from: "quant::average",
        to: "quant::mixture-alligation",
        weight: 0.58,
        reason: "Weighted average underpins alligation mean and replacement problems",
    },
    {
        from: "quant::time-work",
        to: "quant::pipes-cisterns",
        weight: 0.76,
        reason: "Pipes & cisterns extends time & work with signed negative outlet rates",
    },
    {
        from: "quant::relative-speed",
        to: "quant::boats-streams",
        weight: 0.72,
        reason: "Upstream/downstream speed is relative speed along a moving frame",
    },
    {
        from: "quant::relative-speed",
        to: "quant::trains",
        weight: 0.68,
        reason: "Train crossing uses relative speed over combined object lengths",
    },
    // Reasoning chains
    {
        from: "reasoning::syllogism",
        to: "reasoning::reverse-syllogism",
        weight: 0.74,
        reason: "Reverse syllogism tests elimination over 'only a few' and possibility rules",
    },
    {
        from: "reasoning::inequality",
        to: "reasoning::coded-inequality",
        weight: 0.70,
        reason: "Coded inequalities require error-free symbol decoding and unknown-sign case splits",
    },
    {
        from: "reasoning::seating-arrangement",
        to: "reasoning::uncertain-seating-floor",
        weight: 0.68,
        reason: "Uncertain-slot Mains puzzles compound base fixed-slot ordering constraints",
    },
    // English chains
    {
        from: "english::subject-verb-agreement",
        to: "english::error-spotting",
        weight: 0.64,
        reason: "Core agreement errors recur frequently in SBI PO error spotting items",
    },
    {
        from: "english::tenses-conditionals",
        to: "english::inversion",
        weight: 0.62,
        reason: "Conditional and negative-adverb inversion relies on auxiliary tense structure",
    },
    {
        from: "english::quantifiers",
        to: "english::error-spotting",
        weight: 0.54,
        reason: "Countable vs. uncountable quantifier traps appear in phrase replacement",
    },
    // GA / Banking chains
    {
        from: "general-awareness::policy-rates",
        to: "general-awareness::laf-corridor-sdf",
        weight: 0.80,
        reason: "SDF and MSF floor/ceiling spreads are anchored to the policy Repo Rate",
    },
    {
        from: "general-awareness::policy-rates",
        to: "general-awareness::monetary-policy-inflation",
        weight: 0.70,
        reason: "MPC inflation targeting operates through policy rate transmission",
    },
    {
        from: "general-awareness::ndtl",
        to: "general-awareness::crr-slr",
        weight: 0.76,
        reason: "CRR and SLR reserve percentages are computed against NDTL",
    },
    {
        from: "general-awareness::ndtl",
        to: "general-awareness::basel-iii-crar",
        weight: 0.52,
        reason: "Bank balance-sheet liability and asset bases connect NDTL with capital adequacy",
    },
    {
        from: "general-awareness::psl-anbc-targets",
        to: "general-awareness::financial-inclusion-credit",
        weight: 0.68,
        reason: "Rural and weaker-section credit schemes map onto PSL sub-target mandates",
    },
    {
        from: "general-awareness::basel-iii-crar",
        to: "general-awareness::npa-provisioning-pca",
        weight: 0.68,
        reason: "CRAR erosion and CET1 thresholds trigger RBI Prompt Corrective Action",
    },
    {
        from: "general-awareness::gdp-cpi-fiscal",
        to: "general-awareness::union-budget-survey",
        weight: 0.64,
        reason: "Budget targets compare capex, borrowing, and deficit ratios against nominal GDP",
    },
];
const CANONICAL_TOPIC_ALIASES = [
    {
        canonicalKey: "quant::percent-change-base",
        subject: "quant",
        label: "% Change Base",
        patterns: [
            "% change base",
            "percent change base",
            "percentage change base",
            "percentage base",
            "percent base",
            "base change",
            "percentage change",
            "wrong base",
            "denominator base",
        ],
        volatility: "procedural",
    },
    {
        canonicalKey: "quant::successive-percent",
        subject: "quant",
        label: "Successive %",
        patterns: ["successive %", "successive percent", "successive percentage"],
        volatility: "procedural",
    },
    {
        canonicalKey: "quant::data-interpretation",
        subject: "quant",
        label: "Data Interpretation",
        patterns: ["data interpretation", "di set", "di ratio", "pie chart", "bar graph", "caselet", "di"],
        volatility: "procedural",
    },
    {
        canonicalKey: "quant::compound-interest",
        subject: "quant",
        label: "Compound Interest",
        patterns: ["compound interest", "si ci diff", "ci diff", "2yr diff", "3yr diff", "ci"],
        volatility: "procedural",
    },
    {
        canonicalKey: "quant::simple-interest",
        subject: "quant",
        label: "Simple Interest",
        patterns: ["simple interest", "si"],
        volatility: "procedural",
    },
    {
        canonicalKey: "quant::profit-loss-discount",
        subject: "quant",
        label: "Profit & Loss / Discount",
        patterns: ["profit loss", "profit and loss", "markup", "discount", "marked price", "effective profit"],
        volatility: "procedural",
    },
    {
        canonicalKey: "quant::ratio-proportion",
        subject: "quant",
        label: "Ratio & Proportion",
        patterns: ["ratio proportion", "ratio and proportion", "ratio bundling", "ratio"],
        volatility: "procedural",
    },
    {
        canonicalKey: "quant::mixture-alligation",
        subject: "quant",
        label: "Mixture & Alligation",
        patterns: ["mixture alligation", "mixture and alligation", "alligation", "mixture", "replacement"],
        volatility: "procedural",
    },
    {
        canonicalKey: "quant::average",
        subject: "quant",
        label: "Average",
        patterns: ["average", "weighted average"],
        volatility: "procedural",
    },
    {
        canonicalKey: "quant::time-work",
        subject: "quant",
        label: "Time & Work",
        patterns: ["time and work", "time work", "work efficiency"],
        volatility: "procedural",
    },
    {
        canonicalKey: "quant::pipes-cisterns",
        subject: "quant",
        label: "Pipes & Cisterns",
        patterns: ["pipes and cisterns", "pipes cisterns", "cistern", "inlet outlet"],
        volatility: "procedural",
    },
    {
        canonicalKey: "quant::relative-speed",
        subject: "quant",
        label: "Relative Speed",
        patterns: ["relative speed", "time speed distance", "tsd", "average speed"],
        volatility: "procedural",
    },
    {
        canonicalKey: "quant::boats-streams",
        subject: "quant",
        label: "Boats & Streams",
        patterns: ["boats and streams", "boat stream", "upstream", "downstream"],
        volatility: "procedural",
    },
    {
        canonicalKey: "quant::trains",
        subject: "quant",
        label: "Trains",
        patterns: ["trains", "train crossing", "platform length"],
        volatility: "procedural",
    },
    {
        canonicalKey: "reasoning::syllogism",
        subject: "reasoning",
        label: "Syllogism",
        patterns: ["syllogism", "only a few", "some not", "possibility conclusion"],
        volatility: "procedural",
    },
    {
        canonicalKey: "reasoning::reverse-syllogism",
        subject: "reasoning",
        label: "Reverse Syllogism",
        patterns: ["reverse syllogism", "coded syllogism"],
        volatility: "procedural",
    },
    {
        canonicalKey: "reasoning::inequality",
        subject: "reasoning",
        label: "Inequality",
        patterns: ["inequality", "unknown sign", "either or"],
        volatility: "procedural",
    },
    {
        canonicalKey: "reasoning::coded-inequality",
        subject: "reasoning",
        label: "Coded Inequality",
        patterns: ["coded inequality", "symbolic inequality"],
        volatility: "procedural",
    },
    {
        canonicalKey: "reasoning::seating-arrangement",
        subject: "reasoning",
        label: "Seating Arrangement",
        patterns: ["seating arrangement", "fixed slot seating", "circular seating", "linear seating"],
        volatility: "procedural",
    },
    {
        canonicalKey: "reasoning::uncertain-seating-floor",
        subject: "reasoning",
        label: "Uncertain Seating / Floor",
        patterns: ["uncertain seating", "floor puzzle", "box puzzle", "uncertain floor", "variable puzzle"],
        volatility: "procedural",
    },
    {
        canonicalKey: "english::subject-verb-agreement",
        subject: "english",
        label: "Subject-Verb Agreement",
        patterns: ["subject verb agreement", "sva", "verb agreement"],
        volatility: "conceptual",
    },
    {
        canonicalKey: "english::tenses-conditionals",
        subject: "english",
        label: "Tenses & Conditionals",
        patterns: ["tenses", "conditionals", "conditional clause", "past perfect"],
        volatility: "conceptual",
    },
    {
        canonicalKey: "english::inversion",
        subject: "english",
        label: "Inversion",
        patterns: ["inversion", "negative adverb inversion", "hardly had", "scarcely had", "rarely"],
        volatility: "conceptual",
    },
    {
        canonicalKey: "english::quantifiers",
        subject: "english",
        label: "Quantifiers",
        patterns: ["quantifier", "quantifiers", "few little", "fewer less"],
        volatility: "conceptual",
    },
    {
        canonicalKey: "english::error-spotting",
        subject: "english",
        label: "Error Spotting",
        patterns: ["error spotting", "phrase replacement", "sentence correction"],
        volatility: "conceptual",
    },
    {
        canonicalKey: "general-awareness::policy-rates",
        subject: "general-awareness",
        label: "RBI Policy Rates (Repo / MSF / Bank Rate)",
        patterns: ["repo rate", "policy rate", "policy rates", "msf", "marginal standing facility", "bank rate", "mpc"],
        volatility: "volatile",
    },
    {
        canonicalKey: "general-awareness::laf-corridor-sdf",
        subject: "general-awareness",
        label: "LAF Corridor: SDF vs Reverse Repo",
        patterns: ["sdf", "standing deposit facility", "reverse repo", "laf corridor", "sdf vs reverse repo"],
        volatility: "volatile",
    },
    {
        canonicalKey: "general-awareness::monetary-policy-inflation",
        subject: "general-awareness",
        label: "Monetary Policy & Inflation",
        patterns: ["monetary policy", "inflation target", "cpi inflation", "bi-monthly mpc", "monetary transmission"],
        volatility: "volatile",
    },
    {
        canonicalKey: "general-awareness::ndtl",
        subject: "general-awareness",
        label: "NDTL",
        patterns: ["ndtl", "net demand and time liabilities"],
        volatility: "conceptual",
    },
    {
        canonicalKey: "general-awareness::crr-slr",
        subject: "general-awareness",
        label: "CRR & SLR",
        patterns: ["crr", "slr", "cash reserve ratio", "statutory liquidity ratio", "reserve ratio"],
        volatility: "volatile",
    },
    {
        canonicalKey: "general-awareness::psl-anbc-targets",
        subject: "general-awareness",
        label: "PSL & ANBC Targets",
        patterns: ["psl", "priority sector lending", "anbc", "weaker sections", "smf", "psl caps"],
        volatility: "volatile",
    },
    {
        canonicalKey: "general-awareness::financial-inclusion-credit",
        subject: "general-awareness",
        label: "Financial Inclusion & Rural Credit",
        patterns: ["financial inclusion", "rural credit", "pmjdy", "mudra", "pmmy", "nabard", "kcc"],
        volatility: "volatile",
    },
    {
        canonicalKey: "general-awareness::basel-iii-crar",
        subject: "general-awareness",
        label: "Basel III & CRAR",
        patterns: ["basel", "basel iii", "crar", "cet1", "ccb", "tier 1 capital", "rwa"],
        volatility: "volatile",
    },
    {
        canonicalKey: "general-awareness::npa-provisioning-pca",
        subject: "general-awareness",
        label: "NPA, Provisioning & PCA",
        patterns: ["npa", "provisioning", "prompt corrective action", "pca", "gnpa", "nnpa", "slippage"],
        volatility: "volatile",
    },
    {
        canonicalKey: "general-awareness::gdp-cpi-fiscal",
        subject: "general-awareness",
        label: "GDP, CPI & Fiscal Deficit",
        patterns: ["gdp forecast", "gdp", "cpi", "wpi", "fiscal deficit", "revenue deficit"],
        volatility: "volatile",
    },
    {
        canonicalKey: "general-awareness::union-budget-survey",
        subject: "general-awareness",
        label: "Union Budget & Economic Survey",
        patterns: ["union budget", "economic survey", "budget fy26", "budget fy27", "capex target"],
        volatility: "volatile",
    },
];
const KT_STOP_WORDS = [
    "the", "and", "for", "with", "from", "into", "that", "this", "when", "then",
    "than", "also", "very", "only", "over", "under", "about", "after", "before",
    "between", "against", "during", "within", "without", "your", "their", "have",
    "has", "had", "was", "were", "are", "not", "but", "can", "will", "would",
    "should", "could", "must", "may", "might", "each", "both", "such", "more",
    "most", "some", "any", "all", "one", "two", "sbi", "po", "exam", "prelims",
    "mains", "question", "questions", "what", "how", "why", "latest", "current",
    "explain", "compare", "check", "verify", "update", "updates", "drill", "trap",
];
const KT_STOP_WORD_SET = (() => new Set(KT_STOP_WORDS))();
const KT_SHORT_ALLOW_SET = (() => new Set(["si", "ci", "di", "lr", "ga", "cp", "sp", "mp", "rbi"]))();
const VOLATILITY_CUE_RE = /\b(repo|sdf|reverse repo|crr|slr|msf|mpc|psl|anbc|basel|crar|cet1|gdp|cpi|wpi|budget|survey|npa|pca|rbi|sebi|circular|rate|cap|limit|forecast)\b/;
const ESCAPE_REGEX_RE = /[.*+?^${}()|[\]\\]/g;
const CONFUSABLE_SPLIT_RE = /\bvs\.?\b|\||\//i;
const PAREN_GROUP_RE = /\([^)]*\)/g;
const DATE_PREFIX_RE = /^(\d{4})-(\d{2})-(\d{2})/;
const PHRASE_CACHE_LIMIT = 512;
const ALIAS_CACHE_LIMIT = 1024;
const NORM_FAST_SKIP_RE = /^[a-z0-9%+.]+(?: [a-z0-9%+.]+)*$/;
interface CompiledAliasPattern {
    raw: string;
    pNorm: string;
    isMultiWord: boolean;
    hasPercent: boolean;
    regex: RegExp | null;
}
interface CompiledCanonicalAlias {
    canonicalKey: string;
    subject: string;
    label: string;
    labelNorm: string;
    patterns: CompiledAliasPattern[];
    normalizedAliases: string[];
    volatility: KtContentVolatility;
}
const phraseRegexCache = new Map<string, RegExp>();
const canonicalAliasCache = new Map<string, CompiledCanonicalAlias | null>();
const nodeTokensCache = new WeakMap<KtNodePriority, string[]>();
const nodeTopicPhraseCache = new WeakMap<KtNodePriority, string>();
const nodeAliasPhraseCache = new WeakMap<KtNodePriority, string[]>();
function getCachedPhraseRegex(pNorm: string): RegExp {
    const existing = phraseRegexCache.get(pNorm);
    if (existing)
        return existing;
    const compiled = new RegExp(`\\b${pNorm.replace(ESCAPE_REGEX_RE, "\\$&")}\\b`);
    if (phraseRegexCache.size >= PHRASE_CACHE_LIMIT) {
        const oldestKey = phraseRegexCache.keys().next().value;
        if (oldestKey !== undefined)
            phraseRegexCache.delete(oldestKey);
    }
    phraseRegexCache.set(pNorm, compiled);
    return compiled;
}
function getCachedNodeTokens(node: KtNodePriority): string[] {
    const cached = nodeTokensCache.get(node);
    if (cached)
        return cached;
    const toks = tokenizeSignificant(`${node.topic} ${node.confusablePair}`);
    nodeTokensCache.set(node, toks);
    return toks;
}
function getCachedNodeTopicPhrase(node: KtNodePriority): string {
    const cached = nodeTopicPhraseCache.get(node);
    if (cached !== undefined)
        return cached;
    const phr = normalizePhrase(node.normalizedTopic);
    nodeTopicPhraseCache.set(node, phr);
    return phr;
}
function getCachedNodeAliasPhrases(node: KtNodePriority): string[] {
    const cached = nodeAliasPhraseCache.get(node);
    if (cached)
        return cached;
    const list: string[] = [];
    for (const alias of node.aliases) {
        if (alias.length < 2)
            continue;
        const p = normalizePhrase(alias);
        if (p.length >= 2)
            list.push(p);
    }
    nodeAliasPhraseCache.set(node, list);
    return list;
}
function clampNum(val: number, min: number, max: number): number {
    if (!Number.isFinite(val))
        return min;
    return Math.max(min, Math.min(max, val));
}
function normText(raw: unknown): string {
    return String(raw || "")
        .toLowerCase()
        .replace(/[^a-z0-9%+/.\s-]+/g, " ")
        .replace(/\s+/g, " ")
        .trim();
}
function slugify(raw: unknown): string {
    return String(raw || "")
        .toLowerCase()
        .replace(/%/g, "percent")
        .replace(/[^a-z0-9]+/g, "-")
        .replace(/^-+|-+$/g, "");
}
function normalizeSubject(raw: unknown): string {
    const clean = normText(raw).replace(/-/g, " ");
    if (!clean)
        return "general-awareness";
    if (clean.includes("quant") ||
        clean.includes("math") ||
        clean === "di" ||
        clean.includes("data interpretation") ||
        clean.includes("arithmetic")) {
        return "quant";
    }
    if (clean.includes("reason") || clean === "lr" || clean.includes("puzzle") || clean.includes("syllogism")) {
        return "reasoning";
    }
    if (clean.includes("eng") || clean.includes("grammar") || clean.includes("vocab") || clean.includes("reading")) {
        return "english";
    }
    if (clean === "ga" ||
        clean.includes("general awareness") ||
        clean.includes("banking") ||
        clean.includes("financial") ||
        clean.includes("monetary") ||
        clean.includes("rbi") ||
        clean.includes("economy") ||
        clean.includes("descriptive")) {
        return "general-awareness";
    }
    return slugify(clean) || "general-awareness";
}
function normalizePhrase(raw: unknown): string {
    const s = String(raw || "");
    if (!s)
        return "";
    if (NORM_FAST_SKIP_RE.test(s))
        return s;
    return normText(s).replace(/[-/]+/g, " ").replace(/\s+/g, " ").trim();
}
const COMPILED_CANONICAL_ALIASES: CompiledCanonicalAlias[] = CANONICAL_TOPIC_ALIASES.map(def => {
    const patterns = def.patterns.map(raw => {
        const pNorm = normalizePhrase(raw);
        const isMultiWord = pNorm.includes(" ");
        const hasPercent = pNorm.includes("%");
        const regex = pNorm && !isMultiWord && !hasPercent
            ? new RegExp(`\\b${pNorm.replace(ESCAPE_REGEX_RE, "\\$&")}\\b`)
            : null;
        return { raw, pNorm, isMultiWord, hasPercent, regex };
    });
    const aliasSet = new Set<string>();
    for (const p of def.patterns) {
        const norm = normText(p).replace(/[-/]+/g, " ").trim();
        if (norm)
            aliasSet.add(norm);
    }
    return {
        canonicalKey: def.canonicalKey,
        subject: def.subject,
        label: def.label,
        labelNorm: normText(def.label),
        patterns,
        normalizedAliases: Array.from(aliasSet),
        volatility: def.volatility as KtContentVolatility,
    };
});
const CANONICAL_ALIAS_BY_KEY = new Map<string, CompiledCanonicalAlias>(COMPILED_CANONICAL_ALIASES.map(def => [def.canonicalKey, def]));
function matchCompiledPattern(hayNorm: string, pat: CompiledAliasPattern): boolean {
    if (!pat.pNorm || hayNorm.length < pat.pNorm.length)
        return false;
    if (!hayNorm.includes(pat.pNorm))
        return false;
    if (pat.isMultiWord || pat.hasPercent)
        return true;
    return pat.regex ? pat.regex.test(hayNorm) : false;
}
function hasNormalizedPhrase(hayNorm: string, pNorm: string): boolean {
    if (!pNorm || hayNorm.length < pNorm.length)
        return false;
    if (!hayNorm.includes(pNorm))
        return false;
    if (pNorm.includes(" ") || pNorm.includes("%"))
        return true;
    return getCachedPhraseRegex(pNorm).test(hayNorm);
}
function inferVolatility(subject: string, topic: string, preNormSubject?: string): KtContentVolatility {
    const normSubj = preNormSubject ?? normalizeSubject(subject);
    if (normSubj === "general-awareness") {
        return "volatile";
    }
    const low = normText(`${subject} ${topic}`);
    if (VOLATILITY_CUE_RE.test(low)) {
        return "volatile";
    }
    if (normSubj === "english") {
        return "conceptual";
    }
    return "procedural";
}
function findCanonicalAlias(subject: string, topic: string, preNormSubject?: string): CompiledCanonicalAlias | null {
    const subj = preNormSubject ?? normalizeSubject(subject);
    const tNorm = normalizePhrase(topic);
    if (!tNorm)
        return null;
    const cacheKey = `${subj}\0${tNorm}`;
    const cached = canonicalAliasCache.get(cacheKey);
    if (cached !== undefined)
        return cached;
    let best: { def: CompiledCanonicalAlias; score: number } | null = null;
    const tLen = tNorm.length;
    for (const def of COMPILED_CANONICAL_ALIASES) {
        const subjMatch = def.subject === subj;
        let score = 0;
        for (const pat of def.patterns) {
            const pNorm = pat.pNorm;
            if (!pNorm)
                continue;
            if (tNorm === pNorm) {
                score = Math.max(score, subjMatch ? 12 : 9);
            }
            else if (pNorm.length >= 3 && matchCompiledPattern(tNorm, pat)) {
                score = Math.max(score, (pat.isMultiWord ? 7 : 5) + (subjMatch ? 2 : 0));
            }
            else if (tLen >= 4 && hasNormalizedPhrase(pNorm, tNorm)) {
                score = Math.max(score, 4 + (subjMatch ? 1 : 0));
            }
        }
        if (score > 0 && (!best || score > best.score)) {
            best = { def, score };
        }
    }
    const resolved = best && best.score >= 5 ? best.def : null;
    if (canonicalAliasCache.size >= ALIAS_CACHE_LIMIT) {
        const oldestKey = canonicalAliasCache.keys().next().value;
        if (oldestKey !== undefined)
            canonicalAliasCache.delete(oldestKey);
    }
    canonicalAliasCache.set(cacheKey, resolved);
    return resolved;
}
export function canonicalizeKtTopicKey(subject: string, topic: string): string {
    const s = normalizeSubject(subject);
    const alias = findCanonicalAlias(subject, topic, s);
    if (alias)
        return alias.canonicalKey;
    const t = slugify(topic) || "general";
    return `${s}::${t}`;
}
function hasPhrase(hayNorm: string, phrase: string): boolean {
    const p = normalizePhrase(phrase);
    if (!p)
        return false;
    return hasNormalizedPhrase(hayNorm, p);
}
function tokenizeSignificant(text: string): string[] {
    const raw = normText(text)
        .replace(/[/,.;:!?()]+/g, " ")
        .split(/\s+/);
    const out: string[] = [];
    const seen = new Set<string>();
    for (const tok of raw) {
        if (!tok)
            continue;
        if (tok.length < 2)
            continue;
        if (tok.length === 2 && !KT_SHORT_ALLOW_SET.has(tok))
            continue;
        if (KT_STOP_WORD_SET.has(tok) || seen.has(tok))
            continue;
        seen.add(tok);
        out.push(tok);
    }
    return out;
}
function parseDateMs(raw: unknown): number {
    const s = String(raw || "").trim();
    if (!s)
        return NaN;
    const m = s.match(DATE_PREFIX_RE);
    if (m)
        return Date.parse(`${m[1]}-${m[2]}-${m[3]}T00:00:00Z`);
    return Date.parse(s);
}
function normalizeDateIso(raw: unknown): string {
    const s = String(raw || "").trim();
    if (!s)
        return "";
    const m = s.match(DATE_PREFIX_RE);
    if (m)
        return `${m[1]}-${m[2]}-${m[3]}`;
    const ts = Date.parse(s);
    return Number.isFinite(ts) ? new Date(ts).toISOString().slice(0, 10) : "";
}
function computeAgeDays(dateIso: string, nowMs: number): number {
    const ts = parseDateMs(dateIso);
    if (!Number.isFinite(ts))
        return 14;
    return Math.max(0, Number(((nowMs - ts) / 86_400_000).toFixed(2)));
}
function isTemplatePlaceholder(val: unknown): boolean {
    const s = String(val || "").trim();
    if (!s)
        return true;
    return /^<[^>]+>$/.test(s) || s.includes("<Exact Topic>") || s.includes("<Specific 1-line");
}
function buildTopicAliases(subject: string, topic: string, confusablePair: string, resolvedAlias?: CompiledCanonicalAlias | null): string[] {
    const aliasDef = resolvedAlias === undefined ? findCanonicalAlias(subject, topic) : resolvedAlias;
    const set = new Set<string>();
    const tClean = normalizePhrase(topic);
    if (tClean)
        set.add(tClean);
    if (aliasDef) {
        for (const p of aliasDef.normalizedAliases)
            set.add(p);
    }
    if (confusablePair) {
        for (const part of confusablePair.split(CONFUSABLE_SPLIT_RE)) {
            const cleaned = normText(part.replace(PAREN_GROUP_RE, "")).trim();
            if (cleaned.length >= 2)
                set.add(cleaned);
        }
    }
    return Array.from(set).filter(Boolean).slice(0, 12);
}
function mergeKtRecord(map: Map<string, KtTopicRecord>, incoming: KtTopicRecord): void {
    const prev = map.get(incoming.topicKey);
    if (!prev) {
        map.set(incoming.topicKey, incoming);
        return;
    }
    prev.errorCount = Math.max(prev.errorCount, incoming.errorCount);
    if (incoming.source === "track_tag" || incoming.source === "radar_log") {
        prev.errorCount = prev.errorCount + (incoming.source === "track_tag" && prev.source === "track_tag" ? 1 : 0);
    }
    prev.highConfCount = Math.max(prev.highConfCount, incoming.highConfCount);
    if (incoming.source === "track_tag" && prev.source === "track_tag") {
        prev.highConfCount = Math.max(prev.highConfCount, incoming.highConfCount);
    }
    prev.dueForRevision = prev.dueForRevision || incoming.dueForRevision;
    if (incoming.rawPriority > prev.rawPriority)
        prev.rawPriority = incoming.rawPriority;
    if (incoming.lastSeenDate && (!prev.lastSeenDate || incoming.lastSeenDate > prev.lastSeenDate)) {
        prev.lastSeenDate = incoming.lastSeenDate;
        prev.ageDays = incoming.ageDays;
    }
    else if (incoming.source === "radar_due" && incoming.ageDays >= 0) {
        prev.ageDays = incoming.ageDays;
    }
    if (incoming.actionDrill && (!prev.actionDrill || incoming.actionDrill.length > prev.actionDrill.length)) {
        prev.actionDrill = incoming.actionDrill;
    }
    if (incoming.confusablePair && !prev.confusablePair) {
        prev.confusablePair = incoming.confusablePair;
    }
    if (incoming.scaffoldTier && (prev.scaffoldTier === "Drill" || !prev.scaffoldTier)) {
        prev.scaffoldTier = incoming.scaffoldTier;
    }
    const aliasSet = new Set([...prev.aliases, ...incoming.aliases]);
    prev.aliases = Array.from(aliasSet).slice(0, 14);
}
interface KtTrackTally {
    subj: string;
    topic: string;
    errCnt: number;
    hcCnt: number;
    latestDate: string;
    action: string;
    aliasDef: CompiledCanonicalAlias | null;
}
function parseTrackTagsForKt(markdown: string, nowMs: number, fallbackDate: string): KtTopicRecord[] {
    const out: KtTopicRecord[] = [];
    const scan = String(markdown || "").replace(/```[\s\S]*?```/g, " ");
    const re = /\[TRACK\s*\|([^\]]+)\]/gi;
    const counts = new Map<string, KtTrackTally>();
    let m: RegExpExecArray | null;
    while ((m = re.exec(scan)) !== null) {
        const fields: Record<string, string> = {};
        for (const seg of String(m[1] || "").split("|")) {
            const idx = seg.indexOf(":");
            if (idx === -1)
                continue;
            const k = seg.slice(0, idx).trim().toLowerCase();
            const v = seg.slice(idx + 1).trim();
            if (k && v)
                fields[k] = v;
        }
        const rawSubj = fields.subject || "";
        const rawTopic = fields.topic || "";
        if (isTemplatePlaceholder(rawSubj) || isTemplatePlaceholder(rawTopic))
            continue;
        const subj = normalizeSubject(rawSubj);
        const aliasDef = findCanonicalAlias(subj, rawTopic, subj);
        const key = aliasDef ? aliasDef.canonicalKey : `${subj}::${slugify(rawTopic) || "general"}`;
        const conf = String(fields.conf || fields.confidence || "").toLowerCase();
        const isHigh = conf.startsWith("hi") || conf.includes("sure");
        const dateIso = normalizeDateIso(fields.date || "") || fallbackDate;
        const action = isTemplatePlaceholder(fields.action || "") ? "" : String(fields.action || "").trim();
        const cur = counts.get(key) || { subj, topic: rawTopic.trim(), errCnt: 0, hcCnt: 0, latestDate: "", action: "", aliasDef };
        cur.errCnt += 1;
        if (isHigh)
            cur.hcCnt += 1;
        if (dateIso && (!cur.latestDate || dateIso > cur.latestDate))
            cur.latestDate = dateIso;
        if (action && (!cur.action || isHigh))
            cur.action = action;
        counts.set(key, cur);
    }
    for (const [key, item] of counts.entries()) {
        const ageDays = item.latestDate ? computeAgeDays(item.latestDate, nowMs) : 5;
        out.push({
            topicKey: key,
            subject: item.subj,
            topic: item.topic,
            normalizedTopic: normText(item.topic),
            errorCount: item.errCnt,
            highConfCount: item.hcCnt,
            ageDays,
            lastSeenDate: item.latestDate,
            lastCorrectDate: "",
            rawPriority: Number((item.errCnt * (item.hcCnt > 0 ? 2.2 : 1.0)).toFixed(2)),
            scaffoldTier: item.hcCnt > 0 || item.errCnt >= 3 ? "Scaffold" : "Drill",
            confusablePair: "",
            actionDrill: item.action,
            dueForRevision: ageDays >= 3 || item.hcCnt > 0,
            volatility: inferVolatility(item.subj, item.topic, item.subj),
            aliases: buildTopicAliases(item.subj, item.topic, "", item.aliasDef),
            source: "track_tag",
        });
    }
    return out;
}
/**
 * Parse `core/Weak Areas & Mistake Radar.md` (distill.py format) plus optional
 * `mentor-profile.md` `[TRACK | ...]` tags into normalized KT topic records.
 */
export function parseWeakAreasRadarMarkdown(markdown: string, options: ParseWeakAreasRadarOptions = {}): { generatedDate: string; trackedMistakesCount: number; records: KtTopicRecord[] } {
    const nowMs = Number(options.nowMs || Date.now()) || Date.now();
    const raw = String(markdown || "");
    const headerDateMatch = raw.match(/Auto-generated on\s+`?(\d{4}-\d{2}-\d{2})`?/i);
    const generatedDate = headerDateMatch ? headerDateMatch[1] : "";
    const countMatch = raw.match(/Tracked Mistakes:\s*\*?\*?(\d+)\*?\*?/i);
    const trackedMistakesCount = countMatch ? Number(countMatch[1]) : 0;
    const map = new Map<string, KtTopicRecord>();
    const lines = raw.split(/\r?\n/);
    let section = "none";
    // Keep per-topic log tallies separately so radar_log can enrich counts accurately
    const logTallies = new Map<string, KtTrackTally>();
    for (const rawLine of lines) {
        const line = rawLine.trim();
        if (!line)
            continue;
        if (/^##\s+/.test(line)) {
            if (/due today|spaced revision/i.test(line))
                section = "due";
            else if (/top recurring|weak topics/i.test(line))
                section = "top";
            else if (/recent mistake log|action drills/i.test(line))
                section = "log";
            else
                section = "none";
            continue;
        }
        if (!line.startsWith("-"))
            continue;
        if (section === "due" || section === "top") {
            // Matches:
            // - **Quant → % Change Base** (3x, 9d ago · ⚡ 2 High-Conf) [Score: 8.4 · Scaffold] — Drill: ... | Pair: ...
            // - **Quant → Compound Interest** (2x, 1 High-Conf) [Score: 6.2 · Drill] | Pair: SI vs CI
            const head = line.match(/^-\s*\*\*([^*]+?)\s*(?:→|->|\/)\s*([^*]+?)\*\*\s*\(([^)]*)\)(.*)$/);
            if (!head)
                continue;
            const subj = normalizeSubject(head[1].trim());
            const topic = head[2].trim();
            const paren = head[3] || "";
            const rest = head[4] || "";
            const cntMatch = paren.match(/(\d+)\s*x/i);
            const ageMatch = paren.match(/(\d+(?:\.\d+)?)\s*d\s*ago/i);
            const hcMatch = paren.match(/(\d+)\s*High-Conf/i);
            const scoreMatch = rest.match(/Score:\s*([0-9]+(?:\.[0-9]+)?)/i);
            const tierMatch = rest.match(/\[(?:Score:\s*[0-9.]+\s*·\s*)?([A-Za-z-]+)\]/i);
            const drillMatch = rest.match(/(?:—|--|-)\s*Drill:\s*([^|]+?)(?:\s*\|\s*Pair:|$)/i);
            const pairMatch = rest.match(/\|\s*Pair:\s*(.+)$/i);
            const errorCount = cntMatch ? Math.max(1, Number(cntMatch[1])) : 1;
            const ageDays = ageMatch ? Math.max(0, Number(ageMatch[1])) : (generatedDate ? computeAgeDays(generatedDate, nowMs) : 5);
            const highConfCount = hcMatch ? Number(hcMatch[1]) : (/high-conf/i.test(paren) ? 1 : 0);
            const rawPriority = scoreMatch ? Number(scoreMatch[1]) : errorCount * (highConfCount > 0 ? 1.8 : 1.0);
            const scaffoldTier = tierMatch ? tierMatch[1].trim() : (highConfCount > 0 ? "Scaffold" : "Drill");
            const actionDrill = drillMatch ? drillMatch[1].trim() : "";
            const confusablePair = pairMatch ? pairMatch[1].trim() : "";
            const aliasDef = findCanonicalAlias(subj, topic, subj);
            const topicKey = aliasDef ? aliasDef.canonicalKey : `${subj}::${slugify(topic) || "general"}`;
            mergeKtRecord(map, {
                topicKey,
                subject: subj,
                topic,
                normalizedTopic: normText(topic),
                errorCount,
                highConfCount,
                ageDays,
                lastSeenDate: generatedDate,
                lastCorrectDate: "",
                rawPriority,
                scaffoldTier,
                confusablePair,
                actionDrill,
                dueForRevision: section === "due",
                volatility: inferVolatility(subj, topic, subj),
                aliases: buildTopicAliases(subj, topic, confusablePair, aliasDef),
                source: section === "due" ? "radar_due" : "radar_top",
            });
            continue;
        }
        if (section === "log") {
            // Matches:
            // - `2026-12-10` **General Awareness / SDF vs Reverse Repo** [Oliveboard · Conceptual · Conf: High]: Check collateral
            const logMatch = line.match(/^-\s*`?(\d{4}-\d{2}-\d{2})`?\s*\*\*([^*]+?)\s*(?:\/|→|->)\s*([^*]+?)\*\*\s*\[([^\]]*)\]\s*:?\s*(.*)$/);
            if (!logMatch)
                continue;
            const dateIso = logMatch[1];
            const subj = normalizeSubject(logMatch[2].trim());
            const topic = logMatch[3].trim();
            const badge = logMatch[4] || "";
            const action = logMatch[5].trim();
            const isHigh = /conf\s*:\s*high/i.test(badge);
            const aliasDef = findCanonicalAlias(subj, topic, subj);
            const key = aliasDef ? aliasDef.canonicalKey : `${subj}::${slugify(topic) || "general"}`;
            const cur = logTallies.get(key) || { errCnt: 0, hcCnt: 0, latestDate: "", action: "", subj, topic, aliasDef };
            cur.errCnt += 1;
            if (isHigh)
                cur.hcCnt += 1;
            if (!cur.latestDate || dateIso > cur.latestDate)
                cur.latestDate = dateIso;
            if (action && (!cur.action || isHigh))
                cur.action = action;
            logTallies.set(key, cur);
        }
    }
    for (const [key, item] of logTallies.entries()) {
        const ageDays = item.latestDate ? computeAgeDays(item.latestDate, nowMs) : 5;
        mergeKtRecord(map, {
            topicKey: key,
            subject: item.subj,
            topic: item.topic,
            normalizedTopic: normText(item.topic),
            errorCount: item.errCnt,
            highConfCount: item.hcCnt,
            ageDays,
            lastSeenDate: item.latestDate,
            lastCorrectDate: "",
            rawPriority: Number((item.errCnt * (item.hcCnt > 0 ? 2.0 : 1.0)).toFixed(2)),
            scaffoldTier: item.hcCnt > 0 ? "Scaffold" : "Drill",
            confusablePair: "",
            actionDrill: item.action,
            dueForRevision: ageDays >= 3 || item.hcCnt > 0,
            volatility: inferVolatility(item.subj, item.topic, item.subj),
            aliases: buildTopicAliases(item.subj, item.topic, "", item.aliasDef),
            source: "radar_log",
        });
    }
    // Also parse any raw [TRACK | ...] tags inside radarMarkdown or extraMarkdown (e.g., mentor-profile.md)
    const extraCombined = [raw, String(options.extraMarkdown || "")].filter(Boolean).join("\n");
    for (const rec of parseTrackTagsForKt(extraCombined, nowMs, generatedDate)) {
        mergeKtRecord(map, rec);
    }
    const records = Array.from(map.values());
    return {
        generatedDate,
        trackedMistakesCount: Math.max(trackedMistakesCount, records.reduce((acc, r) => acc + r.errorCount, 0)),
        records,
    };
}
/**
 * Compute CPF (arXiv:2404.12127) + KARL (arXiv:2402.12291) personalized forgetting
 * and prerequisite propagation across the topic graph.
 */
export function buildKnowledgeTracingState(input: BuildKnowledgeTracingInput = {}): KnowledgeTracingState {
    const nowMs = Number(input.nowMs || Date.now()) || Date.now();
    const includeDefaults = input.includeDefaultPrereqs !== false;
    const edges: KtPrerequisiteEdge[] = [
        ...(includeDefaults ? DEFAULT_SBI_PREREQUISITE_EDGES : []),
        ...(Array.isArray(input.prerequisiteEdges) ? input.prerequisiteEdges : []),
    ];
    const mergedRecords = new Map<string, KtTopicRecord>();
    let generatedDate = "";
    let trackedMistakesCount = 0;
    if (input.radarMarkdown || input.mentorMarkdown) {
        const parsed = parseWeakAreasRadarMarkdown(input.radarMarkdown || "", {
            extraMarkdown: input.mentorMarkdown || "",
            nowMs,
        });
        generatedDate = parsed.generatedDate;
        trackedMistakesCount = parsed.trackedMistakesCount;
        for (const r of parsed.records)
            mergeKtRecord(mergedRecords, r);
    }
    for (const raw of input.records || []) {
        if (!raw || !raw.topic)
            continue;
        const subject = normalizeSubject(raw.subject || "");
        const topic = String(raw.topic).trim();
        const needsAliasLookup = !raw.topicKey || !Array.isArray(raw.aliases) || raw.aliases.length === 0;
        const aliasDef = needsAliasLookup ? findCanonicalAlias(subject, topic, subject) : null;
        const topicKey = raw.topicKey || (aliasDef ? aliasDef.canonicalKey : `${subject}::${slugify(topic) || "general"}`);
        const errorCount = Math.max(0, Number(raw.errorCount ?? 1) || 0);
        const highConfCount = Math.max(0, Number(raw.highConfCount ?? 0) || 0);
        const lastSeenDate = normalizeDateIso(raw.lastSeenDate || "");
        const ageDays = Number.isFinite(Number(raw.ageDays))
            ? Math.max(0, Number(raw.ageDays))
            : (lastSeenDate ? computeAgeDays(lastSeenDate, nowMs) : 7);
        const confusablePair = String(raw.confusablePair || "").trim();
        mergeKtRecord(mergedRecords, {
            topicKey,
            subject,
            topic,
            normalizedTopic: normText(topic),
            errorCount,
            highConfCount,
            ageDays,
            lastSeenDate,
            lastCorrectDate: normalizeDateIso(raw.lastCorrectDate || ""),
            rawPriority: Number(raw.rawPriority ?? (errorCount * (highConfCount > 0 ? 2.0 : 1.0))),
            scaffoldTier: String(raw.scaffoldTier || (highConfCount > 0 ? "Scaffold" : "Drill")),
            confusablePair,
            actionDrill: String(raw.actionDrill || "").trim(),
            dueForRevision: Boolean(raw.dueForRevision ?? (ageDays >= 3 || highConfCount > 0)),
            volatility: raw.volatility || inferVolatility(subject, topic, subject),
            aliases: Array.isArray(raw.aliases) && raw.aliases.length
                ? raw.aliases
                : buildTopicAliases(subject, topic, confusablePair, aliasDef),
            source: raw.source || "manual",
        });
    }
    const countFromRecs = Array.from(mergedRecords.values()).reduce((acc, r) => acc + r.errorCount, 0);
    trackedMistakesCount = Math.max(trackedMistakesCount, countFromRecs);
    // Build adjacency lists for prerequisite propagation (cycle-safe)
    const outgoing = new Map<string, KtPrerequisiteEdge[]>();
    const incoming = new Map<string, KtPrerequisiteEdge[]>();
    for (const e of edges) {
        if (!e.from || !e.to || e.from === e.to)
            continue;
        const outList = outgoing.get(e.from) || [];
        outList.push(e);
        outgoing.set(e.from, outList);
        const inList = incoming.get(e.to) || [];
        inList.push(e);
        incoming.set(e.to, inList);
    }
    // First pass: direct mastery, stability, Ebbinghaus/CPF retention, direct urgency
    const nodesByKey = new Map<string, KtNodePriority>();
    for (const rec of mergedRecords.values()) {
        const errPenalty = Math.min(0.68, Math.log1p(rec.errorCount) * 0.24);
        const hcPenalty = Math.min(0.28, rec.highConfCount * 0.14);
        const rawMastery = Number(clampNum(0.86 - errPenalty - hcPenalty, 0.08, 0.95).toFixed(4));
        // KARL content-aware base stability (days): volatile GA decays fastest
        const baseStability = rec.volatility === "volatile" ? 5.5 : rec.volatility === "procedural" ? 9.5 : 13.0;
        const errFactor = 1 / (1 + Math.log1p(rec.errorCount) * 0.55);
        const hcStabilityFactor = rec.highConfCount > 0 ? Math.max(0.45, 0.72 - rec.highConfCount * 0.08) : 1.0;
        const stabilityDays = Number(clampNum(baseStability * errFactor * hcStabilityFactor, 1.5, 21.0).toFixed(2));
        const retention = Number(clampNum(Math.exp(-rec.ageDays / Math.max(1, stabilityDays)), 0.05, 1.0).toFixed(4));
        const forgetAmount = 1 - retention;
        const hcBoost = rec.highConfCount > 0 ? Math.min(0.32, 0.18 + rec.highConfCount * 0.06) : 0;
        const dueBoost = rec.dueForRevision ? 0.12 : 0;
        const errUrgency = Math.min(0.30, Math.log1p(rec.errorCount) * 0.13);
        const directUrgency = Number(clampNum(forgetAmount * 0.52 + errUrgency + hcBoost + dueBoost, 0.05, 1.0).toFixed(4));
        nodesByKey.set(rec.topicKey, {
            topicKey: rec.topicKey,
            subject: rec.subject,
            topic: rec.topic,
            normalizedTopic: rec.normalizedTopic,
            errorCount: rec.errorCount,
            highConfCount: rec.highConfCount,
            ageDays: rec.ageDays,
            dueForRevision: rec.dueForRevision,
            volatility: rec.volatility,
            rawMastery,
            stabilityDays,
            retention,
            directUrgency,
            prerequisitePenalty: 0,
            effectiveMastery: rawMastery,
            effectiveUrgency: directUrgency,
            continuityScore: 0,
            recommendedMode: "balanced",
            boostFactor: 1.0,
            refreshPriority: 0,
            nextReviewDays: Math.max(1, Math.round(stabilityDays * retention)),
            triggeredByPrereqs: [],
            dependentTopicsAffected: [],
            confusablePair: rec.confusablePair,
            actionDrill: rec.actionDrill,
            aliases: rec.aliases,
            lastSeenDate: rec.lastSeenDate,
        });
    }
    // Ensure direct downstream dependents of weak/decaying prerequisites are tracked
    // even if the learner hasn't logged a mistake on the successor topic yet!
    const seedKeys = Array.from(nodesByKey.keys());
    for (const key of seedKeys) {
        const srcNode = nodesByKey.get(key);
        if (!srcNode)
            continue;
        if (srcNode.directUrgency < 0.35 && srcNode.highConfCount === 0)
            continue;
        for (const edge of outgoing.get(key) || []) {
            if (nodesByKey.has(edge.to))
                continue;
            const def = CANONICAL_ALIAS_BY_KEY.get(edge.to);
            if (!def)
                continue;
            nodesByKey.set(edge.to, {
                topicKey: edge.to,
                subject: def.subject,
                topic: def.label,
                normalizedTopic: def.labelNorm,
                errorCount: 0,
                highConfCount: 0,
                ageDays: srcNode.ageDays,
                dueForRevision: false,
                volatility: def.volatility,
                rawMastery: 0.78,
                stabilityDays: def.volatility === "volatile" ? 6.0 : 11.0,
                retention: 0.85,
                directUrgency: 0.14,
                prerequisitePenalty: 0,
                effectiveMastery: 0.78,
                effectiveUrgency: 0.14,
                continuityScore: 0,
                recommendedMode: "balanced",
                boostFactor: 1.0,
                refreshPriority: 0,
                nextReviewDays: 5,
                triggeredByPrereqs: [],
                dependentTopicsAffected: [],
                confusablePair: "",
                actionDrill: `Reinforce prerequisite ${srcNode.topic} before timed ${def.label} drills`,
                aliases: [...def.normalizedAliases],
                lastSeenDate: srcNode.lastSeenDate,
            });
        }
    }
    // Second pass: multi-hop CPF prerequisite decay propagation (2 iterations, bounded, cycle-safe)
    const allKeys = Array.from(nodesByKey.keys());
    for (let pass = 0; pass < 2; pass += 1) {
        const penaltyDelta = new Map<string, { penalty: number; prereqs: Set<string> }>();
        for (const key of allKeys) {
            const node = nodesByKey.get(key);
            if (!node)
                continue;
            const inEdges = incoming.get(key) || [];
            let totalPen = 0;
            const prereqs = new Set<string>();
            for (const e of inEdges) {
                const pre = nodesByKey.get(e.from);
                if (!pre)
                    continue;
                // Forgetting/weakness of prerequisite penalizes successor proportional to edge weight
                const preDeficit = clampNum((1 - pre.retention) * 0.65 + (1 - pre.effectiveMastery) * 0.35 + (pre.highConfCount > 0 ? 0.15 : 0), 0, 1);
                const contrib = preDeficit * e.weight;
                if (contrib >= 0.16) {
                    totalPen = Math.max(totalPen, contrib * 0.85) + contrib * 0.15;
                    prereqs.add(pre.topicKey);
                }
            }
            if (totalPen > 0) {
                penaltyDelta.set(key, { penalty: clampNum(totalPen, 0, 0.85), prereqs });
            }
        }
        for (const [key, info] of penaltyDelta.entries()) {
            const node = nodesByKey.get(key);
            if (!node)
                continue;
            node.prerequisitePenalty = Number(Math.max(node.prerequisitePenalty, info.penalty).toFixed(4));
            node.triggeredByPrereqs = Array.from(new Set([...node.triggeredByPrereqs, ...info.prereqs]));
            node.effectiveMastery = Number(clampNum(node.rawMastery * (1 - node.prerequisitePenalty * 0.45), 0.05, 0.95).toFixed(4));
            node.effectiveUrgency = Number(clampNum(Math.max(node.directUrgency, node.directUrgency * 0.72 + node.prerequisitePenalty * 0.56), 0.05, 1.0).toFixed(4));
        }
    }
    // Record downstream impact & CaRe-KT continuity score + recommended mode + refresh priority
    const topics: KtNodePriority[] = [];
    for (const key of allKeys) {
        const node = nodesByKey.get(key);
        if (!node)
            continue;
        const outEdges = outgoing.get(key) || [];
        const affected = outEdges
            .map(e => e.to)
            .filter(toKey => nodesByKey.has(toKey) || outEdges.length > 0);
        node.dependentTopicsAffected = Array.from(new Set(affected));
        // CaRe-KT continuity: high when a node bridges active weak prerequisites & successors
        const inCount = node.triggeredByPrereqs.length;
        const outImpact = node.dependentTopicsAffected.length;
        const continuityRaw = node.effectiveUrgency * 0.48 +
            Math.min(0.32, outImpact * 0.10) +
            Math.min(0.20, inCount * 0.10);
        node.continuityScore = Number(clampNum(continuityRaw, 0, 1).toFixed(4));
        // TutorLLM / QBAT mode assignment
        if (node.highConfCount > 0 || node.effectiveUrgency >= 0.62 || node.prerequisitePenalty >= 0.30) {
            node.recommendedMode = "deep";
        }
        else if (node.effectiveUrgency >= 0.32 || node.dueForRevision || node.prerequisitePenalty >= 0.18) {
            node.recommendedMode = "balanced";
        }
        else {
            node.recommendedMode = "fast";
        }
        // Reranking boost factor for hybrid web/KB search (strictly bounded 1.0..1.45)
        const rawBoost = 1.0 +
            node.effectiveUrgency * 0.24 +
            (node.highConfCount > 0 ? 0.12 : 0) +
            node.prerequisitePenalty * 0.09;
        node.boostFactor = Number(clampNum(rawBoost, 1.0, 1.45).toFixed(4));
        // Proactive web_watch_delta refresh priority (KARL content-aware scheduling)
        const volBonus = node.volatility === "volatile" ? 0.22 : node.volatility === "procedural" ? 0.06 : 0.0;
        const prereqImpactBonus = Math.min(0.24, outImpact * 0.07);
        const hcRefreshBonus = node.highConfCount > 0 ? 0.18 : 0;
        const rawRefresh = node.effectiveUrgency * 0.56 +
            (1 - node.retention) * 0.20 +
            volBonus +
            prereqImpactBonus +
            hcRefreshBonus;
        node.refreshPriority = Number(clampNum(rawRefresh, 0, 1.5).toFixed(4));
        // KARL retention scheduling interval (days until next recommended check/drill)
        const targetFactor = node.highConfCount > 0 ? 0.55 : node.dueForRevision ? 0.6 : 0.9;
        node.nextReviewDays =
            node.dueForRevision || node.effectiveUrgency >= 0.72
                ? 0
                : Math.max(1, Math.round(node.stabilityDays * Math.max(0.25, node.retention) * targetFactor));
        topics.push(node);
    }
    topics.sort((a, b) => b.effectiveUrgency - a.effectiveUrgency ||
        b.highConfCount - a.highConfCount ||
        b.refreshPriority - a.refreshPriority);
    const byTopicKey: Record<string, KtNodePriority> = {};
    for (const t of topics)
        byTopicKey[t.topicKey] = t;
    const dueTodayKeys = topics.filter(t => t.dueForRevision).map(t => t.topicKey);
    const highConfKeys = topics.filter(t => t.highConfCount > 0).map(t => t.topicKey);
    const avgRetention = topics.length
        ? Number((topics.reduce((acc, t) => acc + t.retention, 0) / topics.length).toFixed(4))
        : 1;
    const avgEffectiveMastery = topics.length
        ? Number((topics.reduce((acc, t) => acc + t.effectiveMastery, 0) / topics.length).toFixed(4))
        : 1;
    return {
        version: 1,
        generatedDate,
        trackedMistakesCount,
        nowMs,
        topics,
        byTopicKey,
        edges,
        dueTodayKeys,
        highConfKeys,
        summary: {
            topicCount: topics.length,
            dueTodayCount: dueTodayKeys.length,
            highConfTopicCount: highConfKeys.length,
            deepModeTopicCount: topics.filter(t => t.recommendedMode === "deep").length,
            prereqPenalizedCount: topics.filter(t => t.prerequisitePenalty >= 0.16).length,
            avgRetention,
            avgEffectiveMastery,
            topPriorityTopics: topics.slice(0, 5).map(t => t.topicKey),
        },
    };
}
function emptyQueryProfile(query: string): KtQueryProfile {
    return {
        matched: false,
        query,
        matchedTopics: [],
        primaryTopic: null,
        maxUrgency: 0,
        minEffectiveMastery: 1,
        minRetention: 1,
        hasHighConfMistake: false,
        dueForRevision: false,
        prerequisitePenalty: 0,
        continuityScore: 0,
        recommendedMode: "balanced",
        boostFactor: 1.0,
        shouldForceResidualRound2: false,
        extraSubQueries: 0,
        extraMaxHits: 0,
        triggeredByPrereqs: [],
        dependentTopicsAffected: [],
        drillKeywords: [],
        reason: "no_matching_weak_topic",
    };
}
function toMatchedView(node: KtNodePriority, matchKind: KtMatchedTopicView["matchKind"], matchScore: number): KtMatchedTopicView {
    return {
        topicKey: node.topicKey,
        subject: node.subject,
        topic: node.topic,
        matchKind,
        matchScore: Number(matchScore.toFixed(3)),
        retention: node.retention,
        effectiveMastery: node.effectiveMastery,
        effectiveUrgency: node.effectiveUrgency,
        prerequisitePenalty: node.prerequisitePenalty,
        highConfCount: node.highConfCount,
        dueForRevision: node.dueForRevision,
        recommendedMode: node.recommendedMode,
        triggeredByPrereqs: [...node.triggeredByPrereqs],
        dependentTopicsAffected: [...node.dependentTopicsAffected],
        confusablePair: node.confusablePair,
        actionDrill: node.actionDrill,
    };
}
/**
 * Evaluate how strongly a search query touches weak, decaying, high-confidence-error,
 * or prerequisite-penalized topics in the learner's Knowledge Tracing graph.
 */
export function evaluateQueryKnowledgeTracing(ktState: KnowledgeTracingState | null | undefined, query: string): KtQueryProfile {
    const cleanQ = String(query || "").trim();
    if (!ktState || !ktState.topics.length || !cleanQ) {
        return emptyQueryProfile(cleanQ);
    }
    const qNorm = normalizePhrase(cleanQ);
    const qTokens = new Set(tokenizeSignificant(qNorm));
    const matchedMap = new Map<string, KtMatchedTopicView>();
    for (const node of ktState.topics) {
        let score = 0;
        let kind: KtMatchedTopicView["matchKind"] = "direct";
        const topicPhrase = getCachedNodeTopicPhrase(node);
        if (topicPhrase && hasNormalizedPhrase(qNorm, topicPhrase)) {
            score = 4.0;
            kind = "direct";
        }
        else {
            const aliasPhrases = getCachedNodeAliasPhrases(node);
            for (const alias of aliasPhrases) {
                if (hasNormalizedPhrase(qNorm, alias)) {
                    const pts = alias.includes(" ") ? 3.5 : 2.6;
                    if (pts > score) {
                        score = pts;
                        kind = "alias";
                    }
                }
            }
            if (score === 0) {
                const nodeToks = getCachedNodeTokens(node);
                let hits = 0;
                for (const t of nodeToks) {
                    if (qTokens.has(t))
                        hits += 1;
                }
                if (hits >= 2 || (hits === 1 && nodeToks.length === 1)) {
                    score = hits * 1.4;
                    kind = "alias";
                }
            }
        }
        if (score > 0) {
            matchedMap.set(node.topicKey, toMatchedView(node, kind, score));
        }
    }
    // Also check if the query mentions a canonical successor topic whose prerequisite is weak in ktState
    for (const def of COMPILED_CANONICAL_ALIASES) {
        if (matchedMap.has(def.canonicalKey))
            continue;
        const node = ktState.byTopicKey[def.canonicalKey];
        if (!node || (node.prerequisitePenalty < 0.16 && node.effectiveUrgency < 0.30))
            continue;
        const hitAlias = def.patterns.some(pat => pat.pNorm.length >= 2 && matchCompiledPattern(qNorm, pat));
        if (!hitAlias)
            continue;
        matchedMap.set(node.topicKey, toMatchedView(node, "prerequisite_downstream", 2.8));
    }
    if (matchedMap.size === 0) {
        return emptyQueryProfile(cleanQ);
    }
    // Expand upstream weak prerequisites that caused penalties on matched topics
    const baseMatched = Array.from(matchedMap.values());
    for (const m of baseMatched) {
        for (const preKey of m.triggeredByPrereqs) {
            if (matchedMap.has(preKey))
                continue;
            const preNode = ktState.byTopicKey[preKey];
            if (!preNode)
                continue;
            matchedMap.set(preKey, toMatchedView(preNode, "prerequisite_upstream", 1.8));
        }
    }
    const matchedTopics = Array.from(matchedMap.values()).sort((a, b) => b.matchScore * (0.6 + b.effectiveUrgency) - a.matchScore * (0.6 + a.effectiveUrgency));
    const primary = matchedTopics[0];
    const maxUrgency = Number(Math.max(...matchedTopics.map(t => t.effectiveUrgency)).toFixed(4));
    const minEffectiveMastery = Number(Math.min(...matchedTopics.map(t => t.effectiveMastery)).toFixed(4));
    const minRetention = Number(Math.min(...matchedTopics.map(t => t.retention)).toFixed(4));
    const hasHighConfMistake = matchedTopics.some(t => t.highConfCount > 0);
    const dueForRevision = matchedTopics.some(t => t.dueForRevision);
    const prerequisitePenalty = Number(Math.max(...matchedTopics.map(t => t.prerequisitePenalty)).toFixed(4));
    const triggeredByPrereqs = Array.from(new Set(matchedTopics.flatMap(t => t.triggeredByPrereqs)));
    const dependentTopicsAffected = Array.from(new Set(matchedTopics.flatMap(t => t.dependentTopicsAffected)));
    const continuityScore = Number(Math.max(...matchedTopics.map(t => ktState.byTopicKey[t.topicKey]?.continuityScore || 0)).toFixed(4));
    let recommendedMode: KtSearchMode = "balanced";
    if (hasHighConfMistake || maxUrgency >= 0.62 || prerequisitePenalty >= 0.28) {
        recommendedMode = "deep";
    }
    else if (maxUrgency < 0.28 && !dueForRevision && prerequisitePenalty < 0.16) {
        recommendedMode = "fast";
    }
    const shouldForceResidualRound2 = hasHighConfMistake || maxUrgency >= 0.60 || prerequisitePenalty >= 0.26;
    const extraSubQueries = recommendedMode === "deep" ? 2 : dueForRevision ? 1 : 0;
    const extraMaxHits = recommendedMode === "deep" ? 4 : dueForRevision ? 2 : 0;
    const rawBoost = 1.0 +
        maxUrgency * 0.22 +
        (hasHighConfMistake ? 0.12 : 0) +
        prerequisitePenalty * 0.10;
    const boostFactor = Number(clampNum(rawBoost, 1.0, 1.45).toFixed(4));
    const drillKeywordSet = new Set<string>();
    for (const t of matchedTopics.slice(0, 3)) {
        for (const tok of tokenizeSignificant(`${t.topic} ${t.confusablePair}`)) {
            drillKeywordSet.add(tok);
        }
    }
    const drillKeywords = Array.from(drillKeywordSet).slice(0, 10);
    const reasons: string[] = [];
    if (hasHighConfMistake)
        reasons.push("high_conf_hypercorrection");
    if (prerequisitePenalty >= 0.16)
        reasons.push("prerequisite_decay_penalty");
    if (dueForRevision)
        reasons.push("spaced_revision_due");
    if (minRetention < 0.55)
        reasons.push("low_retention_decay");
    if (!reasons.length)
        reasons.push("matched_weak_topic");
    return {
        matched: true,
        query: cleanQ,
        matchedTopics: matchedTopics.slice(0, 6),
        primaryTopic: primary,
        maxUrgency,
        minEffectiveMastery,
        minRetention,
        hasHighConfMistake,
        dueForRevision,
        prerequisitePenalty,
        continuityScore,
        recommendedMode,
        boostFactor,
        shouldForceResidualRound2,
        extraSubQueries,
        extraMaxHits,
        triggeredByPrereqs,
        dependentTopicsAffected,
        drillKeywords,
        reason: reasons.join("+"),
    };
}
const DRILL_CONTENT_HINT_RE = /\b(practice|drill|worked example|solved|shortcut|mistake|trap|pitfall|common error|exception|rule|comparison|vs\.?|difference between|formula|derivation|checklist)\b/i;
/**
 * Compute bounded per-hit reranking boost factor for `rerankAndPruneWebHits`.
 * Untrusted SEO or injection-flagged hits are NEVER boosted.
 */
export function scoreHitKnowledgeTracingBoost(
    hitText: string,
    ktStateOrProfile: KnowledgeTracingState | KtQueryProfile | null | undefined,
    options: { injectionFlagged?: boolean; seoSpamFlagged?: boolean; authorityTier?: string } = {}
): KtHitBoostResult {
    const neutral: KtHitBoostResult = {
        factor: 1.0,
        matchedTopicKey: "",
        matchedTopic: "",
        highConfBoost: false,
        prereqTriggered: false,
        drillMatch: false,
        reasons: [],
    };
    if (!ktStateOrProfile)
        return neutral;
    if (options.injectionFlagged ||
        options.seoSpamFlagged ||
        options.authorityTier === "low_trust_seo") {
        return neutral;
    }
    const hayRaw = String(hitText || "");
    const hayNorm = normText(hayRaw).replace(/[-/]+/g, " ").replace(/\s+/g, " ").trim();
    if (!hayNorm)
        return neutral;
    const isProfile = "matchedTopics" in ktStateOrProfile;
    if (isProfile && !ktStateOrProfile.matched)
        return neutral;
    const candidateTopics = isProfile
        ? ktStateOrProfile.matchedTopics.map(t => ({
            topicKey: t.topicKey,
            topic: t.topic,
            aliases: [normText(t.topic).replace(/[-/]+/g, " ").trim(), ...tokenizeSignificant(t.topic)],
            confusablePair: t.confusablePair,
            effectiveUrgency: t.effectiveUrgency,
            highConfCount: t.highConfCount,
            prerequisitePenalty: t.prerequisitePenalty,
        }))
        : ktStateOrProfile.topics.map(t => ({
            topicKey: t.topicKey,
            topic: t.topic,
            aliases: t.aliases,
            confusablePair: t.confusablePair,
            effectiveUrgency: t.effectiveUrgency,
            highConfCount: t.highConfCount,
            prerequisitePenalty: t.prerequisitePenalty,
        }));
    let bestBoost = 1.0;
    let bestTopicKey = "";
    let bestTopic = "";
    let bestHighConf = false;
    let bestPrereq = false;
    let bestDrill = false;
    let bestReasons: string[] = [];
    const hasDrillCue = DRILL_CONTENT_HINT_RE.test(hayRaw);
    for (const t of candidateTopics) {
        const topicMatched = hasPhrase(hayNorm, t.topic) ||
            t.aliases.some(a => a.length >= 2 && hasPhrase(hayNorm, a));
        const pairHit = t.confusablePair
            ? t.confusablePair
                .split(CONFUSABLE_SPLIT_RE)
                .some(part => {
                const p = normalizePhrase(part.replace(PAREN_GROUP_RE, ""));
                return p.length >= 2 && hasNormalizedPhrase(hayNorm, p);
            })
            : false;
        if (!topicMatched && !pairHit)
            continue;
        let factor = 1.0 + t.effectiveUrgency * 0.22;
        const reasons = ["kt_weak_topic"];
        const hc = t.highConfCount > 0;
        const prereq = t.prerequisitePenalty >= 0.16;
        if (hc) {
            factor += 0.11;
            reasons.push("high_conf_hypercorrection");
        }
        if (prereq) {
            factor += 0.08;
            reasons.push("prerequisite_reinforcement");
        }
        if (pairHit) {
            factor += 0.07;
            reasons.push("confusable_pair_contrast");
        }
        if (hasDrillCue) {
            factor += 0.06;
            reasons.push("drill_or_worked_example");
        }
        factor = clampNum(factor, 1.0, 1.45);
        if (factor > bestBoost) {
            bestBoost = factor;
            bestTopicKey = t.topicKey;
            bestTopic = t.topic;
            bestHighConf = hc;
            bestPrereq = prereq;
            bestDrill = Boolean(hasDrillCue || pairHit);
            bestReasons = reasons;
        }
    }
    return {
        factor: Number(bestBoost.toFixed(4)),
        matchedTopicKey: bestTopicKey,
        matchedTopic: bestTopic,
        highConfBoost: bestHighConf,
        prereqTriggered: bestPrereq,
        drillMatch: bestDrill,
        reasons: bestReasons,
    };
}
/**
 * Rank topics for proactive `web_watch_delta` refreshes using KARL retention decay,
 * `Conf: High` hypercorrection urgency, and CPF downstream prerequisite blast radius.
 */
export function rankProactiveWatchDeltaQueue(
    ktState: KnowledgeTracingState | null | undefined,
    options: { maxItems?: number; volatileOnly?: boolean } = {}
): KtRefreshQueueItem[] {
    if (!ktState || !ktState.topics.length)
        return [];
    const maxItems = Math.max(1, Math.min(20, Number(options.maxItems) || 6));
    const candidates = options.volatileOnly
        ? ktState.topics.filter(t => t.volatility === "volatile")
        : ktState.topics;
    const items: KtRefreshQueueItem[] = candidates.map(t => {
        const reasons: string[] = [];
        if (t.highConfCount > 0)
            reasons.push(`high_conf_error(${t.highConfCount})`);
        if (t.dueForRevision)
            reasons.push("due_for_revision");
        if (t.retention < 0.55)
            reasons.push(`decaying_retention(${Math.round(t.retention * 100)}%)`);
        if (t.dependentTopicsAffected.length > 0) {
            reasons.push(`prerequisite_for(${t.dependentTopicsAffected.length})`);
        }
        if (t.prerequisitePenalty >= 0.16)
            reasons.push("penalized_by_weak_prerequisite");
        if (t.volatility === "volatile")
            reasons.push("volatile_policy_fact");
        const recencyDays = t.volatility === "volatile"
            ? (t.highConfCount > 0 || t.effectiveUrgency >= 0.65 ? 7 : 14)
            : 30;
        const focusSuffix = t.volatility === "volatile"
            ? "latest RBI official update circular"
            : t.confusablePair
                ? `vs ${t.confusablePair} trap examples`
                : "SBI PO Mains practice rules traps";
        const recommendedQuery = `SBI PO ${t.topic} ${focusSuffix}`.replace(/\s+/g, " ").trim();
        return {
            topicKey: t.topicKey,
            subject: t.subject,
            topic: t.topic,
            refreshPriority: t.refreshPriority,
            recommendedQuery,
            recommendedMode: t.recommendedMode,
            recencyDays,
            nextReviewDays: t.nextReviewDays,
            retention: t.retention,
            effectiveMastery: t.effectiveMastery,
            effectiveUrgency: t.effectiveUrgency,
            hasHighConfMistake: t.highConfCount > 0,
            isPrerequisite: t.dependentTopicsAffected.length > 0,
            dependentTopicsAffected: [...t.dependentTopicsAffected],
            triggeredByPrereqs: [...t.triggeredByPrereqs],
            confusablePair: t.confusablePair,
            actionDrill: t.actionDrill,
            volatility: t.volatility,
            reasons,
        };
    });
    items.sort((a, b) => b.refreshPriority - a.refreshPriority ||
        Number(b.hasHighConfMistake) - Number(a.hasHighConfMistake) ||
        b.dependentTopicsAffected.length - a.dependentTopicsAffected.length);
    return items.slice(0, maxItems);
}
