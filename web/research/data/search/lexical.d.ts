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
export declare const BM25_BODY_MAX_WEIGHT: number;
/** Default BM25+ lower-bound TF floor delta (arXiv:2407.03618 / Lv & Zhai). Opt-in via bm25PlusDelta (0.5–1.0). */
export declare const BM25_PLUS_DELTA = 0;
/**
 * Computes BM25/BM25+ body term weight with exact cap < BM25_BODY_MAX_WEIGHT (3.30).
 * Rescaling by (k1 + 1) / (k1 + 1 + delta) preserves exact legacy Okapi at delta = 0,
 * stays monotonic in tf and delta, lifts penalized long docs relatively more than short
 * docs, and prevents body matches from outranking question (3.8) or title (4.2) matches.
 */
export declare function computeBm25BodyWeight(tf: number, lenNorm: number, bm25PlusDelta?: number): number;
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
export interface Bm25fOptions {
    /** BM25+ lower-bound term-frequency delta (arXiv:2407.03618 / Lv & Zhai). Defaults to 0 (legacy Okapi). */
    bm25PlusDelta?: number;
}
export declare function bm25fScore(item: any, qTokObj: QueryTokenization, rawQ: string, idfMap: Record<string, number>, avgDocLen?: number, precomputedSubClauses?: QueryTokenization[], opts?: Bm25fOptions): Bm25ScoreResult;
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
/**
 * Strip excluded (sign === -1) clause terms before lexical BM25F scoring so negated
 * concepts like "without sports news" are never boosted positively by lexical match.
 */
export declare function stripNegatedClausesForLexical(qText: unknown): string;
//# sourceMappingURL=lexical.d.ts.map