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
export declare const PLAYGROUND_ARXIV_PAPERS: ArxivPaperRef[];
export declare const PLAYGROUND_MODELS: PlaygroundModelSpec[];
export declare const THINKING_LEVEL_RANK: Record<PlaygroundThinkingLevel, number>;
export declare const PLAYGROUND_TEMPLATES: PlaygroundTemplate[];
export declare function estimateTokens(text: string): number;
export declare function tokenizeContent(text: string): string[];
export declare function jaccardSimilarity(a: readonly string[], b: readonly string[]): number;
export declare function getModelSpec(modelId: string): PlaygroundModelSpec;
export declare function normalizeThinkingLevelForModel(modelId: string, level: string | undefined): PlaygroundThinkingLevel;
/**
 * Conformal Context Engineering for RAG (arXiv:2511.17908).
 * Scores candidate KB chunks against the query and selects the smallest
 * retained subset satisfying the user-chosen target recall (1 - alpha).
 */
export declare function filterContextConformal(query: string, chunks: readonly PlaygroundEvidenceChunk[], targetRecall?: number): ConformalFilterResult;
/**
 * CacheWeaver greedy prefix-tree ordering (arXiv:2606.19667).
 * Orders attached evidence blocks so the longest prefix shared with recently
 * served prompt sequences stays pinned at the front for KV/prefix cache reuse.
 */
export declare function orderEvidenceCacheWeaver(chunks: readonly PlaygroundEvidenceChunk[], recentSequences?: readonly (readonly string[])[]): CacheWeaverResult;
/**
 * GroundedCache 4-gate safe reuse router (arXiv:2605.27494).
 */
export declare function evaluateGroundedCacheGates(entry: GroundedCacheEntry | null | undefined, query: string, evidence: readonly PlaygroundEvidenceChunk[], sourceVersion: string): GroundedCacheVerdict;
/**
 * CiteGuard-RAG sentence-level grounding & abstention auditor (arXiv:2609.15830).
 */
export declare function auditCiteGuardSentences(responseText: string, evidence: readonly PlaygroundEvidenceChunk[]): CiteGuardReport;
/**
 * PEEM 9-Axis Joint Prompt & Response Evaluator (arXiv:2603.10477).
 * Instant deterministic heuristic preview; server route upgrades this with a
 * live structured-JSON Gemini Interactions API judge.
 */
export declare function evaluatePeemHeuristic(prompt: string, response: string, evidence?: readonly PlaygroundEvidenceChunk[], systemInstruction?: string, precomputedCiteReport?: CiteGuardReport): PeemReport;
export declare function buildPeemJudgeSchema(): {
    type: string;
    properties: {
        overall_score: {
            type: string;
        };
        prompt_mean: {
            type: string;
        };
        response_mean: {
            type: string;
        };
        axes: {
            type: string;
            items: {
                type: string;
                properties: {
                    axis: {
                        type: string;
                    };
                    group: {
                        type: string;
                        enum: string[];
                    };
                    score: {
                        type: string;
                    };
                    rationale: {
                        type: string;
                    };
                };
                required: string[];
            };
        };
    };
    required: string[];
};
export declare function buildPromptRewriteInstruction(report: PeemReport): string;
/**
 * STED — Semantic Tree Edit Distance & Consistency Score (arXiv:2512.23712).
 * Key-order invariant, type-aware hierarchical JSON similarity.
 */
export declare function computeStedSimilarity(leftRaw: string, rightRaw: string): StedResult;
export declare function validateJsonAgainstSimpleSchema(rawJson: string, schemaRaw: string): SchemaCheckResult;
/**
 * Overthinking & Flip-Event Tracker (arXiv:2604.10739).
 * Compares runs ordered by thinking level to spot negative flips and
 * diminishing marginal returns.
 */
export declare function analyzeThinkingTrajectory(runs: readonly ThinkingBudgetPoint[]): ThinkingTrajectoryReport;
/**
 * Don't Break the Cache block layout analyzer (arXiv:2601.06007).
 * Ensures static prefixes stay ahead of volatile user suffixes.
 */
export declare function buildCacheSafeBlockLayout(config: {
    systemInstruction: string;
    prompt: string;
    structuredOutput: boolean;
    jsonSchemaText: string;
    evidence: readonly PlaygroundEvidenceChunk[];
}): CacheBlockLayout;
export declare function buildEvidenceContextBlock(evidence: readonly PlaygroundEvidenceChunk[]): string;
/**
 * Generates clean, copy-ready Google AI Studio Interactions API code
 * strictly following @google/genai v3 patterns (store: false, thinking_level,
 * response_format, no deprecated sampling params).
 */
export declare function exportInteractionsSdkCode(config: PlaygroundRunConfig, lang?: ExportLanguage): string;
//# sourceMappingURL=playground-core.d.ts.map