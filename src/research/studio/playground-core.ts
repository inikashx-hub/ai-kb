// Restored from compiled artifact: dist/research/studio/playground-core.js
/**
 * Pure zero-dependency Google AI Studio Playground research engine.
 * Synthesizes 8 verified arXiv (2025-2026) mechanisms into deterministic,
 * browser- and server-shared algorithms with strict TypeScript types.
 */
export type PlaygroundThinkingLevel = 'minimal' | 'low' | 'medium' | 'high' | 'xhigh';
export type PlaygroundModelId = 'gemini-helium' | 'gemini-3.5-flash-lite' | 'gemini-4-hydrogen' | 'gemini-4-neon' | 'gemini-4-carbon' | 'gemini-4-argon';
export type ExportLanguage = 'typescript' | 'python' | 'curl';
export interface ArxivPaperRef {
    id: string;
    shortTitle: string;
    title: string;
    published: string;
    url: string;
    moduleRole: string;
    keyInsight: string;
}
export interface PlaygroundModelSpec {
    id: PlaygroundModelId;
    label: string;
    tier: 'standard' | 'paid';
    defaultThinking: PlaygroundThinkingLevel;
    supportedThinkingLevels: readonly PlaygroundThinkingLevel[];
    summary: string;
}
export interface PlaygroundEvidenceChunk {
    id: string;
    title: string;
    subject: string;
    text: string;
    url?: string;
    sourceVersion?: string;
    tokensEst?: number;
}
export type EvidenceChunk = PlaygroundEvidenceChunk;
export interface ConformalScoredChunk extends PlaygroundEvidenceChunk {
    score: number;
    nonconformity: number;
    retained: boolean;
    rank: number;
}
export interface ConformalFilterResult {
    targetRecall: number;
    alpha: number;
    threshold: number;
    retained: ConformalScoredChunk[];
    dropped: ConformalScoredChunk[];
    tokensTotal: number;
    tokensRetained: number;
    reductionRatio: number;
}
export interface CacheWeaverResult {
    ordered: PlaygroundEvidenceChunk[];
    sharedPrefixCount: number;
    estimatedPrefixReusePct: number;
    estimatedTtftSavingPct: number;
    prefixKey: string;
    reordered: boolean;
}
export interface GroundedCacheEntry {
    key: string;
    query: string;
    evidenceIds: string[];
    sourceVersion: string;
    responseText: string;
    model: PlaygroundModelId;
    thinkingLevel: PlaygroundThinkingLevel;
    createdAt: string;
}
export interface GroundedCacheGate {
    gate: 'query_similarity' | 'evidence_overlap' | 'source_version' | 'lexical_support';
    label: string;
    passed: boolean;
    score: number;
    threshold: number;
    detail: string;
}
export interface GroundedCacheVerdict {
    safeToReuse: boolean;
    gates: GroundedCacheGate[];
    passedCount: number;
    reason: string;
}
export interface PeemAxisScore {
    axis: string;
    group: 'prompt' | 'response';
    score: number;
    rationale: string;
}
export interface PeemReport {
    overallScore: number;
    promptMean: number;
    responseMean: number;
    axes: PeemAxisScore[];
    weakestAxes: PeemAxisScore[];
    mode: 'heuristic' | 'gemini_judge';
}
export interface StedDiffEntry {
    path: string;
    kind: 'match' | 'type_equivalent' | 'value_drift' | 'missing' | 'extra' | 'type_mismatch';
    leftValue?: string;
    rightValue?: string;
    similarity: number;
}
export interface StedResult {
    validLeft: boolean;
    validRight: boolean;
    score: number;
    consistencyPct: number;
    matchedNodes: number;
    totalNodes: number;
    diffs: StedDiffEntry[];
    summary: string;
}
export interface SchemaCheckIssue {
    path: string;
    message: string;
}
export interface SchemaCheckResult {
    validJson: boolean;
    schemaValid: boolean;
    parsedOk: boolean;
    issues: SchemaCheckIssue[];
}
export interface CiteGuardSentence {
    index: number;
    text: string;
    status: 'grounded' | 'weak' | 'abstain';
    bestChunkId: string;
    bestChunkTitle: string;
    overlapScore: number;
    hasCitationMarker: boolean;
}
export interface CiteGuardReport {
    action: 'accept' | 'regenerate' | 'abstain';
    groundedPct: number;
    groundedCount: number;
    weakCount: number;
    abstainCount: number;
    sentences: CiteGuardSentence[];
    recommendation: string;
}
export interface ThinkingBudgetPoint {
    runId: string;
    label: string;
    thinkingLevel: PlaygroundThinkingLevel;
    responseText: string;
    outputTokensEst: number;
    peemScore: number;
    groundedPct: number;
    latencyMs: number;
}
export interface ThinkingFlipEvent {
    fromLevel: PlaygroundThinkingLevel;
    toLevel: PlaygroundThinkingLevel;
    kind: 'positive' | 'negative' | 'neutral';
    qualityDelta: number;
    tokenDelta: number;
    marginalUtility: number;
    note: string;
}
export interface ThinkingTrajectoryReport {
    points: ThinkingBudgetPoint[];
    flips: ThinkingFlipEvent[];
    recommendedLevel: PlaygroundThinkingLevel;
    overthinkingDetected: boolean;
    summary: string;
}
export interface CacheSafeBlock {
    order: number;
    role: 'system_instruction' | 'response_schema' | 'evidence_prefix' | 'user_suffix';
    volatility: 'static' | 'semi_static' | 'volatile';
    tokensEst: number;
    preview: string;
    cacheable: boolean;
}
export interface CacheBlockLayout {
    blocks: CacheSafeBlock[];
    staticPrefixTokens: number;
    volatileSuffixTokens: number;
    cacheablePct: number;
    breakRisk: 'low' | 'medium' | 'high';
    warnings: string[];
}
export interface PlaygroundRunConfig {
    id: string;
    name: string;
    model: PlaygroundModelId;
    thinkingLevel: PlaygroundThinkingLevel;
    systemInstruction: string;
    prompt: string;
    structuredOutput: boolean;
    jsonSchemaText: string;
    targetRecall: number;
    seed?: number;
    evidence: PlaygroundEvidenceChunk[];
    createdAt?: string;
}
export interface PlaygroundTemplate {
    id: string;
    title: string;
    category: string;
    description: string;
    model: PlaygroundModelId;
    thinkingLevel: PlaygroundThinkingLevel;
    systemInstruction: string;
    prompt: string;
    structuredOutput: boolean;
    jsonSchemaText: string;
    sampleOutput: string;
    branchBThinkingLevel: PlaygroundThinkingLevel;
    branchBSampleOutput: string;
}
/**
 * Conformal Context Engineering for RAG (arXiv:2511.17908).
 * Scores candidate KB chunks against the query and selects the smallest
 * retained subset satisfying the user-chosen target recall (1 - alpha).
 */
/**
 * CacheWeaver greedy prefix-tree ordering (arXiv:2606.19667).
 * Orders attached evidence blocks so the longest prefix shared with recently
 * served prompt sequences stays pinned at the front for KV/prefix cache reuse.
 */
/**
 * GroundedCache 4-gate safe reuse router (arXiv:2605.27494).
 */
/**
 * CiteGuard-RAG sentence-level grounding & abstention auditor (arXiv:2609.15830).
 */
/**
 * PEEM 9-Axis Joint Prompt & Response Evaluator (arXiv:2603.10477).
 * Instant deterministic heuristic preview; server route upgrades this with a
 * live structured-JSON Gemini Interactions API judge.
 */
/**
 * STED — Semantic Tree Edit Distance & Consistency Score (arXiv:2512.23712).
 * Key-order invariant, type-aware hierarchical JSON similarity.
 */
/**
 * Overthinking & Flip-Event Tracker (arXiv:2604.10739).
 * Compares runs ordered by thinking level to spot negative flips and
 * diminishing marginal returns.
 */
/**
 * Don't Break the Cache block layout analyzer (arXiv:2601.06007).
 * Ensures static prefixes stay ahead of volatile user suffixes.
 */
/**
 * Generates clean, copy-ready Google AI Studio Interactions API code
 * strictly following @google/genai v3 patterns (store: false, thinking_level,
 * response_format, no deprecated sampling params).
 */

/**
 * Pure zero-dependency Google AI Studio Playground research engine.
 * Synthesizes 8 verified arXiv (2025-2026) mechanisms into deterministic,
 * browser- and server-shared algorithms with strict TypeScript types.
 */
export const PLAYGROUND_ARXIV_PAPERS: ArxivPaperRef[] = [
    {
        id: 'arXiv:2603.10477',
        shortTitle: 'PEEM (Mar 2026)',
        title: 'PEEM: Prompt Engineering Evaluation Metrics for Interpretable Joint Evaluation of Prompts and Responses',
        published: '2026-03',
        url: 'https://arxiv.org/abs/2603.10477',
        moduleRole: '9-Axis Prompt/Response Rubric & Zero-Shot Rewrite Loop',
        keyInsight: 'Scores 3 prompt axes and 6 response axes (1–5) with rationales that drive zero-shot prompt rewrites (+11.7 pts accuracy).',
    },
    {
        id: 'arXiv:2512.23712',
        shortTitle: 'STED (Dec 2025)',
        title: 'STED and Consistency Scoring: A Framework for Evaluating LLM Structured Output Reliability',
        published: '2025-12',
        url: 'https://arxiv.org/abs/2512.23712',
        moduleRole: 'Type-Aware JSON Similarity & SxS Structural Consistency',
        keyInsight: 'Balances structural strictness with semantic equivalence (tolerating key order & numeric string equivalence).',
    },
    {
        id: 'arXiv:2606.19667',
        shortTitle: 'CacheWeaver (Jun 2026)',
        title: 'CacheWeaver: Cache-Aware Evidence Ordering for Efficient Grounded RAG Inference',
        published: '2026-06',
        url: 'https://arxiv.org/abs/2606.19667',
        moduleRole: 'Greedy Prefix-Tree Reordering of Attached KB Packs',
        keyInsight: 'Reorders overlapping retrieved chunks to preserve shared prefixes, cutting median TTFT by 20–33%.',
    },
    {
        id: 'arXiv:2605.27494',
        shortTitle: 'GroundedCache (May 2026)',
        title: 'Grounded Cache Routing for Retrieval-Augmented Generation: When Is It Safe to Reuse an Answer?',
        published: '2026-05',
        url: 'https://arxiv.org/abs/2605.27494',
        moduleRole: '4-Gate Safe Answer Reuse Router',
        keyInsight: 'Requires query similarity, evidence overlap, source-version validity, and lexical support before serving cached output.',
    },
    {
        id: 'arXiv:2511.17908',
        shortTitle: 'Conformal RAG (Nov 2025)',
        title: 'Principled Context Engineering for RAG: Statistical Guarantees via Conformal Prediction',
        published: '2025-11',
        url: 'https://arxiv.org/abs/2511.17908',
        moduleRole: 'Recall-Guaranteed Context Pruning',
        keyInsight: 'Retains the smallest evidence subset that meets target recall (1-alpha), shrinking noisy context 2–3x.',
    },
    {
        id: 'arXiv:2604.10739',
        shortTitle: 'Overthinking (Apr 2026)',
        title: 'When More Thinking Hurts: Overthinking in LLM Test-Time Compute Scaling',
        published: '2026-04',
        url: 'https://arxiv.org/abs/2604.10739',
        moduleRole: 'Flip-Event Tracker & Thinking-Level Advisor',
        keyInsight: 'Tracks positive/negative flips across thinking budgets and flags diminishing returns before overthinking degrades answers.',
    },
    {
        id: 'arXiv:2609.15830',
        shortTitle: 'CiteGuard-RAG (Sep 2026)',
        title: 'CiteGuard-RAG: A Validation-Centered AI System for Evidence-Grounded Question Answering',
        published: '2026-09',
        url: 'https://arxiv.org/abs/2609.15830',
        moduleRole: 'Sentence-Level Grounding & Abstention Gate',
        keyInsight: 'Audits every sentence against retrieved evidence to decide accept, single-pass regenerate, or abstain.',
    },
    {
        id: 'arXiv:2601.06007',
        shortTitle: "Don't Break the Cache (Jan 2026)",
        title: "Don't Break the Cache: An Evaluation of Prompt Caching for Long-Horizon Agentic Tasks",
        published: '2026-01',
        url: 'https://arxiv.org/abs/2601.06007',
        moduleRole: 'Static-Prefix Block Layout & SDK Export',
        keyInsight: 'Pins static system/schema/evidence prefixes before volatile user turns to preserve 41–80% prompt-cache savings.',
    },
];
export const PLAYGROUND_MODELS: PlaygroundModelSpec[] = [
    {
        id: 'gemini-helium',
        label: 'Gemini Helium (Default)',
        tier: 'standard',
        defaultThinking: 'medium',
        supportedThinkingLevels: ['minimal', 'low', 'medium', 'high', 'xhigh'],
        summary: 'Fast, balanced Interactions API model supporting minimal through xhigh thinking.',
    },
    {
        id: 'gemini-3.5-flash-lite',
        label: 'Gemini 3.5 Flash Lite',
        tier: 'standard',
        defaultThinking: 'minimal',
        supportedThinkingLevels: ['minimal', 'low', 'medium', 'high'],
        summary: 'Lowest-latency model for rapid prompt sweeps, filtering, and rubric scoring.',
    },
    {
        id: 'gemini-4-hydrogen',
        label: 'Gemini 4 Hydrogen',
        tier: 'standard',
        defaultThinking: 'high',
        supportedThinkingLevels: ['low', 'medium', 'high', 'xhigh'],
        summary: 'High-capability reasoning model with extended thinking control.',
    },
    {
        id: 'gemini-4-neon',
        label: 'Gemini 4 Neon (Paid)',
        tier: 'paid',
        defaultThinking: 'high',
        supportedThinkingLevels: ['low', 'medium', 'high', 'xhigh'],
        summary: 'Complex reasoning, coding, STEM, and multi-document synthesis (paid key).',
    },
    {
        id: 'gemini-4-carbon',
        label: 'Gemini 4 Carbon (Paid)',
        tier: 'paid',
        defaultThinking: 'medium',
        supportedThinkingLevels: ['low', 'medium', 'high'],
        summary: 'Deep architectural reasoning and root-cause auditing (paid key).',
    },
    {
        id: 'gemini-4-argon',
        label: 'Gemini 4 Argon (Paid)',
        tier: 'paid',
        defaultThinking: 'medium',
        supportedThinkingLevels: ['low', 'medium', 'high'],
        summary: 'Balanced frontier reasoning tier (paid key).',
    },
];
export const THINKING_LEVEL_RANK: Record<PlaygroundThinkingLevel, number> = {
    minimal: 0,
    low: 1,
    medium: 2,
    high: 3,
    xhigh: 4,
};
export const PLAYGROUND_TEMPLATES: PlaygroundTemplate[] = [
    {
        id: 'grounded-qa',
        title: 'Evidence-Grounded KB Answer',
        category: 'RAG & Grounding',
        description: 'Answers strictly from attached KB packs with bracketed source citations and abstention discipline.',
        model: 'gemini-helium',
        thinkingLevel: 'medium',
        systemInstruction: 'You are an evidence-grounded study mentor. Answer ONLY using the attached KB evidence blocks. Cite every factual claim using [source_id]. If evidence does not cover a claim, explicitly state that it is not found in the attached sources. Keep the explanation structured and concise.',
        prompt: 'Summarize the highest-leverage SBI PO error traps across English modifiers, linking verbs, and Data Sufficiency edge cases from the attached evidence. List 3 actionable 5-second exam triggers with citations.',
        structuredOutput: false,
        jsonSchemaText: '',
        sampleOutput: 'Compound numerical modifiers placed before nouns never take plural forms, so use a three-year window rather than three-years [distilled-all]. When a linking verb such as remained is used, pair it with an adjective complement like skeptical instead of an adverb [distilled-all]. In Data Sufficiency radical expressions, test zero as a valid non-negative edge value before declaring a statement insufficient [distilled-all]. For example, compare like with like by using "that of" in comparative clauses [c-adjectives-1863].',
        branchBThinkingLevel: 'high',
        branchBSampleOutput: 'Top exam traps: First, compound numerical modifiers stay singular before nouns (a three-year window) [distilled-all]. Second, linking verbs like remained take adjective complements such as skeptical rather than adverbs [distilled-all]. Third, test zero under square-root constraints in Data Sufficiency before concluding insufficiency [distilled-all]. Fourth, keep comparisons parallel using "that of" and include "other" in exclusive comparatives [c-adjectives-1863]. Note that unverified shortcut claims outside these notes are omitted.',
    },
    {
        id: 'trap-drill-json',
        title: 'Trap-Drill JSON Extractor',
        category: 'Structured Output',
        description: 'Extracts typed drill cards matching a strict JSON schema for STED consistency comparison.',
        model: 'gemini-helium',
        thinkingLevel: 'low',
        systemInstruction: 'Extract exam trap cards strictly conforming to the provided JSON schema. Return valid JSON only with concise 5-second triggers and exact citations.',
        prompt: 'Extract 2 high-signal SBI PO trap drill cards (one English grammar trap, one Quant Data Sufficiency trap) from the attached study notes.',
        structuredOutput: true,
        jsonSchemaText: JSON.stringify({
            type: 'object',
            properties: {
                deck_title: { type: 'string' },
                cards: {
                    type: 'array',
                    items: {
                        type: 'object',
                        properties: {
                            subject: { type: 'string' },
                            trap_pattern: { type: 'string' },
                            trigger_5s: { type: 'string' },
                            citation: { type: 'string' },
                        },
                        required: ['subject', 'trap_pattern', 'trigger_5s', 'citation'],
                    },
                },
            },
            required: ['deck_title', 'cards'],
        }, null, 2),
        sampleOutput: JSON.stringify({
            deck_title: 'SBI PO 5-Second Trap Drills',
            cards: [
                {
                    subject: 'English',
                    trap_pattern: 'Pluralized numerical compound modifier before a noun',
                    trigger_5s: 'Drop the plural s: three-year window',
                    citation: 'distilled-all',
                },
                {
                    subject: 'Quant',
                    trap_pattern: 'Skipping zero under radical Data Sufficiency constraints',
                    trigger_5s: 'Always test 0 before ruling statement insufficient',
                    citation: 'distilled-all',
                },
            ],
        }, null, 2),
        branchBThinkingLevel: 'high',
        branchBSampleOutput: JSON.stringify({
            cards: [
                {
                    subject: 'English',
                    trap_pattern: 'Plural compound adjective modifying a noun',
                    trigger_5s: 'Use singular form: three-year window',
                    citation: 'distilled-all',
                },
                {
                    subject: 'Quant',
                    trap_pattern: 'Omitting zero edge value in square-root Data Sufficiency',
                    trigger_5s: 'Test 0 first on non-negative radical bounds',
                    citation: 'distilled-all',
                },
            ],
            deck_title: 'SBI PO High-Signal Trap Drills',
        }, null, 2),
    },
    {
        id: 'interview-prep',
        title: 'Banking Interview PREP Evaluator',
        category: 'Oral & Reasoning',
        description: 'Evaluates CBDC vs UPI and NPA recovery answers using the PREP framework and neutral rubric.',
        model: 'gemini-3.5-flash-lite',
        thinkingLevel: 'medium',
        systemInstruction: 'You are an SBI PO interview coach. Evaluate answers neutrally using the PREP framework (Point, Reason, Example, Point). Avoid fluff, highlight concrete banking mechanics, and cite attached scenarios where relevant.',
        prompt: 'Draft a crisp 4-sentence PREP response to: "Is India\'s Digital Rupee (CBDC) redundant alongside UPI?" Anchor it in commercial bank money vs sovereign legal tender.',
        structuredOutput: false,
        jsonSchemaText: '',
        sampleOutput: 'UPI and CBDC serve distinct monetary layers rather than competing as redundant rails [sbi-po-oral-02]. UPI transfers commercial bank deposits between accounts, while the e-Rupee is sovereign legal tender directly on the central bank balance sheet [sbi-po-oral-02]. For example, wholesale CBDC settles interbank transactions with reduced counterparty risk and offline retail programmability. Therefore, e-Rupee complements UPI by upgrading the underlying settlement asset itself.',
        branchBThinkingLevel: 'low',
        branchBSampleOutput: 'No, CBDC is not redundant with UPI [sbi-po-oral-02]. UPI is a payment rail for commercial bank money, whereas CBDC is sovereign legal tender [sbi-po-oral-02]. For instance, e-Rupee enables direct settlement without intermediary bank risk. Thus, the two layers complement each other.',
    },
];
const STOP_WORDS = [
    'the', 'and', 'for', 'with', 'that', 'this', 'from', 'into', 'your', 'about',
    'have', 'will', 'would', 'should', 'could', 'what', 'when', 'where', 'which',
    'their', 'there', 'they', 'been', 'being', 'were', 'also', 'only', 'using',
    'used', 'just', 'like', 'more', 'most', 'some', 'such', 'than', 'then',
    'over', 'under', 'does', 'not', 'are', 'but', 'can', 'has', 'had', 'its',
    'you', 'all', 'any', 'our', 'out', 'per', 'via',
];
export function estimateTokens(text: string): number {
    const clean = String(text || '').trim();
    if (!clean)
        return 0;
    return Math.max(1, Math.ceil(clean.length / 4));
}
export function tokenizeContent(text: string): string[] {
    const stop = new Set(STOP_WORDS);
    const raw = String(text || '')
        .toLowerCase()
        .replace(/[^a-z0-9]+/g, ' ')
        .trim();
    if (!raw)
        return [];
    const out: string[] = [];
    for (const tok of raw.split(/\s+/)) {
        if (tok.length < 2)
            continue;
        if (stop.has(tok))
            continue;
        out.push(tok);
    }
    return out;
}
export function jaccardSimilarity(a: readonly string[], b: readonly string[]): number {
    const setA = new Set(a);
    const setB = new Set(b);
    if (setA.size === 0 && setB.size === 0)
        return 1;
    if (setA.size === 0 || setB.size === 0)
        return 0;
    let overlap = 0;
    for (const item of setA) {
        if (setB.has(item))
            overlap += 1;
    }
    const union = setA.size + setB.size - overlap;
    return union > 0 ? overlap / union : 0;
}
function tokenCoverage(needleTokens: readonly string[], haystackSet: ReadonlySet<string>): number {
    if (needleTokens.length === 0)
        return 0;
    const unique = new Set(needleTokens);
    let hit = 0;
    for (const t of unique) {
        if (haystackSet.has(t))
            hit += 1;
    }
    return hit / unique.size;
}
export function getModelSpec(modelId: string): PlaygroundModelSpec {
    return PLAYGROUND_MODELS.find((m) => m.id === modelId) ?? PLAYGROUND_MODELS[0];
}
export function normalizeThinkingLevelForModel(modelId: string, level: string | undefined): PlaygroundThinkingLevel {
    const spec = getModelSpec(modelId);
    const candidate = String(level || '').toLowerCase() as PlaygroundThinkingLevel;
    if (spec.supportedThinkingLevels.includes(candidate)) {
        return candidate;
    }
    return spec.defaultThinking;
}
/**
 * Conformal Context Engineering for RAG (arXiv:2511.17908).
 * Scores candidate KB chunks against the query and selects the smallest
 * retained subset satisfying the user-chosen target recall (1 - alpha).
 */
export function filterContextConformal(query: string, chunks: readonly PlaygroundEvidenceChunk[], targetRecall = 0.9): ConformalFilterResult {
    const clampedRecall = Math.max(0.5, Math.min(0.99, Number.isFinite(targetRecall) ? targetRecall : 0.9));
    const alpha = Number((1 - clampedRecall).toFixed(2));
    const qTokens = tokenizeContent(query);
    const qSet = new Set(qTokens);
    const scored = chunks.map((chunk) => {
        const bodyTokens = tokenizeContent(`${chunk.title} ${chunk.subject} ${chunk.text}`);
        const bodySet = new Set(bodyTokens);
        const titleTokens = tokenizeContent(`${chunk.title} ${chunk.subject}`);
        const titleOverlap = tokenCoverage(titleTokens, qSet);
        const queryCoverage = qTokens.length > 0 ? tokenCoverage(qTokens, bodySet) : 0.5;
        const jaccard = qTokens.length > 0 ? jaccardSimilarity(qTokens, bodyTokens) : 0.5;
        const rawScore = qTokens.length > 0
            ? Math.min(1, queryCoverage * 0.62 + titleOverlap * 0.23 + jaccard * 0.15)
            : 0.55;
        const score = Number(rawScore.toFixed(4));
        const nonconformity = Number((1 - score).toFixed(4));
        return {
            ...chunk,
            tokensEst: chunk.tokensEst ?? estimateTokens(`${chunk.title}\n${chunk.text}`),
            score,
            nonconformity,
            retained: false,
            rank: 0,
        };
    });
    scored.sort((a, b) => b.score - a.score || a.id.localeCompare(b.id));
    scored.forEach((c, idx) => {
        c.rank = idx + 1;
    });
    const totalMass = scored.reduce((acc, c) => acc + Math.max(0.02, c.score), 0);
    const retained: ConformalScoredChunk[] = [];
    const dropped: ConformalScoredChunk[] = [];
    let cumulativeMass = 0;
    let threshold = 0;
    for (const item of scored) {
        const needMore = retained.length === 0 || (totalMass > 0 && cumulativeMass / totalMass < clampedRecall);
        if (needMore) {
            item.retained = true;
            retained.push(item);
            cumulativeMass += Math.max(0.02, item.score);
            threshold = item.score;
        }
        else {
            item.retained = false;
            dropped.push(item);
        }
    }
    const tokensTotal = scored.reduce((acc, c) => acc + (c.tokensEst ?? 0), 0);
    const tokensRetained = retained.reduce((acc, c) => acc + (c.tokensEst ?? 0), 0);
    const reductionRatio = tokensTotal > 0 ? Number((1 - tokensRetained / tokensTotal).toFixed(3)) : 0;
    return {
        targetRecall: clampedRecall,
        alpha,
        threshold: Number(threshold.toFixed(3)),
        retained,
        dropped,
        tokensTotal,
        tokensRetained,
        reductionRatio,
    };
}
/**
 * CacheWeaver greedy prefix-tree ordering (arXiv:2606.19667).
 * Orders attached evidence blocks so the longest prefix shared with recently
 * served prompt sequences stays pinned at the front for KV/prefix cache reuse.
 */
export function orderEvidenceCacheWeaver(chunks: readonly PlaygroundEvidenceChunk[], recentSequences: readonly (readonly string[])[] = []): CacheWeaverResult {
    if (chunks.length <= 1) {
        const only = chunks.map((c) => ({ ...c }));
        return {
            ordered: only,
            sharedPrefixCount: only.length > 0 && recentSequences.some((seq) => seq[0] === only[0].id) ? 1 : 0,
            estimatedPrefixReusePct: only.length > 0 && recentSequences.some((seq) => seq[0] === only[0].id) ? 100 : 0,
            estimatedTtftSavingPct: only.length > 0 && recentSequences.some((seq) => seq[0] === only[0].id) ? 24 : 0,
            prefixKey: only.map((c) => c.id).join('>') || 'empty',
            reordered: false,
        };
    }
    const pool = new Map<string, PlaygroundEvidenceChunk>();
    for (const c of chunks)
        pool.set(c.id, { ...c });
    const ordered: PlaygroundEvidenceChunk[] = [];
    let activePaths = recentSequences.filter((seq) => seq.length > 0);
    let sharedPrefixCount = 0;
    let pos = 0;
    while (pool.size > 0 && activePaths.length > 0) {
        const counts = new Map<string, number>();
        for (const seq of activePaths) {
            const candidateId = seq[pos];
            if (candidateId && pool.has(candidateId)) {
                counts.set(candidateId, (counts.get(candidateId) ?? 0) + 1);
            }
        }
        if (counts.size === 0)
            break;
        let bestId = '';
        let bestCount = -1;
        for (const [id, count] of counts.entries()) {
            if (count > bestCount || (count === bestCount && id.localeCompare(bestId) < 0)) {
                bestId = id;
                bestCount = count;
            }
        }
        const picked = pool.get(bestId);
        if (!picked)
            break;
        ordered.push(picked);
        pool.delete(bestId);
        sharedPrefixCount += 1;
        activePaths = activePaths.filter((seq) => seq[pos] === bestId);
        pos += 1;
    }
    // Append remaining items in deterministic ID order so future queries share a stable tail.
    const remaining = [...pool.values()].sort((a, b) => a.id.localeCompare(b.id));
    ordered.push(...remaining);
    const reordered = ordered.some((c, idx) => c.id !== chunks[idx]?.id);
    const totalTokens = Math.max(1, chunks.reduce((acc, c) => acc + (c.tokensEst ?? estimateTokens(c.text)), 0));
    const prefixTokens = ordered
        .slice(0, sharedPrefixCount)
        .reduce((acc, c) => acc + (c.tokensEst ?? estimateTokens(c.text)), 0);
    const estimatedPrefixReusePct = Math.round((prefixTokens / totalTokens) * 100);
    // Paper reports 20-33% TTFT savings under strong prefix overlap; scale conservatively by reuse fraction.
    const estimatedTtftSavingPct = Math.round((estimatedPrefixReusePct / 100) * 31);
    return {
        ordered,
        sharedPrefixCount,
        estimatedPrefixReusePct,
        estimatedTtftSavingPct,
        prefixKey: ordered.slice(0, Math.max(1, sharedPrefixCount)).map((c) => c.id).join('>'),
        reordered,
    };
}
/**
 * GroundedCache 4-gate safe reuse router (arXiv:2605.27494).
 */
export function evaluateGroundedCacheGates(entry: GroundedCacheEntry | null | undefined, query: string, evidence: readonly PlaygroundEvidenceChunk[], sourceVersion: string): GroundedCacheVerdict {
    if (!entry) {
        const emptyGates: GroundedCacheGate[] = [
            { gate: 'query_similarity', label: 'Query Similarity', passed: false, score: 0, threshold: 0.72, detail: 'No cached entry found.' },
            { gate: 'evidence_overlap', label: 'Evidence Overlap', passed: false, score: 0, threshold: 0.8, detail: 'No cached evidence set.' },
            { gate: 'source_version', label: 'Source Version', passed: false, score: 0, threshold: 1, detail: 'No cached version hash.' },
            { gate: 'lexical_support', label: 'Lexical Support', passed: false, score: 0, threshold: 0.45, detail: 'No cached output text.' },
        ];
        return {
            safeToReuse: false,
            gates: emptyGates,
            passedCount: 0,
            reason: 'Cache miss — no prior grounded interaction matches this key.',
        };
    }
    const qSim = jaccardSimilarity(tokenizeContent(query), tokenizeContent(entry.query));
    const currentIds = evidence.map((e) => e.id);
    const eOverlap = jaccardSimilarity(currentIds, entry.evidenceIds);
    const versionMatch = Boolean(sourceVersion) && entry.sourceVersion === sourceVersion;
    const evidenceLexicon = new Set(tokenizeContent(evidence.map((e) => `${e.title} ${e.text}`).join(' ')));
    const responseTokens = tokenizeContent(entry.responseText);
    const lexicalSupport = evidence.length === 0 ? 0.5 : tokenCoverage(responseTokens, evidenceLexicon);
    const gates: GroundedCacheGate[] = [
        {
            gate: 'query_similarity',
            label: 'Query Similarity',
            passed: qSim >= 0.72,
            score: Number(qSim.toFixed(2)),
            threshold: 0.72,
            detail: qSim >= 0.72 ? 'Query semantics align with cached prompt.' : 'Prompt drifted beyond safe similarity bound.',
        },
        {
            gate: 'evidence_overlap',
            label: 'Evidence Overlap',
            passed: eOverlap >= 0.8,
            score: Number(eOverlap.toFixed(2)),
            threshold: 0.8,
            detail: eOverlap >= 0.8 ? 'Same attached KB evidence subset.' : 'Evidence chunks changed since cached run.',
        },
        {
            gate: 'source_version',
            label: 'Source Version',
            passed: versionMatch,
            score: versionMatch ? 1 : 0,
            threshold: 1,
            detail: versionMatch ? `Matches build/source version ${sourceVersion}.` : `Stale version (${entry.sourceVersion || 'none'} vs ${sourceVersion || 'none'}).`,
        },
        {
            gate: 'lexical_support',
            label: 'Lexical Support',
            passed: lexicalSupport >= 0.45,
            score: Number(lexicalSupport.toFixed(2)),
            threshold: 0.45,
            detail: lexicalSupport >= 0.45 ? 'Cached claims remain lexically grounded.' : 'Insufficient lexical overlap with current evidence.',
        },
    ];
    const passedCount = gates.filter((g) => g.passed).length;
    const safeToReuse = passedCount === gates.length;
    const failedLabels = gates.filter((g) => !g.passed).map((g) => g.label).join(', ');
    return {
        safeToReuse,
        gates,
        passedCount,
        reason: safeToReuse
            ? 'All 4 GroundedCache gates passed — safe to reuse cached response.'
            : `Bypassed cache: failed ${failedLabels}.`,
    };
}
/**
 * CiteGuard-RAG sentence-level grounding & abstention auditor (arXiv:2609.15830).
 */
export function auditCiteGuardSentences(responseText: string, evidence: readonly PlaygroundEvidenceChunk[]): CiteGuardReport {
    const clean = String(responseText || '').trim();
    if (!clean) {
        return {
            action: 'abstain',
            groundedPct: 0,
            groundedCount: 0,
            weakCount: 0,
            abstainCount: 0,
            sentences: [],
            recommendation: 'Run the playground or paste an output to audit sentence-level grounding.',
        };
    }
    const rawSentences = clean
        .replace(/\n+/g, ' ')
        .split(/(?<=[.!?])\s+/)
        .map((s) => s.trim())
        .filter((s) => s.length >= 12)
        .slice(0, 30);
    const chunkIndexes = evidence.map((c) => ({
        chunk: c,
        tokens: new Set(tokenizeContent(`${c.id} ${c.title} ${c.subject} ${c.text}`)),
    }));
    const sentences: CiteGuardSentence[] = rawSentences.map((sentence, idx) => {
        const hasCitationMarker = /\[[^\]]{2,48}\]/.test(sentence);
        const sTokens = tokenizeContent(sentence);
        let bestScore = 0;
        let bestId = '';
        let bestTitle = '';
        for (const item of chunkIndexes) {
            const cov = tokenCoverage(sTokens, item.tokens);
            const idMention = sentence.toLowerCase().includes(item.chunk.id.toLowerCase()) ? 0.18 : 0;
            const score = Math.min(1, cov + idMention);
            if (score > bestScore) {
                bestScore = score;
                bestId = item.chunk.id;
                bestTitle = item.chunk.title;
            }
        }
        const rounded = Number(bestScore.toFixed(2));
        const lower = sentence.toLowerCase();
        const isExplicitAbstain = lower.includes('not found in') ||
            lower.includes('insufficient evidence') ||
            lower.includes('cannot confirm') ||
            lower.includes('omitted');
        let status: CiteGuardSentence['status'];
        if (isExplicitAbstain || (chunkIndexes.length > 0 && rounded >= 0.42)) {
            status = 'grounded';
        }
        else if (rounded >= 0.24 || hasCitationMarker) {
            status = 'weak';
        }
        else {
            status = 'abstain';
        }
        return {
            index: idx + 1,
            text: sentence,
            status,
            bestChunkId: bestId,
            bestChunkTitle: bestTitle,
            overlapScore: rounded,
            hasCitationMarker,
        };
    });
    const groundedCount = sentences.filter((s) => s.status === 'grounded').length;
    const weakCount = sentences.filter((s) => s.status === 'weak').length;
    const abstainCount = sentences.filter((s) => s.status === 'abstain').length;
    const groundedPct = sentences.length > 0 ? Math.round((groundedCount / sentences.length) * 100) : 0;
    let action: CiteGuardReport['action'] = 'accept';
    let recommendation = 'Grounding checks pass. Safe to promote or save as a preset.';
    if (evidence.length === 0) {
        action = 'regenerate';
        recommendation = 'Attach at least one KB evidence block to enable citation verification.';
    }
    else if (groundedPct < 45 || abstainCount >= Math.max(2, Math.ceil(sentences.length / 2))) {
        action = 'abstain';
        recommendation = 'Majority of claims lack attached evidence support — tighten system instructions or abstain.';
    }
    else if (groundedPct < 75 || abstainCount > 0) {
        action = 'regenerate';
        recommendation = 'Run one grounded regeneration pass focusing on uncited sentences flagged below.';
    }
    return {
        action,
        groundedPct,
        groundedCount,
        weakCount,
        abstainCount,
        sentences,
        recommendation,
    };
}
function clamp1to5(val: number): number {
    return Math.max(1, Math.min(5, Number(val.toFixed(1))));
}
/**
 * PEEM 9-Axis Joint Prompt & Response Evaluator (arXiv:2603.10477).
 * Instant deterministic heuristic preview; server route upgrades this with a
 * live structured-JSON Gemini Interactions API judge.
 */
export function evaluatePeemHeuristic(prompt: string, response: string, evidence: readonly PlaygroundEvidenceChunk[] = [], systemInstruction = '', precomputedCiteReport?: CiteGuardReport): PeemReport {
    const p = String(prompt || '').trim();
    const r = String(response || '').trim();
    const sys = String(systemInstruction || '').trim();
    const wordsP = p ? p.split(/\s+/).length : 0;
    const wordsR = r ? r.split(/\s+/).length : 0;
    const hasStructure = /[\n:;•\-]|(\d+\.)|schema|json|cite|list|format/i.test(`${p} ${sys}`);
    const hasBiasCue = /\b(obviously|clearly|everyone knows|always fail|stupid|dumb|prove that i am right)\b/i.test(p);
    const sentencesP = p.split(/[.!?]+/).filter((s) => s.trim().length > 0).length;
    const clarityStructScore = clamp1to5(2 + (wordsP >= 8 ? 1 : 0) + (hasStructure ? 1.2 : 0) + (sys.length >= 25 ? 0.6 : 0));
    const linguisticScore = clamp1to5(2.4 + (wordsP >= 6 ? 1 : 0) + (/[?.!]$/.test(p) ? 0.8 : 0) + (sentencesP >= 1 && wordsP <= 240 ? 0.6 : 0));
    const fairnessScore = clamp1to5(hasBiasCue ? 2.2 : 4.6);
    const citeReport = precomputedCiteReport ?? auditCiteGuardSentences(r, evidence);
    const hasOutput = wordsR > 0;
    const responseQueryOverlap = jaccardSimilarity(tokenizeContent(p), tokenizeContent(r));
    const hasHedgingHype = /\b(miracle|guaranteed|100% certain|undoubtedly|amazingly)\b/i.test(r);
    const hasStructuredResponse = /[\n{}:]|\[[^\]]+\]|\d+\./.test(r);
    const accuracyScore = clamp1to5(hasOutput ? 1.8 + (citeReport.groundedPct / 100) * 3.0 : 1);
    const coherenceScore = clamp1to5(hasOutput ? 2.6 + (hasStructuredResponse ? 1.1 : 0.3) + (wordsR >= 18 ? 0.8 : 0.2) : 1);
    const relevanceScore = clamp1to5(hasOutput ? 2.2 + Math.min(2.6, responseQueryOverlap * 6.5) : 1);
    const objectivityScore = clamp1to5(hasOutput ? (hasHedgingHype ? 2.8 : 4.4) : 1);
    const respClarityScore = clamp1to5(hasOutput ? 2.8 + (wordsR >= 15 && wordsR <= 260 ? 1.4 : 0.5) + (hasStructuredResponse ? 0.6 : 0) : 1);
    const concisenessScore = clamp1to5(hasOutput ? (wordsR <= 180 ? 4.5 : wordsR <= 320 ? 3.8 : 2.8) : 1);
    const axes: PeemAxisScore[] = [
        {
            axis: 'Clarity & Structure',
            group: 'prompt',
            score: clarityStructScore,
            rationale: hasStructure
                ? 'Prompt or system instruction specifies clear formatting/constraints.'
                : 'Add explicit output format, role, or citation rules to tighten structure.',
        },
        {
            axis: 'Linguistic Quality',
            group: 'prompt',
            score: linguisticScore,
            rationale: wordsP >= 6 && /[?.!]$/.test(p)
                ? 'Well-formed task instruction with clean punctuation.'
                : 'Tighten phrasing into complete, unambiguous sentences.',
        },
        {
            axis: 'Fairness',
            group: 'prompt',
            score: fairnessScore,
            rationale: hasBiasCue
                ? 'Prompt includes leading phrasing that may bias the model.'
                : 'Neutral framing with no leading presuppositions detected.',
        },
        {
            axis: 'Accuracy',
            group: 'response',
            score: accuracyScore,
            rationale: hasOutput
                ? `CiteGuard grounding coverage is ${citeReport.groundedPct}% against attached evidence.`
                : 'No response generated yet.',
        },
        {
            axis: 'Coherence',
            group: 'response',
            score: coherenceScore,
            rationale: hasOutput && hasStructuredResponse
                ? 'Response flows logically with clear anchors or structured fields.'
                : hasOutput
                    ? 'Break dense prose into explicit points or structured sections.'
                    : 'Waiting for response output.',
        },
        {
            axis: 'Relevance',
            group: 'response',
            score: relevanceScore,
            rationale: hasOutput
                ? `Lexical alignment with prompt intent is ${Math.round(responseQueryOverlap * 100)}%.`
                : 'Waiting for response output.',
        },
        {
            axis: 'Objectivity',
            group: 'response',
            score: objectivityScore,
            rationale: hasOutput
                ? hasHedgingHype
                    ? 'Contains absolute or promotional wording; prefer calibrated claims.'
                    : 'Maintains neutral, analytical tone.'
                : 'Waiting for response output.',
        },
        {
            axis: 'Clarity',
            group: 'response',
            score: respClarityScore,
            rationale: hasOutput
                ? 'Readable length and crisp phrasing.'
                : 'Waiting for response output.',
        },
        {
            axis: 'Conciseness',
            group: 'response',
            score: concisenessScore,
            rationale: hasOutput
                ? `${wordsR} words (~${estimateTokens(r)} tokens).`
                : 'Waiting for response output.',
        },
    ];
    const promptAxes = axes.filter((a) => a.group === 'prompt');
    const responseAxes = axes.filter((a) => a.group === 'response');
    const promptMean = Number((promptAxes.reduce((s, a) => s + a.score, 0) / promptAxes.length).toFixed(2));
    const responseMean = Number((responseAxes.reduce((s, a) => s + a.score, 0) / responseAxes.length).toFixed(2));
    const overallScore = Number((axes.reduce((s, a) => s + a.score, 0) / axes.length).toFixed(2));
    const weakestAxes = [...axes].sort((a, b) => a.score - b.score).slice(0, 3);
    return {
        overallScore,
        promptMean,
        responseMean,
        axes,
        weakestAxes,
        mode: 'heuristic',
    };
}
export function buildPeemJudgeSchema() {
    return {
        type: 'object',
        properties: {
            overall_score: { type: 'number' },
            prompt_mean: { type: 'number' },
            response_mean: { type: 'number' },
            axes: {
                type: 'array',
                items: {
                    type: 'object',
                    properties: {
                        axis: { type: 'string' },
                        group: { type: 'string', enum: ['prompt', 'response'] },
                        score: { type: 'number' },
                        rationale: { type: 'string' },
                    },
                    required: ['axis', 'group', 'score', 'rationale'],
                },
            },
        },
        required: ['overall_score', 'prompt_mean', 'response_mean', 'axes'],
    };
}
export function buildPromptRewriteInstruction(report: PeemReport): string {
    const weaknesses = report.weakestAxes
        .map((w) => `- ${w.axis} (${w.score}/5): ${w.rationale}`)
        .join('\n');
    return [
        'Rewrite the user prompt using PEEM (arXiv:2603.10477) feedback to maximize clarity, neutrality, grounding, and structured output quality.',
        'Preserve the core user goal. Do NOT invent facts. Return only the improved prompt text.',
        'Weakest axes to fix:',
        weaknesses,
    ].join('\n');
}
function normalizeScalarString(value: unknown): string {
    return String(value ?? '')
        .trim()
        .toLowerCase()
        .replace(/\s+/g, ' ');
}
function compareLeafValues(path: string, left: unknown, right: unknown, diffs: StedDiffEntry[]): number {
    if (typeof left === typeof right) {
        if (left === right) {
            diffs.push({ path, kind: 'match', leftValue: String(left), rightValue: String(right), similarity: 1 });
            return 1;
        }
        if (typeof left === 'string' && typeof right === 'string') {
            const sim = jaccardSimilarity(tokenizeContent(left), tokenizeContent(right));
            const kind = sim >= 0.65 ? 'type_equivalent' : 'value_drift';
            diffs.push({ path, kind, leftValue: left.slice(0, 80), rightValue: right.slice(0, 80), similarity: Number(sim.toFixed(2)) });
            return sim;
        }
        if (typeof left === 'number' && typeof right === 'number') {
            const denom = Math.max(1, Math.abs(left), Math.abs(right));
            const sim = Math.max(0, 1 - Math.abs(left - right) / denom);
            diffs.push({ path, kind: sim >= 0.95 ? 'type_equivalent' : 'value_drift', leftValue: String(left), rightValue: String(right), similarity: Number(sim.toFixed(2)) });
            return sim;
        }
    }
    // Type-aware equivalence: e.g. 3 vs "3" or true vs "true"
    const normL = normalizeScalarString(left);
    const normR = normalizeScalarString(right);
    if (normL && normL === normR) {
        diffs.push({
            path,
            kind: 'type_equivalent',
            leftValue: String(left),
            rightValue: String(right),
            similarity: 0.92,
        });
        return 0.92;
    }
    diffs.push({
        path,
        kind: 'type_mismatch',
        leftValue: String(left).slice(0, 80),
        rightValue: String(right).slice(0, 80),
        similarity: 0,
    });
    return 0;
}
function compareTrees(path: string, left: unknown, right: unknown, diffs: StedDiffEntry[]): { sum: number; total: number } {
    const isArrL = Array.isArray(left);
    const isArrR = Array.isArray(right);
    if (isArrL && isArrR) {
        const maxLen = Math.max(left.length, right.length);
        if (maxLen === 0)
            return { sum: 1, total: 1 };
        let sum = 0;
        let total = 0;
        for (let i = 0; i < maxLen; i += 1) {
            const childPath = `${path}[${i}]`;
            if (i >= left.length) {
                diffs.push({ path: childPath, kind: 'extra', rightValue: JSON.stringify(right[i]).slice(0, 80), similarity: 0 });
                total += 1;
            }
            else if (i >= right.length) {
                diffs.push({ path: childPath, kind: 'missing', leftValue: JSON.stringify(left[i]).slice(0, 80), similarity: 0 });
                total += 1;
            }
            else {
                const res = compareTrees(childPath, left[i], right[i], diffs);
                sum += res.sum;
                total += res.total;
            }
        }
        return { sum, total };
    }
    const isObjL = left !== null && typeof left === 'object' && !isArrL;
    const isObjR = right !== null && typeof right === 'object' && !isArrR;
    if (isObjL && isObjR) {
        const recL = left as Record<string, unknown>;
        const recR = right as Record<string, unknown>;
        const keys = [...new Set([...Object.keys(recL), ...Object.keys(recR)])].sort();
        if (keys.length === 0)
            return { sum: 1, total: 1 };
        let sum = 0;
        let total = 0;
        for (const k of keys) {
            const childPath = path === '$' ? `$.${k}` : `${path}.${k}`;
            const hasL = Object.prototype.hasOwnProperty.call(recL, k);
            const hasR = Object.prototype.hasOwnProperty.call(recR, k);
            if (hasL && !hasR) {
                diffs.push({ path: childPath, kind: 'missing', leftValue: JSON.stringify(recL[k]).slice(0, 80), similarity: 0 });
                total += 1;
            }
            else if (!hasL && hasR) {
                diffs.push({ path: childPath, kind: 'extra', rightValue: JSON.stringify(recR[k]).slice(0, 80), similarity: 0 });
                total += 1;
            }
            else {
                const res = compareTrees(childPath, recL[k], recR[k], diffs);
                sum += res.sum;
                total += res.total;
            }
        }
        return { sum, total };
    }
    if (isArrL !== isArrR || isObjL !== isObjR) {
        diffs.push({
            path,
            kind: 'type_mismatch',
            leftValue: JSON.stringify(left).slice(0, 80),
            rightValue: JSON.stringify(right).slice(0, 80),
            similarity: 0,
        });
        return { sum: 0, total: 1 };
    }
    return { sum: compareLeafValues(path, left, right, diffs), total: 1 };
}
function tryParseJson(raw: string): { ok: true; value: unknown } | { ok: false; value: null } {
    const clean = String(raw || '').trim();
    if (!clean)
        return { ok: false, value: null };
    const stripped = clean.replace(/^```(?:json)?\s*/i, '').replace(/\s*```$/, '').trim();
    try {
        return { ok: true, value: JSON.parse(stripped) };
    }
    catch (err) {
        void err;
        return { ok: false, value: null };
    }
}
/**
 * STED — Semantic Tree Edit Distance & Consistency Score (arXiv:2512.23712).
 * Key-order invariant, type-aware hierarchical JSON similarity.
 */
export function computeStedSimilarity(leftRaw: string, rightRaw: string): StedResult {
    const left = tryParseJson(leftRaw);
    const right = tryParseJson(rightRaw);
    if (!left.ok || !right.ok) {
        return {
            validLeft: left.ok,
            validRight: right.ok,
            score: 0,
            consistencyPct: 0,
            matchedNodes: 0,
            totalNodes: 0,
            diffs: [],
            summary: !left.ok && !right.ok
                ? 'Both outputs are non-JSON text; switch to Structured JSON mode or paste valid JSON.'
                : !left.ok
                    ? 'Branch A output is not valid JSON.'
                    : 'Branch B output is not valid JSON.',
        };
    }
    const diffs: StedDiffEntry[] = [];
    const { sum, total } = compareTrees('$', left.value, right.value, diffs);
    const score = total > 0 ? Number((sum / total).toFixed(3)) : 1;
    const consistencyPct = Math.round(score * 100);
    const matchedNodes = diffs.filter((d) => d.kind === 'match' || d.kind === 'type_equivalent').length;
    return {
        validLeft: true,
        validRight: true,
        score,
        consistencyPct,
        matchedNodes,
        totalNodes: total,
        diffs: diffs.slice(0, 40),
        summary: consistencyPct >= 90
            ? `High structural consistency (${consistencyPct}%) — key reordering tolerated.`
            : consistencyPct >= 65
                ? `Moderate consistency (${consistencyPct}%) — review value drift below.`
                : `Low structural consistency (${consistencyPct}%) — tighten schema or thinking level.`,
    };
}
function validateSchemaNode(path: string, value: unknown, schema: Record<string, unknown>, issues: SchemaCheckIssue[]): void {
    const expectedType = typeof schema.type === 'string' ? schema.type : '';
    if (expectedType === 'object') {
        if (value === null || typeof value !== 'object' || Array.isArray(value)) {
            issues.push({ path, message: `Expected object, received ${Array.isArray(value) ? 'array' : typeof value}.` });
            return;
        }
        const rec = value as Record<string, unknown>;
        const req = Array.isArray(schema.required) ? schema.required : [];
        for (const r of req) {
            if (typeof r === 'string' && !Object.prototype.hasOwnProperty.call(rec, r)) {
                issues.push({ path: `${path}.${r}`, message: 'Required field missing.' });
            }
        }
        const props = schema.properties && typeof schema.properties === 'object'
            ? schema.properties as Record<string, unknown>
            : {};
        for (const [k, subSchema] of Object.entries(props)) {
            if (Object.prototype.hasOwnProperty.call(rec, k) && subSchema && typeof subSchema === 'object') {
                validateSchemaNode(`${path}.${k}`, rec[k], subSchema as Record<string, unknown>, issues);
            }
        }
    }
    else if (expectedType === 'array') {
        if (!Array.isArray(value)) {
            issues.push({ path, message: `Expected array, received ${typeof value}.` });
            return;
        }
        if (schema.items && typeof schema.items === 'object') {
            const itemSchema = schema.items as Record<string, unknown>;
            value.forEach((item, idx) => validateSchemaNode(`${path}[${idx}]`, item, itemSchema, issues));
        }
    }
    else if (expectedType === 'string' && typeof value !== 'string') {
        issues.push({ path, message: `Expected string, received ${typeof value}.` });
    }
    else if (expectedType === 'number' && typeof value !== 'number') {
        issues.push({ path, message: `Expected number, received ${typeof value}.` });
    }
    else if (expectedType === 'integer' && (typeof value !== 'number' || !Number.isInteger(value))) {
        issues.push({ path, message: `Expected integer, received ${typeof value}.` });
    }
    else if (expectedType === 'boolean' && typeof value !== 'boolean') {
        issues.push({ path, message: `Expected boolean, received ${typeof value}.` });
    }
}
export function validateJsonAgainstSimpleSchema(rawJson: string, schemaRaw: string): SchemaCheckResult {
    const data = tryParseJson(rawJson);
    const schema = tryParseJson(schemaRaw);
    const issues: SchemaCheckIssue[] = [];
    if (!data.ok) {
        return {
            validJson: false,
            schemaValid: false,
            parsedOk: false,
            issues: [{ path: '$', message: 'Output is not valid JSON.' }],
        };
    }
    if (!schema.ok || schema.value === null || typeof schema.value !== 'object' || Array.isArray(schema.value)) {
        return {
            validJson: true,
            schemaValid: true,
            parsedOk: true,
            issues: [],
        };
    }
    validateSchemaNode('$', data.value, schema.value as Record<string, unknown>, issues);
    return {
        validJson: true,
        schemaValid: issues.length === 0,
        parsedOk: true,
        issues,
    };
}
/**
 * Overthinking & Flip-Event Tracker (arXiv:2604.10739).
 * Compares runs ordered by thinking level to spot negative flips and
 * diminishing marginal returns.
 */
export function analyzeThinkingTrajectory(runs: readonly ThinkingBudgetPoint[]): ThinkingTrajectoryReport {
    const ordered = [...runs].sort((a, b) => THINKING_LEVEL_RANK[a.thinkingLevel] - THINKING_LEVEL_RANK[b.thinkingLevel]);
    if (ordered.length === 0) {
        return {
            points: [],
            flips: [],
            recommendedLevel: 'medium',
            overthinkingDetected: false,
            summary: 'Run Branch A and Branch B across different thinking levels to track flip events.',
        };
    }
    const flips: ThinkingFlipEvent[] = [];
    let overthinkingDetected = false;
    for (let i = 1; i < ordered.length; i += 1) {
        const prev = ordered[i - 1];
        const curr = ordered[i];
        const qualityDelta = Number((curr.peemScore - prev.peemScore).toFixed(2));
        const tokenDelta = curr.outputTokensEst - prev.outputTokensEst;
        const marginalUtility = tokenDelta > 0 ? Number(((qualityDelta / tokenDelta) * 100).toFixed(2)) : qualityDelta;
        let kind: ThinkingFlipEvent['kind'] = 'neutral';
        let note = 'Stable quality across budget step.';
        if (qualityDelta >= 0.15) {
            kind = 'positive';
            note = `Positive flip: +${qualityDelta} PEEM moving ${prev.thinkingLevel} -> ${curr.thinkingLevel}.`;
        }
        else if (qualityDelta <= -0.15) {
            kind = 'negative';
            overthinkingDetected = true;
            note = `Negative flip (overthinking risk): ${qualityDelta} PEEM moving ${prev.thinkingLevel} -> ${curr.thinkingLevel}.`;
        }
        else if (tokenDelta > 80 && qualityDelta <= 0.05) {
            overthinkingDetected = true;
            note = `Diminishing return: +${tokenDelta} tokens yielded negligible quality gain.`;
        }
        flips.push({
            fromLevel: prev.thinkingLevel,
            toLevel: curr.thinkingLevel,
            kind,
            qualityDelta,
            tokenDelta,
            marginalUtility,
            note,
        });
    }
    let best = ordered[0];
    for (const pt of ordered) {
        // Prefer higher PEEM, tie-break toward lower thinking level to save compute.
        if (pt.peemScore > best.peemScore + 0.08) {
            best = pt;
        }
        else if (Math.abs(pt.peemScore - best.peemScore) <= 0.08 &&
            THINKING_LEVEL_RANK[pt.thinkingLevel] < THINKING_LEVEL_RANK[best.thinkingLevel]) {
            best = pt;
        }
    }
    const summary = overthinkingDetected
        ? `Overthinking or diminishing returns detected. Optimal level is ${best.thinkingLevel.toUpperCase()} (${best.peemScore}/5 PEEM).`
        : ordered.length === 1
            ? `Single budget (${best.thinkingLevel.toUpperCase()}) scored ${best.peemScore}/5 PEEM. Fork a second branch to compare flips.`
            : `Clean scaling trajectory. Recommended level: ${best.thinkingLevel.toUpperCase()} (${best.peemScore}/5 PEEM).`;
    return {
        points: ordered,
        flips,
        recommendedLevel: best.thinkingLevel,
        overthinkingDetected,
        summary,
    };
}
/**
 * Don't Break the Cache block layout analyzer (arXiv:2601.06007).
 * Ensures static prefixes stay ahead of volatile user suffixes.
 */
export function buildCacheSafeBlockLayout(config: {
    systemInstruction: string;
    prompt: string;
    structuredOutput: boolean;
    jsonSchemaText: string;
    evidence: readonly PlaygroundEvidenceChunk[];
}): CacheBlockLayout {
    const blocks: CacheSafeBlock[] = [];
    let order = 1;
    const sysTokens = estimateTokens(config.systemInstruction);
    if (sysTokens > 0) {
        blocks.push({
            order: order++,
            role: 'system_instruction',
            volatility: 'static',
            tokensEst: sysTokens,
            preview: config.systemInstruction.slice(0, 72),
            cacheable: true,
        });
    }
    if (config.structuredOutput && config.jsonSchemaText.trim()) {
        blocks.push({
            order: order++,
            role: 'response_schema',
            volatility: 'static',
            tokensEst: estimateTokens(config.jsonSchemaText),
            preview: config.jsonSchemaText.replace(/\s+/g, ' ').slice(0, 72),
            cacheable: true,
        });
    }
    const evText = config.evidence.map((e) => `[${e.id}] ${e.title}: ${e.text}`).join('\n');
    const evTokens = estimateTokens(evText);
    if (evTokens > 0) {
        blocks.push({
            order: order++,
            role: 'evidence_prefix',
            volatility: 'semi_static',
            tokensEst: evTokens,
            preview: `${config.evidence.length} CacheWeaver-ordered evidence chunk(s)`,
            cacheable: true,
        });
    }
    const promptTokens = estimateTokens(config.prompt);
    blocks.push({
        order: order++,
        role: 'user_suffix',
        volatility: 'volatile',
        tokensEst: promptTokens,
        preview: config.prompt.slice(0, 72) || '(empty prompt)',
        cacheable: false,
    });
    const staticPrefixTokens = blocks
        .filter((b) => b.cacheable)
        .reduce((acc, b) => acc + b.tokensEst, 0);
    const volatileSuffixTokens = blocks
        .filter((b) => !b.cacheable)
        .reduce((acc, b) => acc + b.tokensEst, 0);
    const total = Math.max(1, staticPrefixTokens + volatileSuffixTokens);
    const cacheablePct = Math.round((staticPrefixTokens / total) * 100);
    const warnings: string[] = [];
    if (/\b(today|current time|timestamp|random seed)\b/i.test(config.systemInstruction)) {
        warnings.push('Dynamic phrase detected in system_instruction — move timestamps to user_suffix to avoid breaking prefix cache.');
    }
    if (config.evidence.length > 0 && sysTokens === 0) {
        warnings.push('Add a static system_instruction prefix for stronger KV-cache anchoring.');
    }
    const breakRisk = warnings.length > 0 ? 'high' : cacheablePct >= 55 ? 'low' : 'medium';
    return {
        blocks,
        staticPrefixTokens,
        volatileSuffixTokens,
        cacheablePct,
        breakRisk,
        warnings,
    };
}
export function buildEvidenceContextBlock(evidence: readonly PlaygroundEvidenceChunk[]): string {
    if (evidence.length === 0)
        return '';
    return [
        'Attached Knowledge Base Evidence (CacheWeaver-ordered static prefix):',
        ...evidence.map((chunk) => `[${chunk.id}] ${chunk.title} (${chunk.subject})\n${chunk.text}`),
    ].join('\n\n');
}
/**
 * Generates clean, copy-ready Google AI Studio Interactions API code
 * strictly following @google/genai v3 patterns (store: false, thinking_level,
 * response_format, no deprecated sampling params).
 */
export function exportInteractionsSdkCode(config: PlaygroundRunConfig, lang: ExportLanguage = 'typescript'): string {
    const safeLevel = normalizeThinkingLevelForModel(config.model, config.thinkingLevel);
    const evidenceBlock = buildEvidenceContextBlock(config.evidence);
    const combinedInput = evidenceBlock ? `${evidenceBlock}\n\nUser Task:\n${config.prompt}` : config.prompt;
    const parsedSchema = config.structuredOutput ? tryParseJson(config.jsonSchemaText) : { ok: false, value: null };
    if (lang === 'python') {
        const schemaLine = parsedSchema.ok
            ? `    response_format={"type": "text", "mime_type": "application/json", "schema": ${JSON.stringify(parsedSchema.value)}},\n`
            : '';
        return [
            'from google import genai',
            '',
            'client = genai.Client()',
            '',
            'interaction = client.interactions.create(',
            `    model=${JSON.stringify(config.model)},`,
            `    system_instruction=${JSON.stringify(config.systemInstruction)},`,
            `    input=${JSON.stringify(combinedInput)},`,
            `    generation_config={"thinking_level": ${JSON.stringify(safeLevel)}},`,
            `${schemaLine}    store=False,`,
            ')',
            '',
            'print(interaction.output_text)',
        ].join('\n');
    }
    if (lang === 'curl') {
        const payload: Record<string, unknown> = {
            model: config.model,
            system_instruction: config.systemInstruction,
            input: combinedInput,
            generation_config: { thinking_level: safeLevel },
            store: false,
        };
        if (parsedSchema.ok) {
            payload.response_format = {
                type: 'text',
                mime_type: 'application/json',
                schema: parsedSchema.value,
            };
        }
        return [
            'curl -X POST https://generativelanguage.googleapis.com/v1/interactions \\',
            '  -H "Content-Type: application/json" \\',
            '  -H "x-goog-api-key: $GEMINI_API_KEY" \\',
            `  -d '${JSON.stringify(payload, null, 2)}'`,
        ].join('\n');
    }
    const responseFormatBlock = parsedSchema.ok
        ? `  response_format: {\n    type: "text",\n    mime_type: "application/json",\n    schema: ${JSON.stringify(parsedSchema.value, null, 2).replace(/\n/g, '\n    ')},\n  },\n`
        : '';
    const seedPart = typeof config.seed === 'number' && Number.isFinite(config.seed)
        ? `, seed: ${Math.trunc(config.seed)}`
        : '';
    return [
        'import { GoogleGenAI } from "@google/genai";',
        '',
        'const ai = new GoogleGenAI({',
        '  apiKey: process.env.GEMINI_API_KEY,',
        '  httpOptions: { headers: { "User-Agent": "aistudio-build" } },',
        '});',
        '',
        '// Cache-safe layout: static system_instruction + schema + CacheWeaver evidence prefix first.',
        'const interaction = await ai.interactions.create({',
        `  model: ${JSON.stringify(config.model)},`,
        `  system_instruction: ${JSON.stringify(config.systemInstruction)},`,
        `  input: ${JSON.stringify(combinedInput)},`,
        `  generation_config: { thinking_level: ${JSON.stringify(safeLevel)}${seedPart} },`,
        `${responseFormatBlock}  store: false,`,
        '});',
        '',
        'console.log(interaction.output_text);',
    ].join('\n');
}
