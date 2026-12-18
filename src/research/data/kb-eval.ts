/**
 * Pure runtime-agnostic Knowledge Base Evaluation Helpers.
 * Computes recall@k, MRR, and grounded citation coverage over retrieval runs.
 */

export function evaluateRetrievalHitRate(expectedIds: any[] = [], retrievedIds: any[] = [], k = 5) {
  const expected = new Set((Array.isArray(expectedIds) ? expectedIds : []).map(String).filter(Boolean));
  if (!expected.size) {
    return { recallAtK: 1, mrr: 1, matchedCount: 0, expectedCount: 0 };
  }
  const top = (Array.isArray(retrievedIds) ? retrievedIds : []).slice(0, Math.max(1, Number(k) || 5)).map(String);
  let matchedCount = 0;
  let firstRank = 0;
  for (let i = 0; i < top.length; i += 1) {
    if (expected.has(top[i])) {
      matchedCount += 1;
      if (!firstRank) firstRank = i + 1;
    }
  }
  return {
    recallAtK: Number((matchedCount / expected.size).toFixed(4)),
    mrr: firstRank ? Number((1 / firstRank).toFixed(4)) : 0,
    matchedCount,
    expectedCount: expected.size,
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
        .split(/[^a-z0-9]+/)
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
  return {
    grounded: overlapRatio >= Number(minOverlapRatio || 0.25),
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
  const top = (Array.isArray(hits) ? hits : []).slice(0, Math.max(1, Number(k) || 5));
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

