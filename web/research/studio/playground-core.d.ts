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
export declare const PLAYGROUND_ARXIV_PAPERS: {
    id: string;
    shortTitle: string;
    title: string;
    published: string;
    url: string;
    moduleRole: string;
    keyInsight: string;
}[];
export declare const PLAYGROUND_MODELS: {
    id: string;
    label: string;
    tier: string;
    defaultThinking: string;
    supportedThinkingLevels: string[];
    summary: string;
}[];
export declare const THINKING_LEVEL_RANK: {
    minimal: number;
    low: number;
    medium: number;
    high: number;
    xhigh: number;
};
export declare const PLAYGROUND_TEMPLATES: {
    id: string;
    title: string;
    category: string;
    description: string;
    model: string;
    thinkingLevel: string;
    systemInstruction: string;
    prompt: string;
    structuredOutput: boolean;
    jsonSchemaText: string;
    sampleOutput: string;
    branchBThinkingLevel: string;
    branchBSampleOutput: string;
}[];
export declare function estimateTokens(text: any): number;
export declare function tokenizeContent(text: any): string[];
export declare function jaccardSimilarity(a: any, b: any): number;
export declare function getModelSpec(modelId: any): {
    id: string;
    label: string;
    tier: string;
    defaultThinking: string;
    supportedThinkingLevels: string[];
    summary: string;
};
export declare function normalizeThinkingLevelForModel(modelId: any, level: any): string;
/**
 * Conformal Context Engineering for RAG (arXiv:2511.17908).
 * Scores candidate KB chunks against the query and selects the smallest
 * retained subset satisfying the user-chosen target recall (1 - alpha).
 */
export declare function filterContextConformal(query: any, chunks: any, targetRecall?: number): {
    targetRecall: number;
    alpha: number;
    threshold: number;
    retained: any[];
    dropped: any[];
    tokensTotal: any;
    tokensRetained: any;
    reductionRatio: number;
};
/**
 * CacheWeaver greedy prefix-tree ordering (arXiv:2606.19667).
 * Orders attached evidence blocks so the longest prefix shared with recently
 * served prompt sequences stays pinned at the front for KV/prefix cache reuse.
 */
export declare function orderEvidenceCacheWeaver(chunks: any, recentSequences?: never[]): {
    ordered: any;
    sharedPrefixCount: number;
    estimatedPrefixReusePct: number;
    estimatedTtftSavingPct: number;
    prefixKey: any;
    reordered: boolean;
};
/**
 * GroundedCache 4-gate safe reuse router (arXiv:2605.27494).
 */
export declare function evaluateGroundedCacheGates(entry: any, query: any, evidence: any, sourceVersion: any): {
    safeToReuse: boolean;
    gates: {
        gate: string;
        label: string;
        passed: boolean;
        score: number;
        threshold: number;
        detail: string;
    }[];
    passedCount: number;
    reason: string;
};
/**
 * CiteGuard-RAG sentence-level grounding & abstention auditor (arXiv:2609.15830).
 */
export declare function auditCiteGuardSentences(responseText: any, evidence: any): {
    action: string;
    groundedPct: number;
    groundedCount: number;
    weakCount: number;
    abstainCount: number;
    sentences: {
        index: number;
        text: string;
        status: string;
        bestChunkId: string;
        bestChunkTitle: string;
        overlapScore: number;
        hasCitationMarker: boolean;
    }[];
    recommendation: string;
};
/**
 * PEEM 9-Axis Joint Prompt & Response Evaluator (arXiv:2603.10477).
 * Instant deterministic heuristic preview; server route upgrades this with a
 * live structured-JSON Gemini Interactions API judge.
 */
export declare function evaluatePeemHeuristic(prompt: any, response: any, evidence: never[] | undefined, systemInstruction: string | undefined, precomputedCiteReport: any): {
    overallScore: number;
    promptMean: number;
    responseMean: number;
    axes: {
        axis: string;
        group: string;
        score: number;
        rationale: string;
    }[];
    weakestAxes: {
        axis: string;
        group: string;
        score: number;
        rationale: string;
    }[];
    mode: string;
};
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
export declare function buildPromptRewriteInstruction(report: any): string;
/**
 * STED — Semantic Tree Edit Distance & Consistency Score (arXiv:2512.23712).
 * Key-order invariant, type-aware hierarchical JSON similarity.
 */
export declare function computeStedSimilarity(leftRaw: any, rightRaw: any): {
    validLeft: boolean;
    validRight: boolean;
    score: number;
    consistencyPct: number;
    matchedNodes: number;
    totalNodes: number;
    diffs: any[];
    summary: string;
};
export declare function validateJsonAgainstSimpleSchema(rawJson: any, schemaRaw: any): {
    validJson: boolean;
    schemaValid: boolean;
    parsedOk: boolean;
    issues: any[];
};
/**
 * Overthinking & Flip-Event Tracker (arXiv:2604.10739).
 * Compares runs ordered by thinking level to spot negative flips and
 * diminishing marginal returns.
 */
export declare function analyzeThinkingTrajectory(runs: any): {
    points: any[];
    flips: {
        fromLevel: any;
        toLevel: any;
        kind: string;
        qualityDelta: number;
        tokenDelta: number;
        marginalUtility: number;
        note: string;
    }[];
    recommendedLevel: any;
    overthinkingDetected: boolean;
    summary: string;
};
/**
 * Don't Break the Cache block layout analyzer (arXiv:2601.06007).
 * Ensures static prefixes stay ahead of volatile user suffixes.
 */
export declare function buildCacheSafeBlockLayout(config: any): {
    blocks: {
        order: number;
        role: string;
        volatility: string;
        tokensEst: number;
        preview: any;
        cacheable: boolean;
    }[];
    staticPrefixTokens: number;
    volatileSuffixTokens: number;
    cacheablePct: number;
    breakRisk: string;
    warnings: string[];
};
export declare function buildEvidenceContextBlock(evidence: any): string;
/**
 * Generates clean, copy-ready Google AI Studio Interactions API code
 * strictly following @google/genai v3 patterns (store: false, thinking_level,
 * response_format, no deprecated sampling params).
 */
export declare function exportInteractionsSdkCode(config: any, lang?: string): string;
//# sourceMappingURL=playground-core.d.ts.map