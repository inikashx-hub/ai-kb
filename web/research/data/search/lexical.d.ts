export declare const FINAL_FILTER_MODEL = "gemini-3.5-flash-lite";
export declare const FINAL_FILTER_LEVEL = "HIGH";
export declare const SYNONYMS: Record<string, string[]>;
export declare const SEARCH_STOPWORDS: Set<string>;
export interface QueryTokenization {
    origTokens: string[];
    synTokens: string[];
    allTokens: string[];
}
export interface QuestionMatch {
    q: string;
    sc: number;
    matched: number;
    idx: number;
}
export declare const BM25_BODY_K1 = 1.2;
export declare const BM25_BODY_BASE_WEIGHT = 1.5;
export interface Bm25ItemPrep {
    breadcrumb: string;
    titleStr: string;
    qStr: string;
    titleWords: Set<string>;
    qWords: Set<string>;
    metaWords: Set<string>;
    bodyWords: Set<string>;
    bodyTfMap: Map<string, number>;
    titleBigrams: Set<string>;
    qBigrams: Set<string>;
    allWordArr: string[];
    docLen: number;
}
export interface Bm25ScoreResult {
    score: number;
    hits: string[];
    matchedQs: QuestionMatch[];
    lexClauseRisk: number;
    lexMinCov: number;
}
export interface DetailedQueryClauses {
    clauses: string[];
    weights: number[];
    signs: Array<1 | -1>;
    hasNegation: boolean;
    isLongNarrative: boolean;
    rawClauseCount: number;
    droppedPreamble: boolean;
    hasTrapSignal: boolean;
}
export interface Rm3ExpansionTerm {
    term: string;
    weight: number;
    rm1Weight: number;
    dfFb: number;
    idf: number;
}
export interface Rm3FeedbackCandidate {
    it: any;
    score?: number;
    bm?: number;
    chamfer?: number;
}
export interface Rm3ExpansionOptions {
    fbDocs?: number;
    maxTerms?: number;
    minFeedbackDocs?: number;
    lambda?: number;
    temp?: number;
    idfMap?: Record<string, number>;
    globalDf?: Record<string, number>;
    totalDocs?: number;
}
export interface Rm3ExpansionResult {
    terms: Rm3ExpansionTerm[];
    lambda: number;
    fbDocCount: number;
}
export declare function normalizeCommaNumsJs(str: unknown): string;
export declare function splitLexWords(str: unknown): string[];
export declare function simpleStem(w: string): string;
export declare function tokenizeQuery(q: unknown): QueryTokenization;
export declare function editDistLE(a: string, b: string, maxD: number): boolean;
export declare function scoreItemQuestions(item: any, qTokObj: QueryTokenization, rawQ: string, idfMap: Record<string, number>): QuestionMatch[];
export declare function sortedHasPrefixMatch(sortedWords: string[], t: string, tRoot?: string): boolean;
export declare function parseBodyTf(rawBodyTf: unknown): {
    plainText: string;
    tfMap: Map<string, number>;
};
export declare function buildDocumentBreadcrumb(it: unknown): string;
export declare function prepItemBm25(it: any): Bm25ItemPrep;
export declare function extractLexicalSubClauses(rawQ: string): QueryTokenization[];
export declare function bm25fScore(item: any, qTokObj: QueryTokenization, rawQ: string, idfMap: Record<string, number>, avgDocLen?: number, precomputedSubClauses?: QueryTokenization[]): Bm25ScoreResult;
/**
 * Classical RM3 / Rocchio Pseudo-Relevance Lexical Expansion (Lavrenko & Croft; arXiv:2511.19349):
 * Extracts consensus expansion terms from top Pass-1 feedback documents weighted by softmax
 * relevance P(D|Q), multi-field BM25F salience, and corpus IDF, then blends via (1 - lambda)
 * without LLM calls or index changes.
 */
export declare function extractRm3ExpansionTerms(candidates: Rm3FeedbackCandidate[] | undefined, qTokObj: QueryTokenization, opts?: Rm3ExpansionOptions): Rm3ExpansionResult;
/**
 * Scores a candidate document strictly on exact RM3 expansion vocabulary terms.
 * Uses bounded expansion gain so consensus pseudo-relevance boosts recall without
 * overpowering exact query matches.
 */
export declare function scoreRm3ExpansionOnItem(item: any, rm3: Rm3ExpansionResult | null | undefined, opts?: {
    avgDocLen?: number;
    maxBoost?: number;
    expansionGain?: number;
}): {
    boost: number;
    matchedTerms: number;
    hits: string[];
};
export declare function detectClausePolarity(clauseText: string, { isRoot, isTrapLens }?: {
    isRoot?: boolean;
    isTrapLens?: boolean;
}): 1 | -1;
/**
 * Long-query-resilient Multi-Vector Query Decomposition (ConstBERT/ColBERT-v2 2026 fix):
 * Prevents MaxSim dilution and tail-constraint truncation on multi-sentence / narrative prompts
 * via preamble stripping, sentence + discourse segmentation, content distillation, clause weighting,
 * and Signed MaxSim negation polarity tagging (arXiv:2607.05803).
 */
export declare function decomposeQueryClausesDetailed(qText: unknown, { maxClauses }?: {
    maxClauses?: number;
}): DetailedQueryClauses;
export declare function decomposeQueryClauses(qText: unknown, maxClauses?: number): string[];
//# sourceMappingURL=lexical.d.ts.map