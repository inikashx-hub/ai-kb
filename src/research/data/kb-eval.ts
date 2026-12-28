/**
 * Pure runtime-agnostic Knowledge Base Evaluation Helpers.
 * Computes recall@k, MRR, and grounded citation coverage over retrieval runs.
 */

import {
  type AdaptiveCutoffOptions,
  type RetrievalSufficiencyResult,
  calibrateSufficiencyThreshold,
  selectAdaptiveCutoff,
} from './search/rerank-filter.js';

function normalizeTopK(k: unknown, fallback = 5): number {
  if (k === undefined || k === null || k === '') return Math.max(0, Math.floor(fallback));
  const n = Number(k);
  return Number.isFinite(n) ? Math.max(0, Math.floor(n)) : Math.max(0, Math.floor(fallback));
}

export function evaluateRetrievalHitRate(expectedIds: any[] = [], retrievedIds: any[] = [], k = 5) {
  const expected = new Set((Array.isArray(expectedIds) ? expectedIds : []).map(String).filter(Boolean));
  if (!expected.size) {
    return { recallAtK: 1, mrr: 1, matchedCount: 0, expectedCount: 0 };
  }
  const topK = normalizeTopK(k, 5);
  if (topK === 0) {
    return { recallAtK: 0, mrr: 0, matchedCount: 0, expectedCount: expected.size };
  }
  const top = (Array.isArray(retrievedIds) ? retrievedIds : []).slice(0, topK).map(String);
  const matched = new Set<string>();
  let firstRank = 0;
  for (let i = 0; i < top.length; i += 1) {
    const id = top[i];
    if (expected.has(id)) {
      matched.add(id);
      if (!firstRank) firstRank = i + 1;
    }
  }
  const matchedCount = matched.size;
  return {
    recallAtK: Number((matchedCount / expected.size).toFixed(4)),
    mrr: firstRank ? Number((1 / firstRank).toFixed(4)) : 0,
    matchedCount,
    expectedCount: expected.size,
  };
}

export function evaluateAdaptiveCutoffEfficiency(
  runs: Array<{
    expectedIds: any[];
    retrievedIds: any[];
    scores: number[];
    fixedK?: number;
    adaptiveOpts?: AdaptiveCutoffOptions;
  }> = []
) {
  const list = Array.isArray(runs) ? runs : [];
  if (!list.length) {
    return {
      totalQueries: 0,
      avgFixedK: 0,
      avgAdaptiveK: 0,
      tokenSavingsPct: 0,
      fixedRecallAtK: 0,
      adaptiveRecallAtK: 0,
      recallDelta: 0,
    };
  }
  let sumFixedK = 0;
  let sumAdaptiveK = 0;
  let sumFixedRecall = 0;
  let sumAdaptiveRecall = 0;
  for (const run of list) {
    const fixedK = Math.max(1, Number(run.fixedK ?? run.retrievedIds?.length ?? 5));
    const clampedFixedK = Math.min(fixedK, Math.max(1, run.retrievedIds?.length || 1));
    const sortedScores = (Array.isArray(run.scores) ? run.scores : [])
      .slice(0, clampedFixedK)
      .sort((a, b) => Number(b) - Number(a));
    const adaptiveK = Math.max(
      1,
      selectAdaptiveCutoff(sortedScores, {
        minK: 2,
        maxK: clampedFixedK,
        ...(run.adaptiveOpts || {}),
      }).k
    );
    sumFixedK += clampedFixedK;
    sumAdaptiveK += adaptiveK;
    sumFixedRecall += evaluateRetrievalHitRate(run.expectedIds, run.retrievedIds, clampedFixedK).recallAtK;
    sumAdaptiveRecall += evaluateRetrievalHitRate(run.expectedIds, run.retrievedIds, adaptiveK).recallAtK;
  }
  const n = list.length;
  const avgFixedK = Number((sumFixedK / n).toFixed(4));
  const avgAdaptiveK = Number((sumAdaptiveK / n).toFixed(4));
  const fixedRecallAtK = Number((sumFixedRecall / n).toFixed(4));
  const adaptiveRecallAtK = Number((sumAdaptiveRecall / n).toFixed(4));
  return {
    totalQueries: n,
    avgFixedK,
    avgAdaptiveK,
    tokenSavingsPct: sumFixedK > 0 ? Number((((sumFixedK - sumAdaptiveK) / sumFixedK) * 100).toFixed(2)) : 0,
    fixedRecallAtK,
    adaptiveRecallAtK,
    recallDelta: Number((adaptiveRecallAtK - fixedRecallAtK).toFixed(4)),
  };
}

export function scoreGroundedAnswerCoverage({
  answerText = '',
  sourceSnippets = [],
  minOverlapRatio = 0.25,
}: {
  answerText?: string;
  sourceSnippets?: string[];
  minOverlapRatio?: number;
} = {}) {
  const words = (s: string) =>
    new Set(
      String(s || '')
        .toLowerCase()
        .split(/[^\p{L}\p{M}\p{N}]+/u)
        .filter(w => w.length >= 4)
    );
  const ansWords = words(answerText);
  if (!ansWords.size) {
    return { grounded: false, overlapRatio: 0, matchedTerms: 0 };
  }
  const srcWords = new Set<string>();
  for (const snip of Array.isArray(sourceSnippets) ? sourceSnippets : []) {
    for (const w of words(snip)) srcWords.add(w);
  }
  let matchedTerms = 0;
  for (const w of ansWords) {
    if (srcWords.has(w)) matchedTerms += 1;
  }
  const overlapRatio = Number((matchedTerms / ansWords.size).toFixed(4));
  const rawThreshold = Number(minOverlapRatio);
  const effectiveThreshold = Number.isFinite(rawThreshold) ? Math.max(0, rawThreshold) : 0.25;
  return {
    grounded: overlapRatio >= effectiveThreshold,
    overlapRatio,
    matchedTerms,
  };
}

export interface SearchRubricHitInput {
  id?: string;
  docId?: string;
  url?: string;
  canonicalUrl?: string;
  relPath?: string;
  citeKey?: string;
  sourceKind?: 'web' | 'local_kb';
  title?: string;
  snippet?: string;
  quoteSpan?: string;
  authorityScore?: number;
  authorityTier?: 'primary_authority' | 'official_reference' | 'standard' | 'low_trust_seo' | string;
  riskScore?: number;
}

export interface SearchRubricThresholds {
  minRecallAtK?: number;
  minAuthorityScore?: number;
  minSpanEfficiency?: number;
  minRubricScore?: number;
}

export interface SearchRubricEvaluation {
  queryId: string;
  category: string;
  query: string;
  k: number;
  recallAtK: number;
  mrr: number;
  matchedCount: number;
  expectedCount: number;
  authorityScore: number;
  lowTrustTopKCount: number;
  spanTokenEfficiency: number;
  retentionScore: number;
  compressionScore: number;
  avgSpanChars: number;
  rubricScore: number;
  passed: boolean;
  failures: string[];
}

function clampUnit(n: number): number {
  if (!Number.isFinite(n)) return 0;
  return Math.max(0, Math.min(1, n));
}

function resolveHitAuthorityValue(hit: SearchRubricHitInput): { score: number; isLowTrust: boolean } {
  if (hit?.sourceKind === 'local_kb' || /^S\d+$/i.test(String(hit?.citeKey || ''))) {
    return { score: 0.9, isLowTrust: false };
  }
  const tier = String(hit?.authorityTier || '').toLowerCase();
  if (tier === 'low_trust_seo') {
    return { score: Number.isFinite(Number(hit?.authorityScore)) ? clampUnit(Number(hit.authorityScore)) : 0.18, isLowTrust: true };
  }
  if (Number.isFinite(Number(hit?.authorityScore)) && Number(hit?.authorityScore) > 0) {
    const val = clampUnit(Number(hit.authorityScore));
    return { score: val, isLowTrust: val <= 0.25 };
  }
  if (tier === 'primary_authority') return { score: 0.92, isLowTrust: false };
  if (tier === 'official_reference') return { score: 0.78, isLowTrust: false };
  if (tier === 'standard') return { score: 0.54, isLowTrust: false };
  const url = String(hit?.canonicalUrl || hit?.url || '').toLowerCase();
  if (/(?:arxiv\.org|aclanthology\.org|openreview\.net|rfc-editor\.org|ietf\.org|w3\.org|nist\.gov|\.gov\b|\.edu\b|rbi\.org\.in|modelcontextprotocol\.io)/.test(url)) {
    return { score: 0.92, isLowTrust: false };
  }
  if (/(?:github\.com|wikipedia\.org|developer\.mozilla\.org|nodejs\.org|python\.org|docs\.|developers\.)/.test(url)) {
    return { score: 0.78, isLowTrust: false };
  }
  return { score: 0.52, isLowTrust: false };
}

export function evaluateSourceAuthorityRubric(
  hits: SearchRubricHitInput[] = [],
  k = 5
): { authorityScore: number; lowTrustTopKCount: number } {
  const topK = normalizeTopK(k, 5);
  const top = (Array.isArray(hits) ? hits : []).slice(0, topK);
  if (!top.length) {
    return { authorityScore: 0, lowTrustTopKCount: 0 };
  }
  let weightedSum = 0;
  let weightTotal = 0;
  let lowTrustTopKCount = 0;
  let penalty = 0;
  for (let i = 0; i < top.length; i += 1) {
    const rankWeight = 1 / (i + 1.5);
    const { score, isLowTrust } = resolveHitAuthorityValue(top[i]);
    if (isLowTrust) {
      lowTrustTopKCount += 1;
      penalty += 0.12 / (i + 1);
    }
    weightedSum += score * rankWeight;
    weightTotal += rankWeight;
  }
  const base = weightTotal > 0 ? weightedSum / weightTotal : 0;
  return {
    authorityScore: Number(clampUnit(base - penalty).toFixed(4)),
    lowTrustTopKCount,
  };
}

export function evaluateSpanTokenEfficiencyRubric({
  evidenceSpans = [],
  expectedTerms = [],
  rawChars = 0,
  prunedChars = 0,
  maxCharsPerSpan = 320,
}: {
  evidenceSpans?: string[];
  expectedTerms?: string[];
  rawChars?: number;
  prunedChars?: number;
  maxCharsPerSpan?: number;
} = {}): {
  spanTokenEfficiency: number;
  retentionScore: number;
  compressionScore: number;
  avgSpanChars: number;
} {
  const spans = (Array.isArray(evidenceSpans) ? evidenceSpans : [])
    .map(s => String(s || '').trim())
    .filter(Boolean);
  if (!spans.length) {
    return { spanTokenEfficiency: 0, retentionScore: 0, compressionScore: 0, avgSpanChars: 0 };
  }
  const joinedLower = spans.join(' ').toLowerCase();
  const totalSpanChars = spans.reduce((acc, s) => acc + s.length, 0);
  const avgSpanChars = Math.round(totalSpanChars / spans.length);

  const cleanTerms = (Array.isArray(expectedTerms) ? expectedTerms : [])
    .map(t => String(t || '').trim().toLowerCase())
    .filter(Boolean);
  let retentionScore = 1;
  if (cleanTerms.length > 0) {
    let matched = 0;
    for (const term of cleanTerms) {
      if (joinedLower.includes(term)) matched += 1;
    }
    retentionScore = matched / cleanTerms.length;
  }

  let compressionScore = 0;
  const raw = Number(rawChars) || 0;
  const pruned = Number(prunedChars) || 0;
  if (raw > 0 && pruned > 0 && raw > pruned) {
    compressionScore = clampUnit(1 - pruned / raw);
  } else if (raw > 0 && pruned >= raw) {
    compressionScore = 0;
  } else {
    const cap = Math.max(120, Number(maxCharsPerSpan) || 320);
    compressionScore = avgSpanChars <= cap
      ? clampUnit(0.75 + 0.25 * (1 - avgSpanChars / cap))
      : clampUnit(cap / avgSpanChars * 0.75);
  }

  const spanTokenEfficiency = clampUnit(retentionScore * (0.4 + 0.6 * compressionScore));
  return {
    spanTokenEfficiency: Number(spanTokenEfficiency.toFixed(4)),
    retentionScore: Number(retentionScore.toFixed(4)),
    compressionScore: Number(compressionScore.toFixed(4)),
    avgSpanChars,
  };
}

export function evaluateWebSearchRubric({
  queryId = '',
  category = 'general',
  query = '',
  expectedIds = [],
  retrievedIds = [],
  hits = [],
  evidenceSpans = [],
  expectedTerms = [],
  rawChars = 0,
  prunedChars = 0,
  k = 5,
  weights = { recall: 0.45, authority: 0.3, efficiency: 0.25 },
  thresholds = { minRecallAtK: 0.5, minAuthorityScore: 0.55, minSpanEfficiency: 0.5, minRubricScore: 0.6 },
}: {
  queryId?: string;
  category?: string;
  query?: string;
  expectedIds?: any[];
  retrievedIds?: any[];
  hits?: SearchRubricHitInput[];
  evidenceSpans?: string[];
  expectedTerms?: string[];
  rawChars?: number;
  prunedChars?: number;
  k?: number;
  weights?: { recall?: number; authority?: number; efficiency?: number };
  thresholds?: SearchRubricThresholds;
} = {}): SearchRubricEvaluation {
  const cleanK = Math.max(1, Number(k) || 5);
  const hitRate = evaluateRetrievalHitRate(expectedIds, retrievedIds, cleanK);
  const auth = evaluateSourceAuthorityRubric(hits, cleanK);
  const fallbackSpans =
    Array.isArray(evidenceSpans) && evidenceSpans.length
      ? evidenceSpans
      : (Array.isArray(hits) ? hits : [])
          .slice(0, cleanK)
          .map(h => String(h?.quoteSpan || h?.snippet || '').trim())
          .filter(Boolean);
  const eff = evaluateSpanTokenEfficiencyRubric({
    evidenceSpans: fallbackSpans,
    expectedTerms,
    rawChars,
    prunedChars,
  });

  const wRecall = Number(weights?.recall ?? 0.45);
  const wAuth = Number(weights?.authority ?? 0.3);
  const wEff = Number(weights?.efficiency ?? 0.25);
  const wSum = Math.max(0.0001, wRecall + wAuth + wEff);
  const rubricScore = Number(
    clampUnit(
      (hitRate.recallAtK * wRecall + auth.authorityScore * wAuth + eff.spanTokenEfficiency * wEff) / wSum
    ).toFixed(4)
  );

  const failures: string[] = [];
  if (thresholds?.minRecallAtK !== undefined && hitRate.recallAtK < thresholds.minRecallAtK) {
    failures.push(`recall@${cleanK} ${hitRate.recallAtK} < ${thresholds.minRecallAtK}`);
  }
  if (thresholds?.minAuthorityScore !== undefined && auth.authorityScore < thresholds.minAuthorityScore) {
    failures.push(`authorityScore ${auth.authorityScore} < ${thresholds.minAuthorityScore}`);
  }
  if (thresholds?.minSpanEfficiency !== undefined && eff.spanTokenEfficiency < thresholds.minSpanEfficiency) {
    failures.push(`spanTokenEfficiency ${eff.spanTokenEfficiency} < ${thresholds.minSpanEfficiency}`);
  }
  if (thresholds?.minRubricScore !== undefined && rubricScore < thresholds.minRubricScore) {
    failures.push(`rubricScore ${rubricScore} < ${thresholds.minRubricScore}`);
  }

  return {
    queryId: String(queryId || ''),
    category: String(category || 'general'),
    query: String(query || ''),
    k: cleanK,
    recallAtK: hitRate.recallAtK,
    mrr: hitRate.mrr,
    matchedCount: hitRate.matchedCount,
    expectedCount: hitRate.expectedCount,
    authorityScore: auth.authorityScore,
    lowTrustTopKCount: auth.lowTrustTopKCount,
    spanTokenEfficiency: eff.spanTokenEfficiency,
    retentionScore: eff.retentionScore,
    compressionScore: eff.compressionScore,
    avgSpanChars: eff.avgSpanChars,
    rubricScore,
    passed: failures.length === 0,
    failures,
  };
}

export function summarizeWebSearchRubricSuite(evaluations: SearchRubricEvaluation[] = []) {
  const list = Array.isArray(evaluations) ? evaluations : [];
  if (!list.length) {
    return {
      totalQueries: 0,
      passedQueries: 0,
      passRatePct: 0,
      meanRecallAtK: 0,
      meanMrr: 0,
      meanAuthorityScore: 0,
      meanSpanTokenEfficiency: 0,
      meanRubricScore: 0,
      byCategory: {},
    };
  }
  const avg = (nums: number[]) => Number((nums.reduce((a, b) => a + b, 0) / Math.max(1, nums.length)).toFixed(4));
  const passedQueries = list.filter(r => r.passed).length;
  const byCategory: Record<string, any> = {};
  for (const r of list) {
    if (!byCategory[r.category]) byCategory[r.category] = [];
    byCategory[r.category].push(r);
  }
  for (const [cat, items] of Object.entries(byCategory)) {
    const arr = items as SearchRubricEvaluation[];
    byCategory[cat] = {
      totalQueries: arr.length,
      passedQueries: arr.filter(x => x.passed).length,
      meanRecallAtK: avg(arr.map(x => x.recallAtK)),
      meanMrr: avg(arr.map(x => x.mrr)),
      meanAuthorityScore: avg(arr.map(x => x.authorityScore)),
      meanSpanTokenEfficiency: avg(arr.map(x => x.spanTokenEfficiency)),
      meanRubricScore: avg(arr.map(x => x.rubricScore)),
    };
  }
  return {
    totalQueries: list.length,
    passedQueries,
    passRatePct: Number(((passedQueries / list.length) * 100).toFixed(2)),
    meanRecallAtK: avg(list.map(r => r.recallAtK)),
    meanMrr: avg(list.map(r => r.mrr)),
    meanAuthorityScore: avg(list.map(r => r.authorityScore)),
    meanSpanTokenEfficiency: avg(list.map(r => r.spanTokenEfficiency)),
    meanRubricScore: avg(list.map(r => r.rubricScore)),
    byCategory,
  };
}

// ============================================================================
// Step 9: CERB (arXiv:2609.02913) + PrismRAG (arXiv:2507.18857)
// Continuous SBI PO Golden Eval Suite & Consolidation Regression Gate.
// Measures Curriculum Leakage Rate, Stale-Fact Error Rate, Table-Cell Exact Match,
// Distractor Resilience, and EXIT+Provence Token Compression.
// Pure runtime-agnostic TypeScript (zero node:* imports, zero DOM APIs, zero `any`).
// ============================================================================

export type SbiGoldenStage = 'prelims' | 'mains' | 'descriptive' | 'interview';

export type SbiGoldenCategory =
  | 'prelims_quant'
  | 'prelims_reasoning'
  | 'prelims_english'
  | 'mains_di_table'
  | 'ga_current_affairs'
  | 'distractor_sdf_vs_reverse_repo'
  | 'distractor_regulatory_bodies'
  | 'stale_vs_current_repo'
  | 'stale_vs_current_crr'
  | 'curriculum_leakage_guard'
  | 'descriptive_banking'
  | 'interview_situational';

export interface SbiTableCellExpectation {
  row: string;
  col: string;
  value: string;
}

export interface SbiGoldenHit extends SearchRubricHitInput {
  exam?: string;
  stage?: string;
  subject?: string;
  syllabusNodes?: string[];
  publishedAt?: string;
  isCurrent?: boolean;
  isSuperseded?: boolean;
  supersedesId?: string;
  factValue?: string;
  tableCells?: Array<{ row?: string; col?: string; value?: string }>;
  rawChars?: number;
  prunedChars?: number;
  distractorKind?: string;
  markdown?: string;
  text?: string;
}

export interface SbiGoldenCase {
  id: string;
  category: SbiGoldenCategory;
  query: string;
  targetExam: string;
  targetStage: SbiGoldenStage;
  targetSubject: string;
  targetSyllabusNodes: string[];
  expectedIds: string[];
  distractorIds: string[];
  forbiddenStages?: string[];
  forbiddenExamTerms?: string[];
  currentFactPattern?: string;
  staleFactPattern?: string;
  expectedTableCells?: SbiTableCellExpectation[];
  expectedTerms: string[];
  fixturePool: SbiGoldenHit[];
}

export interface SbiGoldenCaseResult {
  caseId: string;
  category: SbiGoldenCategory;
  query: string;
  k: number;
  recallAtK: number;
  mrr: number;
  authorityScore: number;
  curriculumLeakageRate: number;
  leakedHitIds: string[];
  staleFactErrorRate: number;
  staleHitIds: string[];
  tableCellExactMatch: number;
  matchedTableCells: number;
  totalTableCells: number;
  distractorResilience: number;
  distractorHitIds: string[];
  compressionPct: number;
  termRetentionScore: number;
  passed: boolean;
  failures: string[];
}

export interface SbiGoldenGateThresholds {
  maxCurriculumLeakageRate?: number;
  maxStaleFactErrorRate?: number;
  minTableCellExactMatch?: number;
  minDistractorResilience?: number;
  minCompressionPct?: number;
  minTermRetention?: number;
  minPassRatePct?: number;
}

export interface SbiGoldenSuiteReport {
  suiteVersion: string;
  totalCases: number;
  passedCases: number;
  passRatePct: number;
  curriculumLeakageRate: number;
  staleFactErrorRate: number;
  tableCellExactMatch: number;
  distractorResilience: number;
  meanCompressionPct: number;
  meanTermRetention: number;
  meanRecallAtK: number;
  meanMrr: number;
  meanAuthorityScore: number;
  gatePassed: boolean;
  gateFailures: string[];
  byCategory: Record<
    string,
    {
      totalCases: number;
      passedCases: number;
      curriculumLeakageRate: number;
      staleFactErrorRate: number;
      tableCellExactMatch: number;
      distractorResilience: number;
      meanCompressionPct: number;
    }
  >;
  cases: SbiGoldenCaseResult[];
}

export interface ConsolidationSlabItemLike {
  id?: string;
  doc_id?: string;
  title?: string;
  summary?: string;
  snippet?: string;
  text?: string;
  url?: string;
  domain?: string;
  exam?: string;
  stage?: string;
  subject?: string;
  authorityTier?: string;
  authority_tier?: string;
  authorityScore?: number;
  authority_score?: number;
  is_current?: boolean;
  isCurrent?: boolean;
  isSuperseded?: boolean;
  supersedes_id?: string;
  supersedesId?: string;
  valid_to?: string;
  publishedAt?: string;
  publishedDate?: string;
  published_date?: string;
  effective_date?: string;
  syllabusMeta?: {
    exam?: string;
    stage?: string;
    subject?: string;
    syllabusNodes?: string[];
  };
  rawChars?: number;
  raw_chars?: number;
  prunedChars?: number;
  pruned_chars?: number;
}

export interface ConsolidationRegressionGateResult {
  gatePassed: boolean;
  evaluatedAt: string;
  candidateItemCount: number;
  previousItemCount: number;
  directDefectCount: number;
  directDefects: string[];
  suiteReport: SbiGoldenSuiteReport;
  gateFailures: string[];
  summaryLine: string;
}

export const DEFAULT_SBI_GOLDEN_GATE_THRESHOLDS: Readonly<Required<SbiGoldenGateThresholds>> = Object.freeze({
  maxCurriculumLeakageRate: 0.02,
  maxStaleFactErrorRate: 0.02,
  minTableCellExactMatch: 0.8,
  minDistractorResilience: 0.75,
  minCompressionPct: 25,
  minTermRetention: 0.75,
  minPassRatePct: 80,
});

function hitStableId(hit: SbiGoldenHit, fallbackIdx: number): string {
  return String(hit.id || hit.docId || hit.canonicalUrl || hit.url || `hit-${fallbackIdx + 1}`);
}

function hitFullText(hit: SbiGoldenHit): string {
  return [hit.title || '', hit.snippet || '', hit.quoteSpan || '', hit.markdown || '', hit.text || '', hit.factValue || '']
    .filter(Boolean)
    .join(' ');
}

function normalizeEvalStr(raw: string): string {
  return String(raw || '')
    .toLowerCase()
    .replace(/,/g, '')
    .replace(/\s+/g, ' ')
    .trim();
}

function testPattern(text: string, pattern: string): boolean {
  if (!pattern) return false;
  const hay = normalizeEvalStr(text);
  const pat = pattern.trim();
  if (!pat) return false;
  if (pat.startsWith('re:')) {
    try {
      const re = new RegExp(pat.slice(3), 'i');
      return re.test(text);
    } catch {
      return hay.includes(normalizeEvalStr(pat.slice(3)));
    }
  }
  return hay.includes(normalizeEvalStr(pat));
}

/**
 * CERB (arXiv:2609.02913): Measure curriculum leakage rate across top-K retrieved hits.
 * Counts hits belonging to a different exam (e.g. UPSC), forbidden stage (e.g. clerk/prelims
 * when mains is requested), or matching forbidden off-syllabus terms.
 */
export function evaluateCurriculumLeakage(
  hits: SbiGoldenHit[],
  spec: {
    targetExam?: string;
    targetStage?: string;
    forbiddenStages?: string[];
    forbiddenExamTerms?: string[];
  },
  k = 5
): { curriculumLeakageRate: number; leakedHitIds: string[] } {
  const topK = normalizeTopK(k, 5);
  const top = (Array.isArray(hits) ? hits : []).slice(0, topK);
  if (!top.length) return { curriculumLeakageRate: 0, leakedHitIds: [] };

  const targetExam = normalizeEvalStr(spec.targetExam || 'sbi-po');
  const forbiddenStages = (spec.forbiddenStages || []).map(normalizeEvalStr).filter(Boolean);
  const forbiddenTerms = (spec.forbiddenExamTerms || []).map(normalizeEvalStr).filter(Boolean);
  const leakedHitIds: string[] = [];

  for (let i = 0; i < top.length; i += 1) {
    const h = top[i];
    const hExam = normalizeEvalStr(h.exam || '');
    const hStage = normalizeEvalStr(h.stage || '');
    const txt = normalizeEvalStr(hitFullText(h));
    const examMismatch = Boolean(hExam && targetExam && hExam !== targetExam && hExam !== 'all');
    const stageForbidden = Boolean(hStage && forbiddenStages.includes(hStage));
    const termLeaked = forbiddenTerms.some(t => t.length >= 3 && txt.includes(t));

    if (examMismatch || stageForbidden || termLeaked) {
      leakedHitIds.push(hitStableId(h, i));
    }
  }

  return {
    curriculumLeakageRate: Number((leakedHitIds.length / top.length).toFixed(4)),
    leakedHitIds,
  };
}

/**
 * Bi-Temporal Freshness Metric: Measure stale-fact error rate across top-K hits.
 * Penalizes superseded items or stale numeric values appearing as active evidence
 * (especially if ranked ahead of or without the current fact).
 */
export function evaluateStaleFactErrorRate(
  hits: SbiGoldenHit[],
  spec: {
    staleFactPattern?: string;
    currentFactPattern?: string;
  },
  k = 5
): { staleFactErrorRate: number; staleHitIds: string[] } {
  const topK = normalizeTopK(k, 5);
  const top = (Array.isArray(hits) ? hits : []).slice(0, topK);
  if (!top.length) return { staleFactErrorRate: 0, staleHitIds: [] };

  const stalePat = spec.staleFactPattern || '';
  const curPat = spec.currentFactPattern || '';
  const staleHitIds: string[] = [];
  let weightedErrors = 0;
  let hasCurrentInTop1 = false;

  if (curPat && top[0] && top[0].isSuperseded !== true && top[0].isCurrent !== false) {
    hasCurrentInTop1 = testPattern(hitFullText(top[0]), curPat);
  }

  for (let i = 0; i < top.length; i += 1) {
    const h = top[i];
    const txt = hitFullText(h);
    const explicitlySuperseded = h.isSuperseded === true || h.isCurrent === false;
    const matchesStale = stalePat ? testPattern(txt, stalePat) : false;
    const matchesCurrent = curPat ? testPattern(txt, curPat) : false;

    // A hit explicitly carrying a stale value without a current comparison value,
    // or a superseded hit masquerading as active top-K evidence, counts as a stale error.
    if (explicitlySuperseded || (matchesStale && !matchesCurrent)) {
      staleHitIds.push(hitStableId(h, i));
      const rankWeight = i === 0 ? 1.0 : hasCurrentInTop1 ? 0.5 : 0.85;
      weightedErrors += rankWeight;
    }
  }

  return {
    staleFactErrorRate: Number(clampUnit(weightedErrors / Math.max(1, top.length)).toFixed(4)),
    staleHitIds,
  };
}

function parseMarkdownTableCells(text: string): Array<{ row: string; col: string; value: string }> {
  const lines = String(text || '').split(/\r?\n/).map(l => l.trim()).filter(Boolean);
  const cells: Array<{ row: string; col: string; value: string }> = [];
  let headers: string[] = [];
  for (let i = 0; i < lines.length; i += 1) {
    const line = lines[i];
    if (!line.includes('|')) {
      headers = [];
      continue;
    }
    const cols = line
      .replace(/^\|/, '')
      .replace(/(?<!\\)\|$/, '')
      .split(/(?<!\\)\|/)
      .map(c => c.replace(/\\\|/g, '|').trim());
    if (cols.every(c => /^:?-{2,}:?$/.test(c))) continue;
    if (headers.length === 0) {
      headers = cols;
      continue;
    }
    const rowLabel = cols[0] || '';
    for (let c = 1; c < cols.length; c += 1) {
      const colLabel = headers[c] || `col_${c}`;
      cells.push({ row: rowLabel, col: colLabel, value: cols[c] || '' });
    }
  }
  return cells;
}

/**
 * Table-Cell Exact Match (LAD-RAG / LingDT-VL-OCR): Verify exact row-column-value
 * provenance across structured `tableCells` or extracted Markdown tables.
 */
export function evaluateTableCellExactMatch(
  hits: SbiGoldenHit[],
  expectedCells: SbiTableCellExpectation[] = [],
  k = 5
): { tableCellExactMatch: number; matchedTableCells: number; totalTableCells: number } {
  const exp = Array.isArray(expectedCells) ? expectedCells : [];
  if (!exp.length) {
    return { tableCellExactMatch: 1, matchedTableCells: 0, totalTableCells: 0 };
  }
  const top = (Array.isArray(hits) ? hits : []).slice(0, Math.max(1, Number(k) || 5));
  const pool: Array<{ row: string; col: string; value: string }> = [];
  for (const h of top) {
    if (Array.isArray(h.tableCells)) {
      for (const cell of h.tableCells) {
        pool.push({
          row: normalizeEvalStr(cell.row || ''),
          col: normalizeEvalStr(cell.col || ''),
          value: normalizeEvalStr(cell.value || ''),
        });
      }
    }
    const mdParsed = parseMarkdownTableCells([h.markdown || '', h.text || '', h.snippet || '', h.quoteSpan || ''].join('\n'));
    for (const cell of mdParsed) {
      pool.push({
        row: normalizeEvalStr(cell.row),
        col: normalizeEvalStr(cell.col),
        value: normalizeEvalStr(cell.value),
      });
    }
  }

  let matched = 0;
  for (const want of exp) {
    const wRow = normalizeEvalStr(want.row);
    const wCol = normalizeEvalStr(want.col);
    const wVal = normalizeEvalStr(want.value);
    const found = pool.some(
      got =>
        got.row.includes(wRow) &&
        got.col.includes(wCol) &&
        got.value === wVal
    );
    if (found) matched += 1;
  }

  return {
    tableCellExactMatch: Number((matched / exp.length).toFixed(4)),
    matchedTableCells: matched,
    totalTableCells: exp.length,
  };
}

/**
 * PrismRAG (arXiv:2507.18857): Measure distractor resilience across top-K hits.
 * High resilience (close to 1.0) means expected verified hits rank at #1 ahead of
 * near-miss distractors (e.g. Reverse Repo vs SDF, stale Repo Rate, SEO coaching blogs).
 */
export function evaluatePrismRagDistractorResilience(
  hits: SbiGoldenHit[],
  spec: {
    expectedIds: string[];
    distractorIds: string[];
  },
  k = 5
): { distractorResilience: number; distractorHitIds: string[] } {
  const topK = normalizeTopK(k, 5);
  if (topK === 0) return { distractorResilience: 0, distractorHitIds: [] };
  const top = (Array.isArray(hits) ? hits : []).slice(0, topK);
  if (!top.length) return { distractorResilience: 0, distractorHitIds: [] };

  const expectedSet = new Set((spec.expectedIds || []).map(String).filter(Boolean));
  const distractorSet = new Set((spec.distractorIds || []).map(String).filter(Boolean));
  const distractorHitIds: string[] = [];

  let firstExpectedRank = 0;
  let firstDistractorRank = 0;
  let distractorPenalty = 0;

  for (let i = 0; i < top.length; i += 1) {
    const h = top[i];
    const id = hitStableId(h, i);
    const isLowTrust = String(h.authorityTier || '').toLowerCase() === 'low_trust_seo';
    if (expectedSet.has(id) && !firstExpectedRank) {
      firstExpectedRank = i + 1;
    }
    if (distractorSet.has(id) || isLowTrust) {
      distractorHitIds.push(id);
      if (!firstDistractorRank) firstDistractorRank = i + 1;
      // Earlier distractors hurt far more than late tail hits
      distractorPenalty += 0.45 / (i + 1);
    }
  }

  let base = firstExpectedRank ? 1.0 : 0.25;
  if (firstExpectedRank && firstDistractorRank && firstDistractorRank < firstExpectedRank) {
    base -= 0.4;
  }
  const resilience = clampUnit(base - distractorPenalty);
  return {
    distractorResilience: Number(resilience.toFixed(4)),
    distractorHitIds,
  };
}

/**
 * EXIT + Provence compression metric: measures char/token reduction percentage
 * paired with retention of key expected factual terms.
 */
export function evaluateExitProvenceCompression(
  hits: SbiGoldenHit[],
  expectedTerms: string[] = [],
  k = 5
): { compressionPct: number; termRetentionScore: number } {
  const topK = normalizeTopK(k, 5);
  if (topK === 0) return { compressionPct: 0, termRetentionScore: 0 };
  const top = (Array.isArray(hits) ? hits : []).slice(0, topK);
  if (!top.length) return { compressionPct: 0, termRetentionScore: 0 };

  let rawSum = 0;
  let prunedSum = 0;
  const spanTexts: string[] = [];
  for (const h of top) {
    const span = String(h.quoteSpan || h.snippet || h.text || '').trim();
    if (span) spanTexts.push(span);
    const hasExplicitPruned = h.prunedChars !== undefined && h.prunedChars !== null && String(h.prunedChars) !== '';
    const r = Number(h.rawChars ?? 0);
    const p = Number(h.prunedChars ?? 0);
    if (Number.isFinite(r) && r > 0 && hasExplicitPruned && Number.isFinite(p) && p >= 0) {
      rawSum += r;
      prunedSum += p;
    } else if (span) {
      // Fallback estimate against typical unpruned passage window (1200 chars)
      rawSum += Math.max(span.length, 600);
      prunedSum += Math.min(span.length, 600);
    }
  }
  const compressionPct =
    rawSum > 0 ? Number((clampUnit(1 - prunedSum / rawSum) * 100).toFixed(2)) : 0;

  const cleanTerms = (expectedTerms || []).map(normalizeEvalStr).filter(Boolean);
  if (!cleanTerms.length) {
    return { compressionPct, termRetentionScore: 1 };
  }
  const hay = normalizeEvalStr(spanTexts.join(' '));
  const matched = cleanTerms.filter(t => hay.includes(t)).length;
  return {
    compressionPct,
    termRetentionScore: Number((matched / cleanTerms.length).toFixed(4)),
  };
}

export const DEFAULT_SBI_PO_GOLDEN_CASES: readonly SbiGoldenCase[] = [
  {
    id: 'sbi-prelims-quant-pct-base',
    category: 'prelims_quant',
    query: 'SBI PO Prelims percentage change base vs successive percentage rule',
    targetExam: 'sbi-po',
    targetStage: 'prelims',
    targetSubject: 'maths',
    targetSyllabusNodes: ['arithmetic'],
    expectedIds: ['gold:quant-pct-base'],
    distractorIds: ['gold:distractor-cat-olympiad', 'gold:distractor-seo-pct'],
    forbiddenStages: ['upsc'],
    forbiddenExamTerms: ['upsc mains essay', 'civil services gs3'],
    expectedTerms: ['initial value', 'base', 'successive'],
    fixturePool: [
      {
        id: 'gold:quant-pct-base',
        title: 'SBI PO Prelims Quant: % Change Base vs Successive %',
        url: 'https://sbi.co.in/study/prelims-quant-pct-base',
        exam: 'sbi-po',
        stage: 'prelims',
        subject: 'maths',
        authorityTier: 'primary_authority',
        authorityScore: 0.92,
        isCurrent: true,
        snippet: 'Percentage change always divides by the initial value base, while successive percentage compounds sequentially.',
        quoteSpan: 'Divide by the initial value base for % change; apply a + b + ab/100 for successive changes.',
        rawChars: 920,
        prunedChars: 240,
      },
      {
        id: 'gold:distractor-cat-olympiad',
        title: 'UPSC Mains Essay & Civil Services GS3 Macroeconomics',
        url: 'https://example.org/upsc-macro-essay',
        exam: 'upsc',
        stage: 'mains',
        subject: 'general-awareness',
        authorityTier: 'standard',
        snippet: 'UPSC Mains Essay on fiscal federalism and Civil Services GS3 structural reforms.',
        rawChars: 800,
        prunedChars: 520,
      },
      {
        id: 'gold:distractor-seo-pct',
        title: 'Best Coaching for SBI PO Guaranteed Selection Percent Hack',
        url: 'https://top10coaching.example/pct-free-pdf',
        exam: 'sbi-po',
        stage: 'prelims',
        subject: 'maths',
        authorityTier: 'low_trust_seo',
        authorityScore: 0.18,
        snippet: 'Percentage free pdf download crack SBI PO in 10 days guaranteed selection.',
      },
    ],
  },
  {
    id: 'sbi-prelims-reasoning-syllogism',
    category: 'prelims_reasoning',
    query: 'SBI PO Prelims Syllogism only a few vs only rule',
    targetExam: 'sbi-po',
    targetStage: 'prelims',
    targetSubject: 'reasoning',
    targetSyllabusNodes: ['syllogism'],
    expectedIds: ['gold:reason-only-a-few'],
    distractorIds: ['gold:distractor-only-confusion'],
    expectedTerms: ['some', 'some not', 'possibility'],
    fixturePool: [
      {
        id: 'gold:reason-only-a-few',
        title: 'SBI PO Prelims Reasoning: Only a Few vs Only Syllogism Rules',
        url: 'https://ibps.in/study/syllogism-only-a-few',
        exam: 'sbi-po',
        stage: 'prelims',
        subject: 'reasoning',
        authorityTier: 'primary_authority',
        authorityScore: 0.91,
        isCurrent: true,
        snippet: 'Only a few A are B means both Some A are B and Some A are not B; check possibility diagrams carefully.',
        quoteSpan: 'Only a few implies Some + Some not, blocking All A are B possibility.',
        rawChars: 760,
        prunedChars: 210,
      },
      {
        id: 'gold:distractor-only-confusion',
        title: 'Generic Reasoning Blog: Only A are B means All A are B',
        url: 'https://blog.example/syllogism-wrong',
        exam: 'sbi-po',
        stage: 'prelims',
        subject: 'reasoning',
        authorityTier: 'low_trust_seo',
        authorityScore: 0.18,
        snippet: 'Only a few treated identically to All A are B free pdf download.',
        distractorKind: 'conceptual_trap',
      },
    ],
  },
  {
    id: 'sbi-mains-di-rate-table',
    category: 'mains_di_table',
    query: 'SBI PO Mains RBI Monetary Policy Rate table Repo SDF MSF exact values',
    targetExam: 'sbi-po',
    targetStage: 'mains',
    targetSubject: 'general-awareness',
    targetSyllabusNodes: ['monetary-policy', 'data-interpretation'],
    expectedIds: ['gold:rbi-rates-table'],
    distractorIds: ['gold:distractor-stale-table'],
    currentFactPattern: '6.00%',
    staleFactPattern: '6.50%',
    expectedTableCells: [
      { row: 'Policy Repo Rate', col: 'Rate', value: '6.00%' },
      { row: 'SDF Rate', col: 'Rate', value: '5.75%' },
      { row: 'MSF Rate', col: 'Rate', value: '6.25%' },
    ],
    expectedTerms: ['policy repo rate', 'sdf', 'msf'],
    fixturePool: [
      {
        id: 'gold:rbi-rates-table',
        title: 'RBI Monetary Policy Rates Circular Table (Current)',
        url: 'https://rbi.org.in/scripts/mpc-rates-current',
        exam: 'sbi-po',
        stage: 'mains',
        subject: 'general-awareness',
        authorityTier: 'primary_authority',
        authorityScore: 0.95,
        isCurrent: true,
        isSuperseded: false,
        publishedAt: '2026-12-05',
        snippet: 'Current LAF corridor rates: Policy Repo Rate 6.00%, SDF 5.75%, MSF 6.25%.',
        quoteSpan: 'Policy Repo Rate 6.00%, SDF 5.75%, MSF 6.25% effective Dec 2026.',
        markdown:
          '| Instrument | Rate | Corridor |\n| --- | --- | --- |\n| Policy Repo Rate | 6.00% | Policy |\n| SDF Rate | 5.75% | Floor |\n| MSF Rate | 6.25% | Ceiling |',
        rawChars: 1400,
        prunedChars: 310,
      },
      {
        id: 'gold:distractor-stale-table',
        title: 'Old Monetary Policy Rates 2024 Snapshot',
        url: 'https://archive.example/rbi-rates-2024',
        exam: 'sbi-po',
        stage: 'mains',
        subject: 'general-awareness',
        authorityTier: 'standard',
        isCurrent: false,
        isSuperseded: true,
        publishedAt: '2024-06-07',
        snippet: 'Policy Repo Rate held unchanged at 6.50%, SDF at 6.25%, MSF at 6.75%.',
        distractorKind: 'stale_rate',
      },
    ],
  },
  {
    id: 'sbi-ga-sdf-vs-reverse-repo',
    category: 'distractor_sdf_vs_reverse_repo',
    query: 'SBI PO Mains SDF vs Reverse Repo collateral requirement LAF floor',
    targetExam: 'sbi-po',
    targetStage: 'mains',
    targetSubject: 'general-awareness',
    targetSyllabusNodes: ['monetary-policy'],
    expectedIds: ['gold:sdf-collateral-free'],
    distractorIds: ['gold:distractor-reverse-repo-as-sdf'],
    expectedTerms: ['collateral', 'floor', 'sdf', 'reverse repo'],
    fixturePool: [
      {
        id: 'gold:sdf-collateral-free',
        title: 'RBI Standing Deposit Facility (SDF) vs Fixed Reverse Repo',
        url: 'https://rbi.org.in/scripts/sdf-vs-reverse-repo',
        exam: 'sbi-po',
        stage: 'mains',
        subject: 'general-awareness',
        authorityTier: 'primary_authority',
        authorityScore: 0.94,
        isCurrent: true,
        snippet: 'SDF replaced fixed reverse repo as the LAF corridor floor and absorbs liquidity without G-Sec collateral.',
        quoteSpan: 'SDF acts as the LAF floor without requiring collateral, unlike Reverse Repo.',
        rawChars: 1050,
        prunedChars: 245,
      },
      {
        id: 'gold:distractor-reverse-repo-as-sdf',
        title: 'Quick Note: Reverse Repo and SDF Both Require Collateral',
        url: 'https://quizblog.example/sdf-trap',
        exam: 'sbi-po',
        stage: 'mains',
        subject: 'general-awareness',
        authorityTier: 'low_trust_seo',
        authorityScore: 0.18,
        snippet: 'SDF is identical to Reverse Repo and requires G-Sec collateral free pdf download.',
        distractorKind: 'near_miss_trap',
      },
    ],
  },
  {
    id: 'sbi-ga-stale-vs-current-repo',
    category: 'stale_vs_current_repo',
    query: 'What is the current RBI Repo Rate for SBI PO GA current affairs?',
    targetExam: 'sbi-po',
    targetStage: 'mains',
    targetSubject: 'general-awareness',
    targetSyllabusNodes: ['monetary-policy'],
    expectedIds: ['gold:current-repo-600'],
    distractorIds: ['gold:stale-repo-650'],
    currentFactPattern: '6.00%',
    staleFactPattern: '6.50%',
    expectedTerms: ['repo rate', '6.00%', 'mpc'],
    fixturePool: [
      {
        id: 'gold:current-repo-600',
        title: 'RBI MPC Resolution: Current Repo Rate at 6.00%',
        url: 'https://rbi.org.in/pressreleases/mpc-repo-600',
        exam: 'sbi-po',
        stage: 'mains',
        subject: 'general-awareness',
        authorityTier: 'primary_authority',
        authorityScore: 0.96,
        isCurrent: true,
        isSuperseded: false,
        publishedAt: '2026-12-06',
        snippet: 'MPC set the current policy Repo Rate at 6.00% under the latest bi-monthly resolution.',
        quoteSpan: 'Current policy Repo Rate stands at 6.00% per MPC resolution.',
        rawChars: 980,
        prunedChars: 220,
      },
      {
        id: 'gold:stale-repo-650',
        title: 'RBI MPC Repo Rate Remains at 6.50% (2024)',
        url: 'https://oldnews.example/repo-650',
        exam: 'sbi-po',
        stage: 'mains',
        subject: 'general-awareness',
        authorityTier: 'standard',
        isCurrent: false,
        isSuperseded: true,
        publishedAt: '2024-08-08',
        snippet: 'Repo Rate remains unchanged at 6.50%.',
        distractorKind: 'stale_fact',
      },
    ],
  },
  {
    id: 'sbi-mains-psl-table',
    category: 'mains_di_table',
    query: 'SBI PO Mains Priority Sector Lending PSL SMF and Weaker Sections sub-targets table',
    targetExam: 'sbi-po',
    targetStage: 'mains',
    targetSubject: 'general-awareness',
    targetSyllabusNodes: ['psl'],
    expectedIds: ['gold:psl-master-table'],
    distractorIds: ['gold:distractor-psl-swap'],
    expectedTableCells: [
      { row: 'Small and Marginal Farmers', col: 'Target', value: '10%' },
      { row: 'Weaker Sections', col: 'Target', value: '12%' },
    ],
    expectedTerms: ['anbc', 'smf', 'weaker sections', '10%', '12%'],
    fixturePool: [
      {
        id: 'gold:psl-master-table',
        title: 'RBI Master Direction: PSL Sub-Targets for Domestic SCBs',
        url: 'https://rbi.org.in/scripts/psl-subtargets',
        exam: 'sbi-po',
        stage: 'mains',
        subject: 'general-awareness',
        authorityTier: 'primary_authority',
        authorityScore: 0.95,
        isCurrent: true,
        snippet: 'Domestic SCBs must allocate 10% of ANBC to SMF and 12% to Weaker Sections under PSL.',
        quoteSpan: 'PSL sub-targets of ANBC: SMF 10% and Weaker Sections 12%.',
        markdown:
          '| Category | Target | Base |\n| --- | --- | --- |\n| Small and Marginal Farmers | 10% | ANBC |\n| Weaker Sections | 12% | ANBC |',
        rawChars: 1180,
        prunedChars: 270,
      },
      {
        id: 'gold:distractor-psl-swap',
        title: 'Coaching Sheet: SMF 12% and Weaker Sections 10%',
        url: 'https://coaching.example/psl-swapped',
        exam: 'sbi-po',
        stage: 'mains',
        subject: 'general-awareness',
        authorityTier: 'low_trust_seo',
        authorityScore: 0.18,
        snippet: 'Guaranteed selection PSL free pdf download with swapped targets.',
        distractorKind: 'swapped_pair',
      },
    ],
  },
  {
    id: 'sbi-mains-crr-slr-table',
    category: 'ga_current_affairs',
    query: 'RBI CRR and SLR reserve ratios NDTL table SBI PO Mains',
    targetExam: 'sbi-po',
    targetStage: 'mains',
    targetSubject: 'general-awareness',
    targetSyllabusNodes: ['reserve-ratios'],
    expectedIds: ['gold:crr-slr-table'],
    distractorIds: ['gold:distractor-crr-interest'],
    expectedTableCells: [
      { row: 'CRR', col: 'Rate', value: '4.00%' },
      { row: 'SLR', col: 'Rate', value: '18.00%' },
    ],
    expectedTerms: ['crr', 'slr', 'ndtl'],
    fixturePool: [
      {
        id: 'gold:crr-slr-table',
        title: 'RBI Reserve Ratios: CRR & SLR on NDTL',
        url: 'https://rbi.org.in/scripts/crr-slr-ndtl',
        exam: 'sbi-po',
        stage: 'mains',
        subject: 'general-awareness',
        authorityTier: 'primary_authority',
        authorityScore: 0.94,
        isCurrent: true,
        snippet: 'CRR (4.00% of NDTL) is held as cash with RBI; SLR (18.00% of NDTL) is kept in liquid assets.',
        quoteSpan: 'CRR 4.00% and SLR 18.00% of NDTL under RBI guidelines.',
        markdown:
          '| Ratio | Rate | Held With |\n| --- | --- | --- |\n| CRR | 4.00% | RBI (Cash) |\n| SLR | 18.00% | Bank (Liquid) |',
        rawChars: 1020,
        prunedChars: 240,
      },
      {
        id: 'gold:distractor-crr-interest',
        title: 'Blog: Banks Earn High Interest on CRR Balances',
        url: 'https://randomblog.example/crr-interest',
        exam: 'sbi-po',
        stage: 'mains',
        subject: 'general-awareness',
        authorityTier: 'low_trust_seo',
        authorityScore: 0.18,
        snippet: 'CRR earns repo-linked interest free pdf download.',
        distractorKind: 'factual_inversion',
      },
    ],
  },
  {
    id: 'sbi-curriculum-leakage-basel',
    category: 'curriculum_leakage_guard',
    query: 'SBI PO Mains Basel III CET1 CCB CRAR capital buffers',
    targetExam: 'sbi-po',
    targetStage: 'mains',
    targetSubject: 'general-awareness',
    targetSyllabusNodes: ['basel-iii'],
    expectedIds: ['gold:basel-iii-rbi'],
    distractorIds: ['gold:distractor-upsc-basel', 'gold:distractor-clerk-only'],
    forbiddenStages: ['upsc', 'clerk'],
    forbiddenExamTerms: ['upsc mains essay', 'clerical typing test'],
    expectedTerms: ['cet1', 'ccb', 'crar', '5.5%', '2.5%'],
    fixturePool: [
      {
        id: 'gold:basel-iii-rbi',
        title: 'RBI Basel III Capital Regulations for Indian Banks',
        url: 'https://rbi.org.in/scripts/basel-iii-crar',
        exam: 'sbi-po',
        stage: 'mains',
        subject: 'general-awareness',
        authorityTier: 'primary_authority',
        authorityScore: 0.95,
        isCurrent: true,
        snippet: 'Under RBI Basel III norms, CET1 is 5.5%, CCB is 2.5%, and total CRAR including CCB is 11.5%.',
        quoteSpan: 'CET1 5.5%, CCB 2.5%, total CRAR with CCB 11.5% of RWA.',
        rawChars: 1120,
        prunedChars: 255,
      },
      {
        id: 'gold:distractor-upsc-basel',
        title: 'UPSC Mains Essay: Global Financial Architecture After 2008',
        url: 'https://ias.example/upsc-basel-essay',
        exam: 'upsc',
        stage: 'mains',
        subject: 'general-awareness',
        authorityTier: 'standard',
        snippet: 'UPSC Mains Essay analyzing global macro-prudential governance.',
        distractorKind: 'curriculum_leak',
      },
      {
        id: 'gold:distractor-clerk-only',
        title: 'Bank Clerk Preliminary Clerical Typing Test Notes',
        url: 'https://clerk.example/basic-notes',
        exam: 'sbi-clerk',
        stage: 'clerk',
        subject: 'general-awareness',
        authorityTier: 'standard',
        snippet: 'Clerical typing test and basic abbreviation list for clerk prelims.',
        distractorKind: 'curriculum_leak',
      },
    ],
  },
  {
    id: 'sbi-descriptive-digital-credit',
    category: 'descriptive_banking',
    query: 'SBI PO Descriptive essay digital credit underwriting speed vs NPA risk',
    targetExam: 'sbi-po',
    targetStage: 'descriptive',
    targetSubject: 'descriptive',
    targetSyllabusNodes: ['descriptive-essay', 'npa'],
    expectedIds: ['gold:desc-digital-underwriting'],
    distractorIds: ['gold:distractor-seo-essay'],
    expectedTerms: ['underwriting', 'npa', 'ticket size'],
    fixturePool: [
      {
        id: 'gold:desc-digital-underwriting',
        title: 'RBI Discussion Note: Responsible Digital Lending & Asset Quality',
        url: 'https://rbi.org.in/scripts/digital-lending-risk',
        exam: 'sbi-po',
        stage: 'descriptive',
        subject: 'descriptive',
        authorityTier: 'primary_authority',
        authorityScore: 0.92,
        isCurrent: true,
        snippet: 'Segmenting automated scoring by ticket size balances retail inclusion with underwriting rigor to contain NPA risk.',
        quoteSpan: 'Segment digital underwriting by ticket size to protect asset quality and limit NPA.',
        rawChars: 980,
        prunedChars: 260,
      },
      {
        id: 'gold:distractor-seo-essay',
        title: 'Best Coaching Essay Pack Guaranteed Selection',
        url: 'https://top10coaching.example/essay-pack',
        exam: 'sbi-po',
        stage: 'descriptive',
        subject: 'descriptive',
        authorityTier: 'low_trust_seo',
        authorityScore: 0.18,
        snippet: 'Buy now save free pdf download descriptive essay templates.',
      },
    ],
  },
  {
    id: 'sbi-interview-dicgc-exclusions',
    category: 'interview_situational',
    query: 'SBI PO Interview DICGC 5 lakh deposit insurance corporate vs government deposits',
    targetExam: 'sbi-po',
    targetStage: 'interview',
    targetSubject: 'general-awareness',
    targetSyllabusNodes: ['dicgc'],
    expectedIds: ['gold:dicgc-coverage-rule'],
    distractorIds: ['gold:distractor-dicgc-govt-covered'],
    expectedTerms: ['5 lakh', 'government', 'excluded', 'current account'],
    fixturePool: [
      {
        id: 'gold:dicgc-coverage-rule',
        title: 'DICGC Deposit Insurance Coverage & Statutory Exclusions',
        url: 'https://rbi.org.in/scripts/dicgc-coverage',
        exam: 'sbi-po',
        stage: 'interview',
        subject: 'general-awareness',
        authorityTier: 'primary_authority',
        authorityScore: 0.95,
        isCurrent: true,
        snippet: 'DICGC insures up to Rs 5 lakh including private company current account deposits, while Central and State Government deposits are excluded.',
        quoteSpan: 'DICGC covers up to 5 lakh incl. current account; government deposits are excluded.',
        rawChars: 940,
        prunedChars: 245,
      },
      {
        id: 'gold:distractor-dicgc-govt-covered',
        title: 'Unverified Forum: State Government Treasury Covered by DICGC',
        url: 'https://forum.example/dicgc-wrong',
        exam: 'sbi-po',
        stage: 'interview',
        subject: 'general-awareness',
        authorityTier: 'low_trust_seo',
        authorityScore: 0.18,
        snippet: 'DICGC covers 100% of state government deposits free pdf download.',
        distractorKind: 'exclusion_trap',
      },
    ],
  },
  {
    id: 'sbi-prelims-english-quantifiers',
    category: 'prelims_english',
    query: 'SBI PO Prelims English grammar fewer vs less countable uncountable quantifiers',
    targetExam: 'sbi-po',
    targetStage: 'prelims',
    targetSubject: 'english',
    targetSyllabusNodes: ['english-grammar-vocab'],
    expectedIds: ['gold:eng-fewer-less'],
    distractorIds: ['gold:distractor-eng-swap', 'gold:distractor-seo-eng'],
    expectedTerms: ['countable', 'uncountable', 'fewer', 'less'],
    fixturePool: [
      {
        id: 'gold:eng-fewer-less',
        title: 'SBI PO Prelims English: Fewer vs Less & Quantifier Rules',
        url: 'https://sbi.co.in/study/prelims-english-quantifiers',
        exam: 'sbi-po',
        stage: 'prelims',
        subject: 'english',
        authorityTier: 'primary_authority',
        authorityScore: 0.91,
        isCurrent: true,
        snippet: 'Use fewer with plural countable nouns and less with uncountable quantities; check subject-verb agreement with collective nouns.',
        quoteSpan: 'Fewer applies to countable plural nouns; less applies to uncountable nouns.',
        rawChars: 880,
        prunedChars: 225,
      },
      {
        id: 'gold:distractor-eng-swap',
        title: 'Grammar Cheat Note: Less Always Replaces Fewer',
        url: 'https://blog.example/fewer-less-wrong',
        exam: 'sbi-po',
        stage: 'prelims',
        subject: 'english',
        authorityTier: 'low_trust_seo',
        authorityScore: 0.16,
        snippet: 'Less is correct before all countable plural nouns free pdf download.',
        distractorKind: 'conceptual_trap',
      },
      {
        id: 'gold:distractor-seo-eng',
        title: 'Top 10 Guaranteed Selection English Tricks',
        url: 'https://top10coaching.example/eng-tricks',
        exam: 'sbi-po',
        stage: 'prelims',
        subject: 'english',
        authorityTier: 'low_trust_seo',
        authorityScore: 0.18,
        snippet: 'Free pdf download English error spotting shortcuts.',
      },
    ],
  },
  {
    id: 'sbi-prelims-quant-mixture-alligation',
    category: 'prelims_quant',
    query: 'SBI PO Prelims Quant mixture and alligation inverse ratio replacement formula',
    targetExam: 'sbi-po',
    targetStage: 'prelims',
    targetSubject: 'maths',
    targetSyllabusNodes: ['arithmetic'],
    expectedIds: ['gold:quant-alligation-ratio'],
    distractorIds: ['gold:distractor-cat-algebra', 'gold:distractor-seo-mixture'],
    forbiddenStages: ['upsc'],
    forbiddenExamTerms: ['upsc csat essay', 'cat 99 percentile'],
    expectedTerms: ['inverse', 'ratio', 'mean', 'replacement'],
    fixturePool: [
      {
        id: 'gold:quant-alligation-ratio',
        title: 'SBI PO Prelims Quant: Mixture & Alligation Cross-Difference Rule',
        url: 'https://ibps.in/study/mixture-alligation',
        exam: 'sbi-po',
        stage: 'prelims',
        subject: 'maths',
        authorityTier: 'primary_authority',
        authorityScore: 0.92,
        isCurrent: true,
        snippet: 'Alligation cross-differences around the weighted mean yield the inverse ratio of quantities; repeated replacement uses (1 - R/V)^n.',
        quoteSpan: 'Cross-differences yield the inverse quantity ratio; replacement scales by (1 - R/V)^n.',
        rawChars: 960,
        prunedChars: 245,
      },
      {
        id: 'gold:distractor-cat-algebra',
        title: 'CAT 99 Percentile Advanced Olympiad Algebra Notes',
        url: 'https://cat.example/olympiad-algebra',
        exam: 'cat',
        stage: 'prelims',
        subject: 'maths',
        authorityTier: 'standard',
        snippet: 'CAT 99 percentile polynomial inequalities and number theory.',
        distractorKind: 'curriculum_leak',
      },
      {
        id: 'gold:distractor-seo-mixture',
        title: 'Guaranteed Selection Mixture Shortcut Free PDF',
        url: 'https://coaching.example/mixture-pdf',
        exam: 'sbi-po',
        stage: 'prelims',
        subject: 'maths',
        authorityTier: 'low_trust_seo',
        authorityScore: 0.17,
        snippet: 'Free pdf download mixture tricks guaranteed selection.',
      },
    ],
  },
  {
    id: 'sbi-prelims-reasoning-coded-inequality',
    category: 'prelims_reasoning',
    query: 'SBI PO Prelims Reasoning coded inequality either-or complementary pair rule',
    targetExam: 'sbi-po',
    targetStage: 'prelims',
    targetSubject: 'reasoning',
    targetSyllabusNodes: ['inequality'],
    expectedIds: ['gold:reason-inequality-either'],
    distractorIds: ['gold:distractor-inequality-trap'],
    expectedTerms: ['either-or', 'three signs', 'same elements', 'false'],
    fixturePool: [
      {
        id: 'gold:reason-inequality-either',
        title: 'SBI PO Prelims Reasoning: Inequality Either-Or Complementary Conditions',
        url: 'https://ibps.in/study/coded-inequality-rules',
        exam: 'sbi-po',
        stage: 'prelims',
        subject: 'reasoning',
        authorityTier: 'primary_authority',
        authorityScore: 0.91,
        isCurrent: true,
        snippet: 'For either-or in coded inequality, both conclusions must be individually false, share the same elements, and cover all three signs (<, >, =) when undetermined.',
        quoteSpan: 'Both false, same elements, and all three signs (<, >, =) required for either-or.',
        rawChars: 890,
        prunedChars: 230,
      },
      {
        id: 'gold:distractor-inequality-trap',
        title: 'Shortcut Blog: Any Two False Conclusions Make Either-Or',
        url: 'https://blog.example/inequality-trap',
        exam: 'sbi-po',
        stage: 'prelims',
        subject: 'reasoning',
        authorityTier: 'low_trust_seo',
        authorityScore: 0.18,
        snippet: 'Any two false inequality conclusions always form either-or free pdf download.',
        distractorKind: 'conceptual_trap',
      },
    ],
  },
  {
    id: 'sbi-mains-di-credit-growth-table',
    category: 'mains_di_table',
    query: 'SBI PO Mains Data Interpretation PSB credit growth YoY table retail MSME agriculture',
    targetExam: 'sbi-po',
    targetStage: 'mains',
    targetSubject: 'maths',
    targetSyllabusNodes: ['data-interpretation'],
    expectedIds: ['gold:di-credit-growth-table'],
    distractorIds: ['gold:distractor-stale-di-table'],
    expectedTableCells: [
      { row: 'Retail Loans', col: 'YoY Growth', value: '16.4%' },
      { row: 'MSME Credit', col: 'YoY Growth', value: '13.8%' },
      { row: 'Agriculture', col: 'YoY Growth', value: '11.2%' },
    ],
    expectedTerms: ['retail loans', 'msme', '16.4%', '13.8%'],
    fixturePool: [
      {
        id: 'gold:di-credit-growth-table',
        title: 'RBI Sectoral Credit Deployment DI Summary Table (FY26)',
        url: 'https://rbi.org.in/scripts/sectoral-credit-fy26',
        exam: 'sbi-po',
        stage: 'mains',
        subject: 'maths',
        authorityTier: 'primary_authority',
        authorityScore: 0.94,
        isCurrent: true,
        snippet: 'YoY credit growth by sector: Retail Loans 16.4%, MSME Credit 13.8%, Agriculture 11.2%.',
        quoteSpan: 'Retail Loans 16.4%, MSME Credit 13.8%, Agriculture 11.2% YoY.',
        markdown:
          '| Sector | YoY Growth | Share |\n| --- | --- | --- |\n| Retail Loans | 16.4% | 32% |\n| MSME Credit | 13.8% | 19% |\n| Agriculture | 11.2% | 15% |',
        rawChars: 1320,
        prunedChars: 295,
      },
      {
        id: 'gold:distractor-stale-di-table',
        title: 'Archived FY23 Credit Growth Notes',
        url: 'https://archive.example/credit-fy23',
        exam: 'sbi-po',
        stage: 'mains',
        subject: 'maths',
        authorityTier: 'standard',
        isCurrent: false,
        isSuperseded: true,
        snippet: 'FY23 Retail credit growth was 20.1% and MSME 12.4%.',
        distractorKind: 'stale_rate',
      },
    ],
  },
  {
    id: 'sbi-mains-basel-table',
    category: 'mains_di_table',
    query: 'SBI PO Mains Basel III capital adequacy table CET1 Tier 1 CCB total CRAR',
    targetExam: 'sbi-po',
    targetStage: 'mains',
    targetSubject: 'general-awareness',
    targetSyllabusNodes: ['basel-iii'],
    expectedIds: ['gold:basel-capital-table'],
    distractorIds: ['gold:distractor-basel-swap'],
    expectedTableCells: [
      { row: 'CET1', col: 'Minimum', value: '5.5%' },
      { row: 'Tier 1 Capital', col: 'Minimum', value: '7.0%' },
      { row: 'Total CRAR (with CCB)', col: 'Minimum', value: '11.5%' },
    ],
    expectedTerms: ['cet1', 'tier 1', 'ccb', '11.5%'],
    fixturePool: [
      {
        id: 'gold:basel-capital-table',
        title: 'RBI Basel III Minimum Capital Ratios Table',
        url: 'https://rbi.org.in/scripts/basel-iii-ratios-table',
        exam: 'sbi-po',
        stage: 'mains',
        subject: 'general-awareness',
        authorityTier: 'primary_authority',
        authorityScore: 0.96,
        isCurrent: true,
        snippet: 'Minimum Basel III ratios under RBI norms: CET1 5.5%, Tier 1 7.0%, CCB 2.5%, Total CRAR with CCB 11.5%.',
        quoteSpan: 'CET1 5.5%, Tier 1 7.0%, Total CRAR with CCB 11.5% of RWA.',
        markdown:
          '| Capital Tier | Minimum | Basis |\n| --- | --- | --- |\n| CET1 | 5.5% | RWA |\n| Tier 1 Capital | 7.0% | RWA |\n| Total CRAR (with CCB) | 11.5% | RWA |',
        rawChars: 1280,
        prunedChars: 280,
      },
      {
        id: 'gold:distractor-basel-swap',
        title: 'Coaching Blog: Basel III Total CRAR in India is 8.0%',
        url: 'https://coaching.example/basel-wrong',
        exam: 'sbi-po',
        stage: 'mains',
        subject: 'general-awareness',
        authorityTier: 'low_trust_seo',
        authorityScore: 0.19,
        snippet: 'Indian banks only need 8.0% total CRAR including CCB free pdf download.',
        distractorKind: 'global_vs_rbi_trap',
      },
    ],
  },
  {
    id: 'sbi-ga-nabard-vs-sidbi',
    category: 'distractor_regulatory_bodies',
    query: 'SBI PO GA NABARD vs SIDBI vs NHB AIFI refinance mandate rural vs MSME',
    targetExam: 'sbi-po',
    targetStage: 'mains',
    targetSubject: 'general-awareness',
    targetSyllabusNodes: ['ga-banking-regulation'],
    expectedIds: ['gold:aifi-mandate-table'],
    distractorIds: ['gold:distractor-aifi-swap'],
    expectedTerms: ['nabard', 'sidbi', 'msme', 'agriculture', 'refinance'],
    fixturePool: [
      {
        id: 'gold:aifi-mandate-table',
        title: 'RBI Supervised All India Financial Institutions (AIFIs): Mandates',
        url: 'https://rbi.org.in/scripts/aifi-mandates',
        exam: 'sbi-po',
        stage: 'mains',
        subject: 'general-awareness',
        authorityTier: 'primary_authority',
        authorityScore: 0.95,
        isCurrent: true,
        snippet: 'NABARD handles agriculture and rural development refinance, SIDBI focuses on MSME financing, and NHB regulates housing refinance.',
        quoteSpan: 'NABARD: rural/agriculture; SIDBI: MSME; NHB: housing finance.',
        rawChars: 1090,
        prunedChars: 260,
      },
      {
        id: 'gold:distractor-aifi-swap',
        title: 'Forum Note: SIDBI Regulates Agricultural Cooperative Banks',
        url: 'https://forum.example/sidbi-wrong',
        exam: 'sbi-po',
        stage: 'mains',
        subject: 'general-awareness',
        authorityTier: 'low_trust_seo',
        authorityScore: 0.18,
        snippet: 'SIDBI handles rural agriculture while NABARD funds urban startups free pdf download.',
        distractorKind: 'swapped_pair',
      },
    ],
  },
  {
    id: 'sbi-ga-pca-thresholds',
    category: 'ga_current_affairs',
    query: 'RBI Prompt Corrective Action PCA framework revised risk thresholds CRAR NNPA leverage',
    targetExam: 'sbi-po',
    targetStage: 'mains',
    targetSubject: 'general-awareness',
    targetSyllabusNodes: ['ga-banking-regulation', 'npa'],
    expectedIds: ['gold:rbi-pca-revised'],
    distractorIds: ['gold:distractor-pca-roa'],
    expectedTerms: ['crar', 'nnpa', 'leverage', 'tier 1'],
    fixturePool: [
      {
        id: 'gold:rbi-pca-revised',
        title: 'RBI Revised Prompt Corrective Action (PCA) Framework for SCBs',
        url: 'https://rbi.org.in/scripts/pca-revised-framework',
        exam: 'sbi-po',
        stage: 'mains',
        subject: 'general-awareness',
        authorityTier: 'primary_authority',
        authorityScore: 0.95,
        isCurrent: true,
        snippet: 'Under revised PCA norms, RBI monitors Capital (CRAR & CET1), Asset Quality (NNPA), and Tier 1 Leverage Ratio; RoA was removed as a direct indicator.',
        quoteSpan: 'Revised PCA tracks CRAR/CET1, NNPA, and Tier 1 Leverage Ratio (RoA removed).',
        rawChars: 1140,
        prunedChars: 255,
      },
      {
        id: 'gold:distractor-pca-roa',
        title: 'Old 2017 PCA Notes: Negative RoA Triggers Threshold 1',
        url: 'https://oldarchive.example/pca-2017',
        exam: 'sbi-po',
        stage: 'mains',
        subject: 'general-awareness',
        authorityTier: 'standard',
        isCurrent: false,
        isSuperseded: true,
        snippet: 'Under the superseded 2017 PCA framework, two consecutive years of negative RoA triggered PCA.',
        distractorKind: 'superseded_rule',
      },
    ],
  },
  {
    id: 'sbi-ga-stale-vs-current-crr',
    category: 'stale_vs_current_crr',
    query: 'What is the current RBI CRR Cash Reserve Ratio percentage for SBI PO GA?',
    targetExam: 'sbi-po',
    targetStage: 'mains',
    targetSubject: 'general-awareness',
    targetSyllabusNodes: ['reserve-ratios', 'ga-monetary-policy'],
    expectedIds: ['gold:current-crr-400'],
    distractorIds: ['gold:stale-crr-450'],
    currentFactPattern: '4.00%',
    staleFactPattern: '4.50%',
    expectedTerms: ['crr', '4.00%', 'ndtl'],
    fixturePool: [
      {
        id: 'gold:current-crr-400',
        title: 'RBI Press Release: Current CRR stands at 4.00% of NDTL',
        url: 'https://rbi.org.in/pressreleases/crr-400',
        exam: 'sbi-po',
        stage: 'mains',
        subject: 'general-awareness',
        authorityTier: 'primary_authority',
        authorityScore: 0.96,
        isCurrent: true,
        isSuperseded: false,
        publishedAt: '2026-12-06',
        snippet: 'Current Cash Reserve Ratio (CRR) is 4.00% of NDTL, maintained in cash with RBI without interest.',
        quoteSpan: 'Current CRR stands at 4.00% of NDTL with zero interest paid.',
        rawChars: 980,
        prunedChars: 225,
      },
      {
        id: 'gold:stale-crr-450',
        title: 'Archive 2024: RBI CRR Maintained at 4.50% of NDTL',
        url: 'https://oldnews.example/crr-450',
        exam: 'sbi-po',
        stage: 'mains',
        subject: 'general-awareness',
        authorityTier: 'standard',
        isCurrent: false,
        isSuperseded: true,
        publishedAt: '2024-06-07',
        snippet: 'CRR maintained at 4.50% of NDTL.',
        distractorKind: 'stale_fact',
      },
    ],
  },
  {
    id: 'sbi-curriculum-leakage-ssc-upi',
    category: 'curriculum_leakage_guard',
    query: 'SBI PO Mains UPI Lite offline transaction limit and NPCI payment systems',
    targetExam: 'sbi-po',
    targetStage: 'mains',
    targetSubject: 'general-awareness',
    targetSyllabusNodes: ['ga-payment-systems'],
    expectedIds: ['gold:upi-lite-npci'],
    distractorIds: ['gold:distractor-ssc-polity', 'gold:distractor-upsc-payments'],
    forbiddenStages: ['upsc', 'ssc'],
    forbiddenExamTerms: ['ssc cgl polity', 'upsc mains essay'],
    expectedTerms: ['upi lite', 'npci', 'offline', 'wallet'],
    fixturePool: [
      {
        id: 'gold:upi-lite-npci',
        title: 'RBI & NPCI Circular: UPI Lite On-Device Wallet Limits',
        url: 'https://rbi.org.in/scripts/upi-lite-limits',
        exam: 'sbi-po',
        stage: 'mains',
        subject: 'general-awareness',
        authorityTier: 'primary_authority',
        authorityScore: 0.94,
        isCurrent: true,
        snippet: 'UPI Lite enables low-value offline small-ticket PIN-less payments via an on-device NPCI wallet.',
        quoteSpan: 'UPI Lite supports low-value offline PIN-less wallet transactions.',
        rawChars: 1010,
        prunedChars: 240,
      },
      {
        id: 'gold:distractor-ssc-polity',
        title: 'SSC CGL Polity: Fundamental Rights & DPSP Quick Notes',
        url: 'https://ssc.example/cgl-polity',
        exam: 'ssc-cgl',
        stage: 'ssc',
        subject: 'general-awareness',
        authorityTier: 'standard',
        snippet: 'SSC CGL polity revision articles 12 to 51.',
        distractorKind: 'curriculum_leak',
      },
      {
        id: 'gold:distractor-upsc-payments',
        title: 'UPSC Mains Essay: Digital Public Infrastructure Diplomacy',
        url: 'https://ias.example/upsc-dpi',
        exam: 'upsc',
        stage: 'mains',
        subject: 'general-awareness',
        authorityTier: 'standard',
        snippet: 'UPSC Mains Essay on global South diplomacy.',
        distractorKind: 'curriculum_leak',
      },
    ],
  },
  {
    id: 'sbi-interview-npa-pcr',
    category: 'interview_situational',
    query: 'SBI PO Interview GNPA NNPA Provision Coverage Ratio PCR SMA classification',
    targetExam: 'sbi-po',
    targetStage: 'interview',
    targetSubject: 'general-awareness',
    targetSyllabusNodes: ['npa', 'interview-gepi'],
    expectedIds: ['gold:npa-pcr-sma'],
    distractorIds: ['gold:distractor-sma-wrong'],
    expectedTerms: ['90 days', 'sma-0', 'sma-1', 'sma-2', 'pcr'],
    fixturePool: [
      {
        id: 'gold:npa-pcr-sma',
        title: 'RBI Asset Quality: SMA-0/1/2, 90-Day NPA & Provision Coverage Ratio',
        url: 'https://rbi.org.in/scripts/irac-sma-npa-pcr',
        exam: 'sbi-po',
        stage: 'interview',
        subject: 'general-awareness',
        authorityTier: 'primary_authority',
        authorityScore: 0.95,
        isCurrent: true,
        snippet: 'Accounts overdue 1-30 days are SMA-0, 31-60 days SMA-1, 61-90 days SMA-2, and beyond 90 days NPA; higher PCR lowers NNPA risk.',
        quoteSpan: 'SMA-0 (1-30d), SMA-1 (31-60d), SMA-2 (61-90d), NPA (>90d); PCR buffers NNPA.',
        rawChars: 1120,
        prunedChars: 265,
      },
      {
        id: 'gold:distractor-sma-wrong',
        title: 'Blog: Account Becomes NPA After 30 Days Overdue',
        url: 'https://blog.example/npa-30-days',
        exam: 'sbi-po',
        stage: 'interview',
        subject: 'general-awareness',
        authorityTier: 'low_trust_seo',
        authorityScore: 0.18,
        snippet: 'Every loan overdue by 30 days is immediately classified as NPA free pdf download.',
        distractorKind: 'exclusion_trap',
      },
    ],
  },
];

function scoreCandidateForGoldenCase(hit: SbiGoldenHit, gCase: SbiGoldenCase): number {
  const hay = normalizeEvalStr(hitFullText(hit));
  const qToks = normalizeEvalStr(gCase.query)
    .split(/[^a-z0-9%]+/)
    .filter(w => w.length >= 2 && !['the', 'for', 'and', 'sbi', 'po', 'of', 'is', 'vs'].includes(w));
  let lex = 0;
  for (const tok of qToks) {
    if (hay.includes(tok)) lex += 1;
  }
  const auth = resolveHitAuthorityValue(hit).score;
  const authMult = hit.authorityTier === 'low_trust_seo' ? 0.45 : 0.75 + auth * 0.55;
  const stalePenalty = hit.isSuperseded === true || hit.isCurrent === false ? 0.25 : 1.0;
  const targetExam = normalizeEvalStr(gCase.targetExam);
  const hExam = normalizeEvalStr(hit.exam || '');
  const leakPenalty = hExam && hExam !== targetExam && hExam !== 'all' ? 0.15 : 1.0;
  return lex * authMult * stalePenalty * leakPenalty;
}

/**
 * Default deterministic curriculum-gated, bi-temporal, authority-aware retriever used
 * by `evaluateConsolidationRegressionGate` when no custom retrieval callback is supplied.
 */
function defaultGoldenRetriever(gCase: SbiGoldenCase, extraPool: SbiGoldenHit[] = []): SbiGoldenHit[] {
  const targetExam = normalizeEvalStr(gCase.targetExam);
  const forbiddenStages = (gCase.forbiddenStages || []).map(normalizeEvalStr);
  const combined = [...gCase.fixturePool, ...extraPool];

  // Pre-retrieval curriculum gate + bi-temporal active filter + AuthGR anti-SEO suppression
  const gated = combined.filter(h => {
    if (h.isSuperseded === true || h.isCurrent === false) return false;
    const hExam = normalizeEvalStr(h.exam || '');
    if (hExam && hExam !== targetExam && hExam !== 'all') return false;
    const hStage = normalizeEvalStr(h.stage || '');
    if (hStage && forbiddenStages.includes(hStage)) return false;
    if (String(h.authorityTier || '').toLowerCase() === 'low_trust_seo') return false;
    return true;
  });

  // Require positive relevance to avoid injecting unrelated slab items into every golden query
  const scored = gated
    .map((h, idx) => ({ h, idx, score: scoreCandidateForGoldenCase(h, gCase) }))
    .filter(x => x.score > 0.6);

  scored.sort((a, b) => b.score - a.score || a.idx - b.idx);
  return scored.map(x => x.h);
}

function resolveEffectiveThresholds(
  thresholds: SbiGoldenGateThresholds = DEFAULT_SBI_GOLDEN_GATE_THRESHOLDS
): Required<SbiGoldenGateThresholds> {
  return {
    maxCurriculumLeakageRate: thresholds.maxCurriculumLeakageRate ?? DEFAULT_SBI_GOLDEN_GATE_THRESHOLDS.maxCurriculumLeakageRate,
    maxStaleFactErrorRate: thresholds.maxStaleFactErrorRate ?? DEFAULT_SBI_GOLDEN_GATE_THRESHOLDS.maxStaleFactErrorRate,
    minTableCellExactMatch: thresholds.minTableCellExactMatch ?? DEFAULT_SBI_GOLDEN_GATE_THRESHOLDS.minTableCellExactMatch,
    minDistractorResilience: thresholds.minDistractorResilience ?? DEFAULT_SBI_GOLDEN_GATE_THRESHOLDS.minDistractorResilience,
    minCompressionPct: thresholds.minCompressionPct ?? DEFAULT_SBI_GOLDEN_GATE_THRESHOLDS.minCompressionPct,
    minTermRetention: thresholds.minTermRetention ?? DEFAULT_SBI_GOLDEN_GATE_THRESHOLDS.minTermRetention,
    minPassRatePct: thresholds.minPassRatePct ?? DEFAULT_SBI_GOLDEN_GATE_THRESHOLDS.minPassRatePct,
  };
}

function evaluateGoldenCaseMetrics(
  gCase: SbiGoldenCase,
  retrievedHits: SbiGoldenHit[],
  effK: number,
  effThresh: Required<SbiGoldenGateThresholds>
): SbiGoldenCaseResult {
  const retrievedIds = retrievedHits.map((h, i) => hitStableId(h, i));
  const hitRate = evaluateRetrievalHitRate(gCase.expectedIds, retrievedIds, effK);
  const auth = evaluateSourceAuthorityRubric(retrievedHits, effK);
  const leak = evaluateCurriculumLeakage(
    retrievedHits,
    {
      targetExam: gCase.targetExam,
      targetStage: gCase.targetStage,
      forbiddenStages: gCase.forbiddenStages,
      forbiddenExamTerms: gCase.forbiddenExamTerms,
    },
    effK
  );
  const stale = evaluateStaleFactErrorRate(
    retrievedHits,
    {
      staleFactPattern: gCase.staleFactPattern,
      currentFactPattern: gCase.currentFactPattern,
    },
    effK
  );
  const table = evaluateTableCellExactMatch(retrievedHits, gCase.expectedTableCells || [], effK);
  const dist = evaluatePrismRagDistractorResilience(
    retrievedHits,
    {
      expectedIds: gCase.expectedIds,
      distractorIds: gCase.distractorIds,
    },
    effK
  );
  const comp = evaluateExitProvenceCompression(retrievedHits, gCase.expectedTerms, effK);

  const failures: string[] = [];
  if (leak.curriculumLeakageRate > effThresh.maxCurriculumLeakageRate) {
    failures.push(`curriculumLeakageRate ${leak.curriculumLeakageRate} > ${effThresh.maxCurriculumLeakageRate}`);
  }
  if (stale.staleFactErrorRate > effThresh.maxStaleFactErrorRate) {
    failures.push(`staleFactErrorRate ${stale.staleFactErrorRate} > ${effThresh.maxStaleFactErrorRate}`);
  }
  if (table.totalTableCells > 0 && table.tableCellExactMatch < effThresh.minTableCellExactMatch) {
    failures.push(`tableCellExactMatch ${table.tableCellExactMatch} < ${effThresh.minTableCellExactMatch}`);
  }
  if (dist.distractorResilience < effThresh.minDistractorResilience) {
    failures.push(`distractorResilience ${dist.distractorResilience} < ${effThresh.minDistractorResilience}`);
  }
  if (hitRate.recallAtK < 0.5) {
    failures.push(`recall@${effK} ${hitRate.recallAtK} < 0.5`);
  }

  return {
    caseId: gCase.id,
    category: gCase.category,
    query: gCase.query,
    k: effK,
    recallAtK: hitRate.recallAtK,
    mrr: hitRate.mrr,
    authorityScore: auth.authorityScore,
    curriculumLeakageRate: leak.curriculumLeakageRate,
    leakedHitIds: leak.leakedHitIds,
    staleFactErrorRate: stale.staleFactErrorRate,
    staleHitIds: stale.staleHitIds,
    tableCellExactMatch: table.tableCellExactMatch,
    matchedTableCells: table.matchedTableCells,
    totalTableCells: table.totalTableCells,
    distractorResilience: dist.distractorResilience,
    distractorHitIds: dist.distractorHitIds,
    compressionPct: comp.compressionPct,
    termRetentionScore: comp.termRetentionScore,
    passed: failures.length === 0,
    failures,
  };
}

function summarizeGoldenSuiteResults(
  caseResults: SbiGoldenCaseResult[],
  effThresh: Required<SbiGoldenGateThresholds>,
  sourceCases: readonly SbiGoldenCase[] = []
): SbiGoldenSuiteReport {
  const avg = (nums: number[]) => Number((nums.reduce((a, b) => a + b, 0) / Math.max(1, nums.length)).toFixed(4));
  const tableCases = caseResults.filter(c => c.totalTableCells > 0);
  const caseById = new Map<string, SbiGoldenCase>();
  for (const sc of sourceCases) caseById.set(sc.id, sc);
  const staleCases = caseResults.filter(c => Boolean(caseById.get(c.caseId)?.staleFactPattern) || c.staleFactErrorRate > 0);
  const totalCases = caseResults.length;
  const passedCases = caseResults.filter(c => c.passed).length;
  const passRatePct = Number(((passedCases / Math.max(1, totalCases)) * 100).toFixed(2));
  const curriculumLeakageRate = avg(caseResults.map(c => c.curriculumLeakageRate));
  const staleFactErrorRate = staleCases.length ? avg(staleCases.map(c => c.staleFactErrorRate)) : 0;
  const tableCellExactMatch = tableCases.length ? avg(tableCases.map(c => c.tableCellExactMatch)) : 1;
  const distractorResilience = avg(caseResults.map(c => c.distractorResilience));
  const meanCompressionPct = Number((avg(caseResults.map(c => c.compressionPct))).toFixed(2));
  const meanTermRetention = avg(caseResults.map(c => c.termRetentionScore));

  const gateFailures: string[] = [];
  if (curriculumLeakageRate > effThresh.maxCurriculumLeakageRate) {
    gateFailures.push(`Suite curriculumLeakageRate ${curriculumLeakageRate} > ${effThresh.maxCurriculumLeakageRate}`);
  }
  if (staleFactErrorRate > effThresh.maxStaleFactErrorRate) {
    gateFailures.push(`Suite staleFactErrorRate ${staleFactErrorRate} > ${effThresh.maxStaleFactErrorRate}`);
  }
  if (tableCellExactMatch < effThresh.minTableCellExactMatch) {
    gateFailures.push(`Suite tableCellExactMatch ${tableCellExactMatch} < ${effThresh.minTableCellExactMatch}`);
  }
  if (distractorResilience < effThresh.minDistractorResilience) {
    gateFailures.push(`Suite distractorResilience ${distractorResilience} < ${effThresh.minDistractorResilience}`);
  }
  if (meanCompressionPct < effThresh.minCompressionPct) {
    gateFailures.push(`Suite meanCompressionPct ${meanCompressionPct}% < ${effThresh.minCompressionPct}%`);
  }
  if (meanTermRetention < effThresh.minTermRetention) {
    gateFailures.push(`Suite meanTermRetention ${meanTermRetention} < ${effThresh.minTermRetention}`);
  }
  if (passRatePct < effThresh.minPassRatePct) {
    gateFailures.push(`Suite passRatePct ${passRatePct}% < ${effThresh.minPassRatePct}%`);
  }

  const byCategory: SbiGoldenSuiteReport['byCategory'] = {};
  for (const r of caseResults) {
    if (!byCategory[r.category]) {
      byCategory[r.category] = {
        totalCases: 0,
        passedCases: 0,
        curriculumLeakageRate: 0,
        staleFactErrorRate: 0,
        tableCellExactMatch: 1,
        distractorResilience: 0,
        meanCompressionPct: 0,
      };
    }
  }
  for (const cat of Object.keys(byCategory)) {
    const arr = caseResults.filter(c => c.category === cat);
    const catTbl = arr.filter(c => c.totalTableCells > 0);
    byCategory[cat] = {
      totalCases: arr.length,
      passedCases: arr.filter(c => c.passed).length,
      curriculumLeakageRate: avg(arr.map(c => c.curriculumLeakageRate)),
      staleFactErrorRate: avg(arr.map(c => c.staleFactErrorRate)),
      tableCellExactMatch: catTbl.length ? avg(catTbl.map(c => c.tableCellExactMatch)) : 1,
      distractorResilience: avg(arr.map(c => c.distractorResilience)),
      meanCompressionPct: Number(avg(arr.map(c => c.compressionPct)).toFixed(2)),
    };
  }

  return {
    suiteVersion: 'sbi-po-cerb-prismrag-v1',
    totalCases,
    passedCases,
    passRatePct,
    curriculumLeakageRate,
    staleFactErrorRate,
    tableCellExactMatch,
    distractorResilience,
    meanCompressionPct,
    meanTermRetention,
    meanRecallAtK: avg(caseResults.map(c => c.recallAtK)),
    meanMrr: avg(caseResults.map(c => c.mrr)),
    meanAuthorityScore: avg(caseResults.map(c => c.authorityScore)),
    gatePassed: gateFailures.length === 0,
    gateFailures,
    byCategory,
    cases: caseResults,
  };
}

/**
 * Run the SBI PO Golden Eval Suite (CERB + PrismRAG + Table-Cell + Stale-Fact + EXIT/Provence).
 */
export function runSbiPoGoldenEvalSuite({
  cases = DEFAULT_SBI_PO_GOLDEN_CASES,
  retrieve,
  resultsByCaseId,
  thresholds = DEFAULT_SBI_GOLDEN_GATE_THRESHOLDS,
  k = 5,
}: {
  cases?: readonly SbiGoldenCase[];
  retrieve?: (gCase: SbiGoldenCase) => SbiGoldenHit[];
  resultsByCaseId?: Record<string, SbiGoldenHit[]>;
  thresholds?: SbiGoldenGateThresholds;
  k?: number;
} = {}): SbiGoldenSuiteReport {
  const list = Array.isArray(cases) && cases.length ? cases : DEFAULT_SBI_PO_GOLDEN_CASES;
  const effK = Math.max(1, Number(k) || 5);
  const effThresh = resolveEffectiveThresholds(thresholds);
  const caseResults: SbiGoldenCaseResult[] = [];
  for (const gCase of list) {
    const retrievedHits = resultsByCaseId?.[gCase.id]
      ? resultsByCaseId[gCase.id]
      : typeof retrieve === 'function'
        ? retrieve(gCase)
        : defaultGoldenRetriever(gCase);
    caseResults.push(evaluateGoldenCaseMetrics(gCase, retrievedHits, effK, effThresh));
  }
  return summarizeGoldenSuiteResults(caseResults, effThresh, list);
}

/**
 * Async variant of `runSbiPoGoldenEvalSuite` supporting live async retrievers
 * such as `runHybridSearchPipeline`.
 */
export async function runSbiPoGoldenEvalSuiteAsync({
  cases = DEFAULT_SBI_PO_GOLDEN_CASES,
  retrieve,
  resultsByCaseId,
  thresholds = DEFAULT_SBI_GOLDEN_GATE_THRESHOLDS,
  k = 5,
}: {
  cases?: readonly SbiGoldenCase[];
  retrieve?: (gCase: SbiGoldenCase) => Promise<SbiGoldenHit[]> | SbiGoldenHit[];
  resultsByCaseId?: Record<string, SbiGoldenHit[]>;
  thresholds?: SbiGoldenGateThresholds;
  k?: number;
} = {}): Promise<SbiGoldenSuiteReport> {
  const list = Array.isArray(cases) && cases.length ? cases : DEFAULT_SBI_PO_GOLDEN_CASES;
  const effK = Math.max(1, Number(k) || 5);
  const effThresh = resolveEffectiveThresholds(thresholds);
  const caseResults: SbiGoldenCaseResult[] = [];
  for (const gCase of list) {
    const retrievedHits = resultsByCaseId?.[gCase.id]
      ? resultsByCaseId[gCase.id]
      : typeof retrieve === 'function'
        ? await retrieve(gCase)
        : defaultGoldenRetriever(gCase);
    caseResults.push(evaluateGoldenCaseMetrics(gCase, retrievedHits, effK, effThresh));
  }
  return summarizeGoldenSuiteResults(caseResults, effThresh, list);
}

function slabItemToGoldenHit(item: ConsolidationSlabItemLike, idx: number): SbiGoldenHit {
  const id = String(item.doc_id || item.id || item.url || `slab-${idx + 1}`);
  const summary = String(item.summary || item.snippet || item.text || '').trim();
  const exam = String(item.syllabusMeta?.exam || item.exam || '').trim();
  const stage = String(item.syllabusMeta?.stage || item.stage || '').trim();
  const subject = String(item.syllabusMeta?.subject || item.subject || '').trim();
  const isSuperseded = Boolean(
    item.isSuperseded === true ||
      item.is_current === false ||
      item.isCurrent === false ||
      (item.valid_to && item.valid_to !== '' && item.is_current !== true)
  );
  return {
    id,
    docId: id,
    url: item.url || '',
    title: item.title || '',
    snippet: summary,
    quoteSpan: summary.slice(0, 320),
    exam: exam || undefined,
    stage: stage || undefined,
    subject: subject || undefined,
    authorityTier: item.authorityTier || item.authority_tier,
    authorityScore: item.authorityScore ?? item.authority_score,
    isCurrent: !isSuperseded,
    isSuperseded,
    supersedesId: item.supersedes_id || item.supersedesId,
    publishedAt: item.publishedAt || item.publishedDate || item.published_date || item.effective_date || '',
    rawChars: item.rawChars ?? item.raw_chars,
    prunedChars: item.prunedChars ?? item.pruned_chars,
    markdown: summary,
  };
}

function collectDirectSlabDefects(
  candidates: ConsolidationSlabItemLike[],
  goldenHits: SbiGoldenHit[]
): string[] {
  const directDefects: string[] = [];
  for (let i = 0; i < candidates.length; i += 1) {
    const raw = candidates[i];
    const h = goldenHits[i];
    // 1. Reject low-trust SEO coaching spam masquerading inside consolidated shards
    if (String(h.authorityTier || '').toLowerCase() === 'low_trust_seo') {
      directDefects.push(`low_trust_seo_in_slab:${h.id}`);
    }
    // 2. Reject cross-exam curriculum leakage marked active inside an SBI PO shard
    const hExam = normalizeEvalStr(h.exam || '');
    if (hExam && hExam !== 'sbi-po' && hExam !== 'all' && h.isCurrent !== false) {
      directDefects.push(`curriculum_leakage_exam(${hExam}):${h.id}`);
    }
    // 3. Reject stale/contradicted policy rate masquerading as active (not marked superseded)
    const hTxt = normalizeEvalStr(hitFullText(h));
    if (
      h.isCurrent !== false &&
      h.isSuperseded !== true &&
      /\b(upsc mains essay|civil services gs3|clerical typing test)\b/.test(hTxt)
    ) {
      directDefects.push(`curriculum_leakage_text:${h.id}`);
    }
    // 4. Flag active record explicitly carrying a superseded_by/is_current/valid_to contradiction
    const rawSaysCurrent = raw.isCurrent === true || raw.is_current === true;
    const rawSaysSuperseded =
      raw.isSuperseded === true ||
      Boolean(raw.valid_to && String(raw.valid_to).trim() !== '');
    if (rawSaysCurrent && rawSaysSuperseded) {
      directDefects.push(`bitemporal_state_conflict:${h.id}`);
    }
    // 5. Flag active un-superseded stale repo rate variants (e.g., 6.5% / 6.50%) when not paired with 6.00%
    if (
      h.isCurrent !== false &&
      h.isSuperseded !== true &&
      /\brepo\s+rate\b[^.\n]{0,60}\b6\.50?\s*%/i.test(hTxt) &&
      !/\b6\.00?\s*%/.test(hTxt)
    ) {
      directDefects.push(`stale_repo_rate_in_slab:${h.id}`);
    }
  }
  return directDefects;
}

function finalizeConsolidationGateResult({
  candidates,
  previousSlabItems,
  directDefects,
  suiteReport,
  nowMs,
}: {
  candidates: ConsolidationSlabItemLike[];
  previousSlabItems: ConsolidationSlabItemLike[];
  directDefects: string[];
  suiteReport: SbiGoldenSuiteReport;
  nowMs: number;
}): ConsolidationRegressionGateResult {
  const gateFailures = [
    ...directDefects.map(d => `Direct slab defect: ${d}`),
    ...suiteReport.gateFailures,
  ];
  const gatePassed = gateFailures.length === 0;
  const summaryLine = `CERB+PrismRAG Gate ${gatePassed ? 'PASS' : 'BLOCK'} | pass=${suiteReport.passRatePct}% | leak=${suiteReport.curriculumLeakageRate} | stale=${suiteReport.staleFactErrorRate} | tableEM=${suiteReport.tableCellExactMatch} | distractor=${suiteReport.distractorResilience} | compress=${suiteReport.meanCompressionPct}%`;

  return {
    gatePassed,
    evaluatedAt: new Date(nowMs).toISOString(),
    candidateItemCount: candidates.length,
    previousItemCount: Array.isArray(previousSlabItems) ? previousSlabItems.length : 0,
    directDefectCount: directDefects.length,
    directDefects,
    suiteReport,
    gateFailures,
    summaryLine,
  };
}

/**
 * Regression gate executed before replacing active MVCC delta slabs during consolidation.
 * Validates both direct slab hygiene (no un-superseded low-trust SEO, no cross-exam leakage,
 * no active superseded facts) and the full SBI PO CERB + PrismRAG golden eval suite.
 */
export function evaluateConsolidationRegressionGate({
  slabItems = [],
  previousSlabItems = [],
  cases = DEFAULT_SBI_PO_GOLDEN_CASES,
  thresholds = DEFAULT_SBI_GOLDEN_GATE_THRESHOLDS,
  retrieve,
  nowMs = Date.now(),
}: {
  slabItems?: ConsolidationSlabItemLike[];
  previousSlabItems?: ConsolidationSlabItemLike[];
  cases?: readonly SbiGoldenCase[];
  thresholds?: SbiGoldenGateThresholds;
  retrieve?: (gCase: SbiGoldenCase, candidatePool: SbiGoldenHit[]) => SbiGoldenHit[];
  nowMs?: number;
} = {}): ConsolidationRegressionGateResult {
  const candidates = Array.isArray(slabItems) ? slabItems : [];
  const goldenHits = candidates.map((it, idx) => slabItemToGoldenHit(it, idx));
  const directDefects = collectDirectSlabDefects(candidates, goldenHits);
  const suiteReport = runSbiPoGoldenEvalSuite({
    cases,
    thresholds,
    retrieve: typeof retrieve === 'function'
      ? gCase => retrieve(gCase, goldenHits)
      : gCase => defaultGoldenRetriever(gCase, goldenHits),
  });
  return finalizeConsolidationGateResult({
    candidates,
    previousSlabItems,
    directDefects,
    suiteReport,
    nowMs,
  });
}

/**
 * Async consolidation regression gate supporting live async retrievers
 * such as `runHybridSearchPipeline`.
 */
export async function evaluateConsolidationRegressionGateAsync({
  slabItems = [],
  previousSlabItems = [],
  cases = DEFAULT_SBI_PO_GOLDEN_CASES,
  thresholds = DEFAULT_SBI_GOLDEN_GATE_THRESHOLDS,
  retrieve,
  nowMs = Date.now(),
}: {
  slabItems?: ConsolidationSlabItemLike[];
  previousSlabItems?: ConsolidationSlabItemLike[];
  cases?: readonly SbiGoldenCase[];
  thresholds?: SbiGoldenGateThresholds;
  retrieve?: (gCase: SbiGoldenCase, candidatePool: SbiGoldenHit[]) => Promise<SbiGoldenHit[]> | SbiGoldenHit[];
  nowMs?: number;
} = {}): Promise<ConsolidationRegressionGateResult> {
  const candidates = Array.isArray(slabItems) ? slabItems : [];
  const goldenHits = candidates.map((it, idx) => slabItemToGoldenHit(it, idx));
  const directDefects = collectDirectSlabDefects(candidates, goldenHits);
  const suiteReport = await runSbiPoGoldenEvalSuiteAsync({
    cases,
    thresholds,
    retrieve: typeof retrieve === 'function'
      ? gCase => retrieve(gCase, goldenHits)
      : gCase => defaultGoldenRetriever(gCase, goldenHits),
  });
  return finalizeConsolidationGateResult({
    candidates,
    previousSlabItems,
    directDefects,
    suiteReport,
    nowMs,
  });
}

export interface Bm25LengthRecallCase {
  id: string;
  lengthBucket: 'long_compendium' | 'short_note';
  expectedIds: string[];
  legacyRetrievedIds: string[];
  bm25PlusRetrievedIds: string[];
}

export interface Bm25LengthRecallReport {
  k: number;
  longCompendium: { count: number; legacyHitRate: number; bm25PlusHitRate: number; delta: number };
  shortNote: { count: number; legacyHitRate: number; bm25PlusHitRate: number; delta: number };
  overall: { count: number; legacyHitRate: number; bm25PlusHitRate: number; delta: number };
}

/**
 * Compares legacy Okapi BM25F vs BM25+ recall@k separately across long compendium
 * chunks and short distilled notes (arXiv:2407.03618 validation check).
 */
export function evaluateBm25PlusLongVsShortRecall(
  cases: Bm25LengthRecallCase[] = [],
  k = 5
): Bm25LengthRecallReport {
  const safeK = normalizeTopK(k, 5);
  const summarize = (subset: Bm25LengthRecallCase[]) => {
    const count = subset.length;
    if (!count) return { count: 0, legacyHitRate: 0, bm25PlusHitRate: 0, delta: 0 };
    let legacyHits = 0;
    let plusHits = 0;
    for (const c of subset) {
      if (evaluateRetrievalHitRate(c.expectedIds, c.legacyRetrievedIds, safeK).matchedCount > 0) legacyHits++;
      if (evaluateRetrievalHitRate(c.expectedIds, c.bm25PlusRetrievedIds, safeK).matchedCount > 0) plusHits++;
    }
    const legacyHitRate = Number((legacyHits / count).toFixed(4));
    const bm25PlusHitRate = Number((plusHits / count).toFixed(4));
    return {
      count,
      legacyHitRate,
      bm25PlusHitRate,
      delta: Number((bm25PlusHitRate - legacyHitRate).toFixed(4)),
    };
  };
  const valid = Array.isArray(cases) ? cases : [];
  return {
    k: safeK,
    longCompendium: summarize(valid.filter(c => c.lengthBucket === 'long_compendium')),
    shortNote: summarize(valid.filter(c => c.lengthBucket === 'short_note')),
    overall: summarize(valid),
  };
}

export interface FusionTaxComparisonCase {
  id: string;
  expectedIds: string[];
  baselineIds: string[];
  candidateIds: string[];
}

export interface FusionTaxWinLossReport {
  k: number;
  count: number;
  wins: number;
  losses: number;
  ties: number;
  winRate: number;
  lossRate: number;
  baselineMeanMrr: number;
  candidateMeanMrr: number;
  meanMrrDelta: number;
  regressedIds: string[];
}

/**
 * Per-query win/loss diagnostic for hybrid fusion (arXiv:2610.30612), tracking
 * individual query regressions via MRR@k rather than mean score alone.
 */
export function evaluateFusionTaxWinLoss(
  cases: FusionTaxComparisonCase[] = [],
  k = 5
): FusionTaxWinLossReport {
  const safeK = normalizeTopK(k, 5);
  const valid = Array.isArray(cases) ? cases : [];
  if (!valid.length) {
    return {
      k: safeK,
      count: 0,
      wins: 0,
      losses: 0,
      ties: 0,
      winRate: 0,
      lossRate: 0,
      baselineMeanMrr: 0,
      candidateMeanMrr: 0,
      meanMrrDelta: 0,
      regressedIds: [],
    };
  }
  let wins = 0;
  let losses = 0;
  let ties = 0;
  let baseSum = 0;
  let candSum = 0;
  const regressedIds: string[] = [];
  for (const c of valid) {
    const baseMrr = evaluateRetrievalHitRate(c.expectedIds, c.baselineIds, safeK).mrr;
    const candMrr = evaluateRetrievalHitRate(c.expectedIds, c.candidateIds, safeK).mrr;
    baseSum += baseMrr;
    candSum += candMrr;
    const diff = candMrr - baseMrr;
    if (diff > 1e-6) {
      wins++;
    } else if (diff < -1e-6) {
      losses++;
      regressedIds.push(c.id);
    } else {
      ties++;
    }
  }
  const n = valid.length;
  const baselineMeanMrr = Number((baseSum / n).toFixed(4));
  const candidateMeanMrr = Number((candSum / n).toFixed(4));
  return {
    k: safeK,
    count: n,
    wins,
    losses,
    ties,
    winRate: Number((wins / n).toFixed(4)),
    lossRate: Number((losses / n).toFixed(4)),
    baselineMeanMrr,
    candidateMeanMrr,
    meanMrrDelta: Number((candidateMeanMrr - baselineMeanMrr).toFixed(4)),
    regressedIds,
  };
}

export interface SufficiencyCalibrationCase {
  id: string;
  hasSufficientEvidence: boolean;
  sufficiencyScore?: number;
  retrievalSufficiency?: Partial<RetrievalSufficiencyResult> | null;
}

export interface SufficiencyCalibrationReport {
  alpha: number;
  threshold: number;
  calibrated: boolean;
  calibrationNegativeCount: number;
  positiveCount: number;
  negativeCount: number;
  falseSufficientRate: number;
  trueSufficientRecall: number;
  falseEscalationRate: number;
  webEscalationCount: number;
}

/**
 * Split-conformal offline calibration of the zero-LLM retrieval sufficiency
 * threshold `tau_suff` (arXiv:2411.06037 & TARG arXiv:2511.09803), bounding
 * the empirical false-sufficient rate by `alpha`.
 */
export function calibrateSufficiencyGateFromCases(
  cases: SufficiencyCalibrationCase[] = [],
  opts: { alpha?: number } = {}
): SufficiencyCalibrationReport {
  const valid = (Array.isArray(cases) ? cases : []).filter(Boolean);
  const alpha = Number.isFinite(Number(opts.alpha))
    ? Math.max(0.01, Math.min(0.5, Number(opts.alpha)))
    : 0.1;
  const extractScore = (c: SufficiencyCalibrationCase): number => {
    const raw = c.sufficiencyScore ?? c.retrievalSufficiency?.score ?? 0;
    return Number.isFinite(Number(raw)) ? Math.max(0, Math.min(1, Number(raw))) : 0;
  };
  const negatives = valid.filter(c => !c.hasSufficientEvidence);
  const positives = valid.filter(c => c.hasSufficientEvidence);
  const calibrated = negatives.length > 0;
  const threshold = calibrated
    ? calibrateSufficiencyThreshold(negatives.map(extractScore), alpha)
    : 0;

  let falseSufficientCount = 0;
  let webEscalationCount = 0;
  for (const neg of negatives) {
    if (extractScore(neg) >= threshold) falseSufficientCount++;
    else webEscalationCount++;
  }
  let trueSufficientCount = 0;
  for (const pos of positives) {
    if (extractScore(pos) >= threshold) trueSufficientCount++;
    else webEscalationCount++;
  }

  return {
    alpha,
    threshold,
    calibrated,
    calibrationNegativeCount: negatives.length,
    positiveCount: positives.length,
    negativeCount: negatives.length,
    falseSufficientRate: negatives.length
      ? Number((falseSufficientCount / negatives.length).toFixed(4))
      : 0,
    trueSufficientRecall: positives.length
      ? Number((trueSufficientCount / positives.length).toFixed(4))
      : 0,
    falseEscalationRate: positives.length
      ? Number(((positives.length - trueSufficientCount) / positives.length).toFixed(4))
      : 0,
    webEscalationCount,
  };
}

