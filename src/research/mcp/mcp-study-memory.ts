/**
 * Step 9: Adaptive Memory, Semantic Interference & Just-in-Time Recall
 *
 * Implements:
 * - LECTOR (arXiv:2508.03275): semantic similarity + co-mistake interference
 *   scoring between concepts so spaced repetition shortens intervals and flags
 *   confusable pairs instead of treating every item independently (SM-2/FSRS).
 * - TutorLLM (arXiv:2502.15709): structured learner interaction tracking
 *   (conceptId, correct, hintTier, responseTimeMs, confusedWith).
 * - Irec (arXiv:2506.20156): just-in-time Socratic insight recall callouts
 *   surfaced inside new/rendered artifacts from prior mistake history.
 * - Side-by-Side Contrast Artifact specification comparing missed concept A vs
 *   its highest-interference confusable sibling B.
 *
 * Pure zero-dependency TypeScript (browser & server safe, DAG leaf module).
 */

const STUDY_MEMORY_EMBEDDING_DIMS = 64;
export const STUDY_MEMORY_MAX_EVENTS = 240;
const STUDY_MEMORY_INTERFERENCE_THRESHOLD = 0.28;

export interface StudyMemoryEvent {
  id: string;
  artifactId: string;
  artifactUri?: string;
  conceptId: string;
  conceptLabel: string;
  topic: string;
  subject?: string;
  correct: boolean;
  hintTier: number;
  responseTimeMs: number;
  confusedWith?: string;
  confusedWithLabel?: string;
  misconceptionTag?: string;
  note?: string;
  ts: string;
}

export interface StudyMemoryEventInput {
  artifactId?: string;
  artifactUri?: string;
  conceptId: string;
  conceptLabel?: string;
  topic?: string;
  subject?: string;
  correct: boolean;
  hintTier?: number;
  responseTimeMs?: number;
  confusedWith?: string;
  confusedWithLabel?: string;
  misconceptionTag?: string;
  note?: string;
  ts?: string;
}

export interface StudyMemoryConceptCandidate {
  id: string;
  label: string;
  summary: string;
  formula?: string;
  role?: string;
  artifactId: string;
  artifactUri?: string;
  topic: string;
  subject?: string;
}

export interface StudyConceptMemoryState {
  conceptKey: string;
  conceptId: string;
  label: string;
  topic: string;
  subject: string;
  artifactId: string;
  attempts: number;
  correctCount: number;
  wrongCount: number;
  accuracyPct: number;
  avgHintTier: number;
  avgResponseTimeMs: number;
  stabilityDays: number;
  retention: number;
  baseIntervalDays: number;
  interferencePenalty: number;
  effectiveIntervalDays: number;
  reviewPriority: number;
  dueNow: boolean;
  lastMisconceptionTag: string;
  topConfusedWith: string;
  lastSeenAt: string;
  lastOutcome: 'correct' | 'wrong' | 'unseen';
}

export interface StudyConfusionPair {
  pairKey: string;
  conceptAId: string;
  conceptALabel: string;
  artifactAId: string;
  conceptBId: string;
  conceptBLabel: string;
  artifactBId: string;
  semanticSimilarity: number;
  coMistakeCount: number;
  coMistakeRate: number;
  explicitConfusions: number;
  interferenceScore: number;
  sharedTokens: string[];
  recommendedAction: 'auto_contrast' | 'review_pair' | 'monitor';
  contrastArtifactId: string;
  contrastUri: string;
  lastTriggeredAt: string;
}

export interface StudyJitCallout {
  id: string;
  conceptId: string;
  conceptLabel: string;
  relatedConceptId?: string;
  relatedConceptLabel?: string;
  severity: 'high' | 'medium' | 'info';
  source: 'direct_mistake' | 'semantic_sibling' | 'confusion_pair';
  headline: string;
  socraticPrompt: string;
  misconceptionTag: string;
  hintTierSeen: number;
  wrongCount: number;
  similarityScore: number;
  ts: string;
}

export interface StudyContrastColumn {
  conceptId: string;
  label: string;
  role: string;
  coreRule: string;
  formula: string;
  typicalTrap: string;
  whenToApply: string;
  workedCue: string;
  artifactId: string;
}

export interface StudyContrastComparisonRow {
  dimension: string;
  conceptAValue: string;
  conceptBValue: string;
  discriminator: string;
}

export interface StudyContrastSpec {
  id: string;
  sourceArtifactId: string;
  conceptA: StudyContrastColumn;
  conceptB: StudyContrastColumn;
  sharedSurface: string;
  keyDiscriminator: string;
  interferenceScore: number;
  semanticSimilarity: number;
  coMistakeCount: number;
  coMistakeRate: number;
  comparisonRows: StudyContrastComparisonRow[];
  socraticCheck: string;
  createdAt: string;
}

export interface StudyMemorySummary {
  totalEvents: number;
  correctEvents: number;
  wrongEvents: number;
  monitoredConcepts: number;
  confusablePairsCount: number;
  highInterferenceCount: number;
  dueNowCount: number;
  avgRetentionPct: number;
}

export interface StudyMemorySnapshot {
  summary: StudyMemorySummary;
  concepts: StudyConceptMemoryState[];
  confusionPairs: StudyConfusionPair[];
  recentEvents: StudyMemoryEvent[];
  dueQueue: StudyConceptMemoryState[];
}

export interface StudyMemoryPolicy {
  semanticWeight: number;
  coMistakeWeight: number;
  explicitConfusionBoost: number;
  maxIntervalDays: number;
  minIntervalDays: number;
  interferenceThreshold: number;
}

const DEFAULT_STUDY_MEMORY_POLICY: StudyMemoryPolicy = {
  semanticWeight: 0.55,
  coMistakeWeight: 0.45,
  explicitConfusionBoost: 0.22,
  maxIntervalDays: 30,
  minIntervalDays: 0.5,
  interferenceThreshold: STUDY_MEMORY_INTERFERENCE_THRESHOLD,
};

function clamp01(val: number): number {
  if (!Number.isFinite(val)) return 0;
  return Math.max(0, Math.min(1, val));
}

function roundNum(val: number, decimals = 3): number {
  if (!Number.isFinite(val)) return 0;
  const factor = Math.pow(10, decimals);
  return Math.round(val * factor) / factor;
}

function cleanMemStr(val: unknown, maxLen: number): string {
  return String(val ?? '')
    .replace(/[\u0000-\u001f]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, maxLen);
}

function sanitizeMemorySlug(raw: unknown, maxLen = 48): string {
  return String(raw ?? '')
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9_-]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, maxLen);
}

const MEM_STOP_WORDS: readonly string[] = [
  'the', 'and', 'for', 'with', 'from', 'into', 'that', 'this', 'when', 'then',
  'than', 'also', 'very', 'only', 'over', 'under', 'about', 'after', 'before',
  'between', 'against', 'during', 'within', 'without', 'your', 'their', 'have',
  'has', 'had', 'was', 'were', 'are', 'not', 'but', 'can', 'will', 'would',
  'step', 'value', 'values', 'always', 'use', 'using', 'notice', 'directly',
  'set', 'new', 'change', 'changes', 'compute', 'read',
];

function isStopWord(tok: string): boolean {
  return MEM_STOP_WORDS.includes(tok);
}

function tokenizeConceptText(text: string): string[] {
  const cleaned = String(text || '')
    .toLowerCase()
    .replace(/[^a-z0-9%+\-_\s]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
  if (!cleaned) return [];
  const raw = cleaned.split(' ');
  const out: string[] = [];
  const seen = new Set<string>();
  for (const tok of raw) {
    if (!tok || tok.length < 2 || isStopWord(tok)) continue;
    const norm = tok.replace(/^[^a-z0-9]+|[^a-z0-9]+$/g, '');
    if (!norm || norm.length < 2 || isStopWord(norm) || seen.has(norm)) continue;
    seen.add(norm);
    out.push(norm);
  }
  return out;
}

function hashTokenToIndex(token: string, dims: number): { idx: number; sign: number } {
  let h = 2166136261;
  for (let i = 0; i < token.length; i += 1) {
    h ^= token.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  const unsigned = h >>> 0;
  return {
    idx: unsigned % dims,
    sign: (unsigned & 1) === 0 ? 1 : -1,
  };
}

/**
 * Compute a deterministic fixed-dimension normalized lexical + char-trigram
 * embedding vector for a concept (zero external model or network needed).
 */
export function computeConceptEmbedding(
  text: string,
  dims = STUDY_MEMORY_EMBEDDING_DIMS
): number[] {
  const rawDims = Number(dims);
  const size = Number.isFinite(rawDims)
    ? Math.max(16, Math.min(256, Math.trunc(rawDims)))
    : STUDY_MEMORY_EMBEDDING_DIMS;
  const vec = new Array<number>(size).fill(0);
  const normText = String(text || '').toLowerCase().replace(/[^a-z0-9\s%+\-]+/g, ' ').replace(/\s+/g, ' ').trim();
  if (!normText) return vec;

  const tokens = tokenizeConceptText(normText);
  for (const tok of tokens) {
    const slot = hashTokenToIndex(`w:${tok}`, size);
    vec[slot.idx] += slot.sign * 1.4;
    if (tok.length >= 3) {
      for (let i = 0; i <= tok.length - 3; i += 1) {
        const tri = tok.slice(i, i + 3);
        const triSlot = hashTokenToIndex(`t:${tri}`, size);
        vec[triSlot.idx] += triSlot.sign * 0.45;
      }
    }
  }

  let magSq = 0;
  for (let i = 0; i < size; i += 1) {
    magSq += vec[i] * vec[i];
  }
  const mag = Math.sqrt(magSq);
  if (mag <= 1e-8) return vec;
  for (let i = 0; i < size; i += 1) {
    vec[i] = vec[i] / mag;
  }
  return vec;
}

export function cosineSimilarityVectors(a: readonly number[], b: readonly number[]): number {
  const len = Math.min(a.length, b.length);
  if (len === 0) return 0;
  let dot = 0;
  let magA = 0;
  let magB = 0;
  for (let i = 0; i < len; i += 1) {
    dot += a[i] * b[i];
    magA += a[i] * a[i];
    magB += b[i] * b[i];
  }
  const denom = Math.sqrt(magA) * Math.sqrt(magB);
  if (denom <= 1e-8) return 0;
  // Clamp raw signed hash cosine to [0, 1] similarity range
  return clamp01((dot / denom + 0.08) / 1.08);
}

function conceptToEmbeddingText(c: {
  label?: string;
  summary?: string;
  formula?: string;
  role?: string;
  topic?: string;
}): string {
  return [c.label, c.summary, c.formula, c.role, c.topic].filter(Boolean).join(' ');
}

function findSharedConceptTokens(
  a: { label?: string; summary?: string; formula?: string; topic?: string },
  b: { label?: string; summary?: string; formula?: string; topic?: string }
): string[] {
  const tokA = tokenizeConceptText(conceptToEmbeddingText(a));
  const tokB = new Set(tokenizeConceptText(conceptToEmbeddingText(b)));
  return tokA.filter(t => tokB.has(t)).slice(0, 6);
}

export function computeConceptSemanticSimilarity(
  a: { id?: string; label?: string; summary?: string; formula?: string; role?: string; topic?: string },
  b: { id?: string; label?: string; summary?: string; formula?: string; role?: string; topic?: string }
): { similarity: number; sharedTokens: string[] } {
  if (a.id && b.id && a.id === b.id && (a.label || '') === (b.label || '')) {
    return {
      similarity: 1,
      sharedTokens: tokenizeConceptText(conceptToEmbeddingText(a)).slice(0, 6),
    };
  }
  const textA = conceptToEmbeddingText(a);
  const textB = conceptToEmbeddingText(b);
  const vecA = computeConceptEmbedding(textA);
  const vecB = computeConceptEmbedding(textB);
  const embSim = cosineSimilarityVectors(vecA, vecB);
  const shared = findSharedConceptTokens(a, b);
  const tokA = tokenizeConceptText(textA);
  const tokB = tokenizeConceptText(textB);
  const unionSize = new Set([...tokA, ...tokB]).size;
  const jaccard = unionSize > 0 ? shared.length / unionSize : 0;
  // Blend hashed trigram embedding cosine with explicit token Jaccard overlap
  const blended = clamp01(0.62 * embSim + 0.38 * Math.min(1, jaccard * 1.9));
  // Slight domain boost for concepts sharing the same step/topic pattern
  const sameRoleBoost = a.role && b.role && a.role === b.role ? 0.08 : 0;
  const sameTopicBoost =
    a.topic && b.topic && a.topic.toLowerCase() === b.topic.toLowerCase() ? 0.06 : 0;
  return {
    similarity: roundNum(clamp01(blended + sameRoleBoost + sameTopicBoost), 3),
    sharedTokens: shared,
  };
}

function canonicalPairKey(idA: string, idB: string): string {
  const a = sanitizeMemorySlug(idA) || 'a';
  const b = sanitizeMemorySlug(idB) || 'b';
  return a <= b ? `${a}::${b}` : `${b}::${a}`;
}

export function buildContrastArtifactId(conceptAId: string, conceptBId: string): string {
  const a = sanitizeMemorySlug(conceptAId, 20) || 'concept-a';
  const b = sanitizeMemorySlug(conceptBId, 20) || 'concept-b';
  const [first, second] = a <= b ? [a, b] : [b, a];
  return `contrast-${first}-vs-${second}`.slice(0, 62);
}

export function normalizeMemoryEvent(input: StudyMemoryEventInput): StudyMemoryEvent {
  const conceptId = sanitizeMemorySlug(input.conceptId) || 'concept-unknown';
  const confusedRaw = input.confusedWith ? sanitizeMemorySlug(input.confusedWith) : '';
  const confusedWith = confusedRaw && confusedRaw !== conceptId ? confusedRaw : undefined;
  const rawHint = Number(input.hintTier ?? 0);
  const hintTier = Number.isFinite(rawHint) ? Math.max(0, Math.min(4, Math.trunc(rawHint))) : 0;
  const rawRt = Number(input.responseTimeMs ?? 0);
  const responseTimeMs = Number.isFinite(rawRt) ? Math.max(0, Math.min(600_000, Math.round(rawRt))) : 0;
  const tsRaw = input.ts ? String(input.ts).trim() : '';
  const parsedTs = tsRaw ? Date.parse(tsRaw) : NaN;
  const ts = Number.isFinite(parsedTs) ? new Date(parsedTs).toISOString() : new Date().toISOString();
  const rand = Math.random().toString(36).slice(2, 6);
  return {
    id: `mem_${Date.now().toString(36)}_${rand}`,
    artifactId: sanitizeMemorySlug(input.artifactId || 'study-default') || 'study-default',
    ...(input.artifactUri ? { artifactUri: cleanMemStr(input.artifactUri, 120) } : {}),
    conceptId,
    conceptLabel: cleanMemStr(input.conceptLabel || conceptId, 80) || conceptId,
    topic: cleanMemStr(input.topic || 'General', 100) || 'General',
    ...(input.subject ? { subject: cleanMemStr(input.subject, 60) } : {}),
    correct: Boolean(input.correct),
    hintTier,
    responseTimeMs,
    ...(confusedWith ? { confusedWith } : {}),
    ...(confusedWith && input.confusedWithLabel
      ? { confusedWithLabel: cleanMemStr(input.confusedWithLabel, 80) }
      : {}),
    ...(input.misconceptionTag && input.misconceptionTag !== 'none'
      ? { misconceptionTag: cleanMemStr(input.misconceptionTag, 64) }
      : {}),
    ...(input.note ? { note: cleanMemStr(input.note, 200) } : {}),
    ts,
  };
}

function getAgeDays(tsIso: string, nowMs: number): number {
  const parsed = Date.parse(tsIso);
  if (!Number.isFinite(parsed)) return 0;
  return Math.max(0, (nowMs - parsed) / 86_400_000);
}

/**
 * Compute LECTOR similarity-aware memory states and semantic interference pair
 * scores from persisted learner events and known concept catalog.
 */
export function buildAdaptiveMemorySnapshot(input: {
  events: readonly StudyMemoryEvent[];
  concepts?: readonly StudyMemoryConceptCandidate[];
  nowMs?: number;
  policy?: Partial<StudyMemoryPolicy>;
}): StudyMemorySnapshot {
  const nowMs = Number.isFinite(input.nowMs) ? Number(input.nowMs) : Date.now();
  const policy: StudyMemoryPolicy = {
    ...DEFAULT_STUDY_MEMORY_POLICY,
    ...(input.policy || {}),
  };
  const events = Array.isArray(input.events) ? input.events : [];
  const catalog = Array.isArray(input.concepts) ? input.concepts : [];

  const conceptMap = new Map<string, StudyMemoryConceptCandidate>();
  for (const c of catalog) {
    const cid = sanitizeMemorySlug(c.id);
    if (!cid) continue;
    if (!conceptMap.has(cid)) {
      conceptMap.set(cid, {
        ...c,
        id: cid,
        label: cleanMemStr(c.label || cid, 80),
        summary: cleanMemStr(c.summary || '', 240),
        topic: cleanMemStr(c.topic || 'General', 100),
        subject: cleanMemStr(c.subject || 'General', 60),
      });
    }
  }
  for (const ev of events) {
    if (!conceptMap.has(ev.conceptId)) {
      conceptMap.set(ev.conceptId, {
        id: ev.conceptId,
        label: ev.conceptLabel || ev.conceptId,
        summary: ev.note || `${ev.conceptLabel} in ${ev.topic}`,
        artifactId: ev.artifactId,
        topic: ev.topic,
        subject: ev.subject || 'General',
      });
    }
    if (ev.confusedWith && !conceptMap.has(ev.confusedWith)) {
      conceptMap.set(ev.confusedWith, {
        id: ev.confusedWith,
        label: ev.confusedWithLabel || ev.confusedWith,
        summary: `Confusable sibling of ${ev.conceptLabel} in ${ev.topic}`,
        artifactId: ev.artifactId,
        topic: ev.topic,
        subject: ev.subject || 'General',
      });
    }
  }

  // Per-concept tallies
  interface RawConceptTally {
    attempts: number;
    correctCount: number;
    wrongCount: number;
    hintTierSum: number;
    responseTimeSum: number;
    lastSeenMs: number;
    lastSeenAt: string;
    lastOutcome: 'correct' | 'wrong' | 'unseen';
    lastMisconceptionTag: string;
    confusedCounts: Map<string, number>;
    stabilityDays: number;
  }

  const tallies = new Map<string, RawConceptTally>();
  const ensureTally = (id: string): RawConceptTally => {
    let t = tallies.get(id);
    if (!t) {
      t = {
        attempts: 0,
        correctCount: 0,
        wrongCount: 0,
        hintTierSum: 0,
        responseTimeSum: 0,
        lastSeenMs: 0,
        lastSeenAt: '',
        lastOutcome: 'unseen',
        lastMisconceptionTag: 'none',
        confusedCounts: new Map<string, number>(),
        stabilityDays: 2.2,
      };
      tallies.set(id, t);
    }
    return t;
  };

  // Sort oldest -> newest so stability evolution is deterministic
  const chronological = [...events].sort((a, b) => Date.parse(a.ts) - Date.parse(b.ts));
  const coMistakeMap = new Map<string, { count: number; explicit: number; lastTs: string }>();
  const recordPairCoMistake = (idA: string, idB: string, explicit: boolean, ts: string) => {
    const a = sanitizeMemorySlug(idA);
    const b = sanitizeMemorySlug(idB);
    if (!a || !b || a === b) return;
    const key = canonicalPairKey(a, b);
    const prev = coMistakeMap.get(key) || { count: 0, explicit: 0, lastTs: '' };
    prev.count += 1;
    if (explicit) prev.explicit += 1;
    if (!prev.lastTs || ts > prev.lastTs) prev.lastTs = ts;
    coMistakeMap.set(key, prev);
  };

  // Track recent misses within a 2-hour session window for implicit co-mistake detection
  const recentWrongs: StudyMemoryEvent[] = [];
  for (const ev of chronological) {
    const t = ensureTally(ev.conceptId);
    t.attempts += 1;
    t.hintTierSum += ev.hintTier;
    t.responseTimeSum += ev.responseTimeMs;
    const evMs = Date.parse(ev.ts) || nowMs;
    if (evMs >= t.lastSeenMs) {
      t.lastSeenMs = evMs;
      t.lastSeenAt = ev.ts;
      t.lastOutcome = ev.correct ? 'correct' : 'wrong';
    }
    if (ev.correct) {
      t.correctCount += 1;
      // Faster, low-hint correct recall boosts stability more strongly
      const hintPenalty = Math.max(0.55, 1 - ev.hintTier * 0.14);
      const speedBonus = ev.responseTimeMs > 0 && ev.responseTimeMs < 8000 ? 1.15 : 1;
      t.stabilityDays = Math.min(
        policy.maxIntervalDays,
        t.stabilityDays * (1.72 * hintPenalty * speedBonus)
      );
    } else {
      t.wrongCount += 1;
      t.stabilityDays = Math.max(policy.minIntervalDays, t.stabilityDays * 0.52);
      if (ev.misconceptionTag) {
        t.lastMisconceptionTag = ev.misconceptionTag;
      }
      if (ev.confusedWith) {
        t.confusedCounts.set(
          ev.confusedWith,
          (t.confusedCounts.get(ev.confusedWith) || 0) + 1
        );
        recordPairCoMistake(ev.conceptId, ev.confusedWith, true, ev.ts);
      }
      // Co-mistake window: another concept missed within 2 hours in the same study session
      for (const prev of recentWrongs) {
        if (prev.conceptId === ev.conceptId) continue;
        const deltaMs = Math.abs(evMs - (Date.parse(prev.ts) || 0));
        if (deltaMs <= 2 * 3_600_000) {
          recordPairCoMistake(ev.conceptId, prev.conceptId, false, ev.ts);
        }
      }
      recentWrongs.push(ev);
      if (recentWrongs.length > 8) recentWrongs.shift();
    }
  }

  // Score all distinct concept pairs by semantic similarity + co-mistake rate
  const conceptList = Array.from(conceptMap.values());
  const pairs: StudyConfusionPair[] = [];
  const maxPairPenalty = new Map<string, number>();

  for (let i = 0; i < conceptList.length; i += 1) {
    const cA = conceptList[i];
    for (let j = i + 1; j < conceptList.length; j += 1) {
      const cB = conceptList[j];
      const key = canonicalPairKey(cA.id, cB.id);
      const { similarity, sharedTokens } = computeConceptSemanticSimilarity(cA, cB);
      const co = coMistakeMap.get(key) || { count: 0, explicit: 0, lastTs: '' };
      const tA = tallies.get(cA.id);
      const tB = tallies.get(cB.id);
      const combinedAttempts = Math.max(1, (tA?.attempts || 0) + (tB?.attempts || 0));
      const coMistakeRate = clamp01(co.count / combinedAttempts);
      const explicitBoost = co.explicit > 0 ? Math.min(0.32, policy.explicitConfusionBoost + (co.explicit - 1) * 0.06) : 0;
      const interferenceScore = roundNum(
        clamp01(
          policy.semanticWeight * similarity +
            policy.coMistakeWeight * Math.min(1, coMistakeRate * 1.8) +
            explicitBoost
        ),
        3
      );
      if (interferenceScore < policy.interferenceThreshold && co.count === 0) {
        continue;
      }

      const contrastId = buildContrastArtifactId(cA.id, cB.id);
      const recommendedAction: StudyConfusionPair['recommendedAction'] =
        co.explicit > 0 || (co.count > 0 && interferenceScore >= 0.45) || interferenceScore >= 0.68
          ? 'auto_contrast'
          : interferenceScore >= 0.42 || co.count > 0
            ? 'review_pair'
            : 'monitor';

      pairs.push({
        pairKey: key,
        conceptAId: cA.id,
        conceptALabel: cA.label,
        artifactAId: cA.artifactId,
        conceptBId: cB.id,
        conceptBLabel: cB.label,
        artifactBId: cB.artifactId,
        semanticSimilarity: similarity,
        coMistakeCount: co.count,
        coMistakeRate: roundNum(coMistakeRate, 3),
        explicitConfusions: co.explicit,
        interferenceScore,
        sharedTokens,
        recommendedAction,
        contrastArtifactId: contrastId,
        contrastUri: `ui://study/${contrastId}`,
        lastTriggeredAt: co.lastTs,
      });

      // Propagate semantic interference penalty back onto both concepts
      const weakA = (tA?.wrongCount || 0) > 0;
      const weakB = (tB?.wrongCount || 0) > 0;
      if (weakB || co.count > 0) {
        maxPairPenalty.set(
          cA.id,
          Math.max(maxPairPenalty.get(cA.id) || 0, roundNum(interferenceScore * (weakB ? 0.52 : 0.3), 3))
        );
      }
      if (weakA || co.count > 0) {
        maxPairPenalty.set(
          cB.id,
          Math.max(maxPairPenalty.get(cB.id) || 0, roundNum(interferenceScore * (weakA ? 0.52 : 0.3), 3))
        );
      }
    }
  }

  pairs.sort((a, b) => {
    if (b.interferenceScore !== a.interferenceScore) return b.interferenceScore - a.interferenceScore;
    if (b.coMistakeCount !== a.coMistakeCount) return b.coMistakeCount - a.coMistakeCount;
    return b.semanticSimilarity - a.semanticSimilarity;
  });

  // Build final concept states with interference-adjusted intervals
  const concepts: StudyConceptMemoryState[] = conceptList.map(c => {
    const t = tallies.get(c.id);
    const attempts = t?.attempts || 0;
    const correctCount = t?.correctCount || 0;
    const wrongCount = t?.wrongCount || 0;
    const accuracyPct = attempts > 0 ? Math.round((correctCount / attempts) * 100) : 100;
    const avgHintTier = attempts > 0 ? roundNum((t?.hintTierSum || 0) / attempts, 2) : 0;
    const avgResponseTimeMs = attempts > 0 ? Math.round((t?.responseTimeSum || 0) / attempts) : 0;
    const stabilityDays = roundNum(t?.stabilityDays ?? 2.2, 2);
    const ageDays = t?.lastSeenAt ? getAgeDays(t.lastSeenAt, nowMs) : 0;
    const retention = attempts > 0 ? roundNum(Math.exp(-ageDays / Math.max(0.25, stabilityDays)), 3) : 1;
    const baseIntervalDays = roundNum(Math.max(policy.minIntervalDays, Math.min(policy.maxIntervalDays, stabilityDays)), 2);
    const interferencePenalty = roundNum(clamp01(maxPairPenalty.get(c.id) || 0), 3);
    const effectiveIntervalDays = roundNum(
      Math.max(policy.minIntervalDays, baseIntervalDays * (1 - interferencePenalty * 0.65)),
      2
    );
    const dueNow = wrongCount > 0 && (t?.lastOutcome === 'wrong' || retention < 0.78 || ageDays >= effectiveIntervalDays);
    const reviewPriority = roundNum(
      (attempts > 0 ? (1 - retention) * 0.45 : 0.05) +
        (wrongCount > 0 ? Math.min(0.45, wrongCount * 0.16) : 0) +
        interferencePenalty * 0.38 +
        (avgHintTier / 4) * 0.14,
      3
    );

    let topConfusedWith = '';
    let topCount = 0;
    if (t) {
      for (const [otherId, count] of t.confusedCounts.entries()) {
        if (count > topCount) {
          topCount = count;
          topConfusedWith = otherId;
        }
      }
    }
    if (!topConfusedWith) {
      const topPair = pairs.find(p => p.conceptAId === c.id || p.conceptBId === c.id);
      if (topPair) {
        topConfusedWith = topPair.conceptAId === c.id ? topPair.conceptBId : topPair.conceptAId;
      }
    }

    return {
      conceptKey: `${c.artifactId}::${c.id}`,
      conceptId: c.id,
      label: c.label,
      topic: c.topic,
      subject: c.subject || 'General',
      artifactId: c.artifactId,
      attempts,
      correctCount,
      wrongCount,
      accuracyPct,
      avgHintTier,
      avgResponseTimeMs,
      stabilityDays,
      retention,
      baseIntervalDays,
      interferencePenalty,
      effectiveIntervalDays,
      reviewPriority,
      dueNow,
      lastMisconceptionTag: t?.lastMisconceptionTag || 'none',
      topConfusedWith,
      lastSeenAt: t?.lastSeenAt || '',
      lastOutcome: t?.lastOutcome || 'unseen',
    };
  });

  concepts.sort((a, b) => {
    if (a.dueNow !== b.dueNow) return a.dueNow ? -1 : 1;
    if (b.reviewPriority !== a.reviewPriority) return b.reviewPriority - a.reviewPriority;
    return b.wrongCount - a.wrongCount;
  });

  const dueQueue = concepts.filter(c => c.dueNow || c.wrongCount > 0 || c.interferencePenalty >= 0.25).slice(0, 8);
  const trackedConcepts = concepts.filter(c => c.attempts > 0);
  const avgRetentionPct = trackedConcepts.length
    ? Math.round(
        (trackedConcepts.reduce((sum, c) => sum + c.retention, 0) / trackedConcepts.length) * 100
      )
    : 100;

  return {
    summary: {
      totalEvents: events.length,
      correctEvents: events.filter(e => e.correct).length,
      wrongEvents: events.filter(e => !e.correct).length,
      monitoredConcepts: trackedConcepts.length,
      confusablePairsCount: pairs.length,
      highInterferenceCount: pairs.filter(p => p.recommendedAction === 'auto_contrast').length,
      dueNowCount: concepts.filter(c => c.dueNow).length,
      avgRetentionPct,
    },
    concepts,
    confusionPairs: pairs.slice(0, 16),
    recentEvents: [...events].sort((a, b) => Date.parse(b.ts) - Date.parse(a.ts)).slice(0, 20),
    dueQueue,
  };
}

/**
 * Find the highest-interference confusable sibling concept B for a missed concept A.
 */
export function selectConfusableSibling(
  conceptAId: string,
  catalog: readonly StudyMemoryConceptCandidate[],
  snapshot: StudyMemorySnapshot,
  preferredSiblingId?: string
): {
  conceptA: StudyMemoryConceptCandidate;
  conceptB: StudyMemoryConceptCandidate;
  pair: StudyConfusionPair | null;
} | null {
  const cleanA = sanitizeMemorySlug(conceptAId);
  const conceptA = catalog.find(c => sanitizeMemorySlug(c.id) === cleanA) || null;
  if (!conceptA) return null;

  const others = catalog.filter(c => sanitizeMemorySlug(c.id) !== cleanA);
  if (others.length === 0) return null;

  if (preferredSiblingId) {
    const cleanB = sanitizeMemorySlug(preferredSiblingId);
    const forced = others.find(c => sanitizeMemorySlug(c.id) === cleanB);
    if (forced) {
      const pairKey = canonicalPairKey(conceptA.id, forced.id);
      const matched = snapshot.confusionPairs.find(p => p.pairKey === pairKey) || null;
      return { conceptA, conceptB: forced, pair: matched };
    }
  }

  // First check highest-scoring pair in the live interference matrix
  const matchingPairs = snapshot.confusionPairs.filter(
    p => p.conceptAId === cleanA || p.conceptBId === cleanA
  );
  if (matchingPairs.length > 0) {
    const bestPair = matchingPairs[0];
    const siblingId = bestPair.conceptAId === cleanA ? bestPair.conceptBId : bestPair.conceptAId;
    const sibling = others.find(c => sanitizeMemorySlug(c.id) === siblingId);
    if (sibling) {
      return { conceptA, conceptB: sibling, pair: bestPair };
    }
  }

  // Fallback: rank directly by semantic similarity
  let best = others[0];
  let bestSim = -1;
  let bestTokens: string[] = [];
  for (const cand of others) {
    const { similarity, sharedTokens } = computeConceptSemanticSimilarity(conceptA, cand);
    if (similarity > bestSim) {
      bestSim = similarity;
      best = cand;
      bestTokens = sharedTokens;
    }
  }
  return {
    conceptA,
    conceptB: best,
    pair: {
      pairKey: canonicalPairKey(conceptA.id, best.id),
      conceptAId: conceptA.id,
      conceptALabel: conceptA.label,
      artifactAId: conceptA.artifactId,
      conceptBId: best.id,
      conceptBLabel: best.label,
      artifactBId: best.artifactId,
      semanticSimilarity: roundNum(Math.max(0, bestSim), 3),
      coMistakeCount: 0,
      coMistakeRate: 0,
      explicitConfusions: 0,
      interferenceScore: roundNum(Math.max(0.25, bestSim * 0.7), 3),
      sharedTokens: bestTokens,
      recommendedAction: 'review_pair',
      contrastArtifactId: buildContrastArtifactId(conceptA.id, best.id),
      contrastUri: `ui://study/${buildContrastArtifactId(conceptA.id, best.id)}`,
      lastTriggeredAt: '',
    },
  };
}

function buildContrastColumn(c: StudyMemoryConceptCandidate, roleHint: 'missed' | 'sibling'): StudyContrastColumn {
  const formula = cleanMemStr(c.formula || 'Compare denominator & transformation rule', 120);
  const summary = cleanMemStr(c.summary || `Key principle for ${c.label}.`, 240);
  const trap =
    roleHint === 'missed'
      ? `Applying the rule from the sibling step instead of anchoring strictly on ${c.label}.`
      : `Assuming ${c.label} cancels or shares the same reference base without checking its formula.`;
  return {
    conceptId: c.id,
    label: c.label,
    role: cleanMemStr(c.role || (roleHint === 'missed' ? 'target_concept' : 'confusable_sibling'), 40),
    coreRule: summary,
    formula,
    typicalTrap: trap,
    whenToApply: `Use when the problem explicitly invokes "${c.label}" (${c.topic}).`,
    workedCue: c.formula ? `Anchor on ${c.formula} before substituting numbers.` : `Label the active input base for ${c.label} first.`,
    artifactId: c.artifactId,
  };
}

export function buildContrastSpec(input: {
  sourceArtifactId: string;
  conceptA: StudyMemoryConceptCandidate;
  conceptB: StudyMemoryConceptCandidate;
  pair?: StudyConfusionPair | null;
  nowIso?: string;
}): StudyContrastSpec {
  const { conceptA, conceptB, pair } = input;
  const colA = buildContrastColumn(conceptA, 'missed');
  const colB = buildContrastColumn(conceptB, 'sibling');
  const simRes = computeConceptSemanticSimilarity(conceptA, conceptB);
  const semanticSimilarity = pair ? pair.semanticSimilarity : simRes.similarity;
  const sharedTokens = pair?.sharedTokens?.length ? pair.sharedTokens : simRes.sharedTokens;
  const sharedSurface = sharedTokens.length
    ? `Shared surface cues: ${sharedTokens.join(', ')}`
    : `Both belong to "${conceptA.topic}" and compete during rapid recall.`;
  const keyDiscriminator = `Distinguish ${colA.label} [${colA.formula}] from ${colB.label} [${colB.formula}] by checking which reference base or operator applies at the active step.`;
  const comparisonRows: StudyContrastComparisonRow[] = [
    {
      dimension: 'Core Rule',
      conceptAValue: colA.coreRule,
      conceptBValue: colB.coreRule,
      discriminator: 'Match the active condition to the rule statement before computing.',
    },
    {
      dimension: 'Formula / Invariant',
      conceptAValue: colA.formula,
      conceptBValue: colB.formula,
      discriminator: 'Check whether the operand transforms the original base or intermediate state.',
    },
    {
      dimension: 'Common Confusion Trap',
      conceptAValue: colA.typicalTrap,
      conceptBValue: colB.typicalTrap,
      discriminator: 'Pause when surface phrasing looks identical across both concepts.',
    },
    {
      dimension: 'Trigger / Verification Cue',
      conceptAValue: colA.workedCue,
      conceptBValue: colB.workedCue,
      discriminator: 'Test with a small concrete value (e.g., base 100) to confirm separation.',
    },
  ];

  return {
    id: buildContrastArtifactId(conceptA.id, conceptB.id),
    sourceArtifactId: sanitizeMemorySlug(input.sourceArtifactId) || conceptA.artifactId,
    conceptA: colA,
    conceptB: colB,
    sharedSurface,
    keyDiscriminator,
    interferenceScore: pair?.interferenceScore ?? roundNum(semanticSimilarity * 0.65, 3),
    semanticSimilarity,
    coMistakeCount: pair?.coMistakeCount ?? 0,
    coMistakeRate: pair?.coMistakeRate ?? 0,
    comparisonRows,
    socraticCheck: `Before picking an answer, explain in one sentence why "${colA.label}" requires a different base or step than "${colB.label}".`,
    createdAt: input.nowIso || new Date().toISOString(),
  };
}

/**
 * Irec pattern (arXiv:2506.20156): surface past mistake insights as concise,
 * non-spoiling just-in-time Socratic callouts inside any study artifact.
 */
export function buildJitRecallCallouts(input: {
  targetConcepts: readonly StudyMemoryConceptCandidate[];
  events: readonly StudyMemoryEvent[];
  snapshot: StudyMemorySnapshot;
  maxCallouts?: number;
}): StudyJitCallout[] {
  const rawMax = Number(input.maxCallouts ?? 3);
  const maxCallouts = Number.isFinite(rawMax) ? Math.max(1, Math.min(6, Math.trunc(rawMax))) : 1;
  const wrongEvents = input.events.filter(e => !e.correct);
  if (wrongEvents.length === 0) return [];

  const targetIds = new Set(input.targetConcepts.map(c => sanitizeMemorySlug(c.id)));
  const callouts: StudyJitCallout[] = [];
  const seenKeys = new Set<string>();

  // 1. Direct past mistakes on concepts inside this artifact
  for (const state of input.snapshot.concepts) {
    if (state.wrongCount <= 0) continue;
    if (!targetIds.has(state.conceptId)) continue;
    const isMasteredAndSettled =
      state.lastOutcome === 'correct' &&
      state.correctCount >= Math.max(2, state.wrongCount * 2) &&
      !state.dueNow &&
      state.interferencePenalty < 0.25;
    if (isMasteredAndSettled) continue;
    const siblingLabel = state.topConfusedWith
      ? input.snapshot.concepts.find(c => c.conceptId === state.topConfusedWith)?.label || state.topConfusedWith
      : '';
    const dedupe = `direct:${state.conceptId}`;
    if (seenKeys.has(dedupe)) continue;
    seenKeys.add(dedupe);
    const misLabel =
      state.lastMisconceptionTag && state.lastMisconceptionTag !== 'none'
        ? state.lastMisconceptionTag.replace(/_/g, ' ')
        : 'prior confusion';
    callouts.push({
      id: `jit-${state.conceptId}-${callouts.length + 1}`,
      conceptId: state.conceptId,
      conceptLabel: state.label,
      ...(state.topConfusedWith ? { relatedConceptId: state.topConfusedWith, relatedConceptLabel: siblingLabel } : {}),
      severity: state.wrongCount >= 2 || state.interferencePenalty >= 0.3 || state.dueNow ? 'high' : 'medium',
      source: 'direct_mistake',
      headline: `Recall checkpoint: ${state.label} (${state.wrongCount} past miss${state.wrongCount === 1 ? '' : 'es'})`,
      socraticPrompt: siblingLabel
        ? `Last time this tripped on ${misLabel} near "${siblingLabel}". Before solving, state which reference base belongs to ${state.label} vs. ${siblingLabel}.`
        : `Last time you needed hint tier ${Math.round(state.avgHintTier)}/4 (${misLabel}). What invariant must hold before picking an option?`,
      misconceptionTag: state.lastMisconceptionTag || 'none',
      hintTierSeen: Math.round(state.avgHintTier),
      wrongCount: state.wrongCount,
      similarityScore: 1,
      ts: state.lastSeenAt || new Date().toISOString(),
    });
    if (callouts.length >= maxCallouts) return callouts;
  }

  // 2. Semantic interference callouts from missed sibling concepts
  for (const pair of input.snapshot.confusionPairs) {
    const hasA = targetIds.has(pair.conceptAId);
    const hasB = targetIds.has(pair.conceptBId);
    if (!hasA && !hasB) continue;
    const stateA = input.snapshot.concepts.find(c => c.conceptId === pair.conceptAId);
    const stateB = input.snapshot.concepts.find(c => c.conceptId === pair.conceptBId);
    const missedState =
      (stateA && stateA.wrongCount > 0 && stateA) ||
      (stateB && stateB.wrongCount > 0 && stateB) ||
      null;
    if (!missedState && pair.coMistakeCount === 0) continue;

    const targetConcept = hasA ? pair.conceptAId : pair.conceptBId;
    const targetLabel = hasA ? pair.conceptALabel : pair.conceptBLabel;
    const otherConcept = hasA ? pair.conceptBId : pair.conceptAId;
    const otherLabel = hasA ? pair.conceptBLabel : pair.conceptALabel;
    const dedupe = `pair:${pair.pairKey}`;
    if (seenKeys.has(dedupe) || seenKeys.has(`direct:${targetConcept}`)) continue;
    seenKeys.add(dedupe);

    callouts.push({
      id: `jit-pair-${targetConcept}-${otherConcept}`,
      conceptId: targetConcept,
      conceptLabel: targetLabel,
      relatedConceptId: otherConcept,
      relatedConceptLabel: otherLabel,
      severity: pair.interferenceScore >= 0.55 || pair.coMistakeCount > 0 ? 'high' : 'info',
      source: pair.coMistakeCount > 0 ? 'confusion_pair' : 'semantic_sibling',
      headline: `Interference guard: ${targetLabel} vs. ${otherLabel} (${Math.round(pair.interferenceScore * 100)}%)`,
      socraticPrompt: `You previously missed a closely related concept (${missedState?.label || otherLabel}). Pause and name one feature that separates ${targetLabel} from ${otherLabel}.`,
      misconceptionTag: missedState?.lastMisconceptionTag || 'none',
      hintTierSeen: Math.round(missedState?.avgHintTier || 0),
      wrongCount: missedState?.wrongCount || pair.coMistakeCount,
      similarityScore: pair.semanticSimilarity,
      ts: pair.lastTriggeredAt || missedState?.lastSeenAt || new Date().toISOString(),
    });
    if (callouts.length >= maxCallouts) return callouts;
  }

  // 3. Fallback: semantic match against any recent missed concept outside current artifact
  for (const ev of [...wrongEvents].sort((a, b) => Date.parse(b.ts) - Date.parse(a.ts))) {
    if (targetIds.has(ev.conceptId)) continue;
    let bestTarget: StudyMemoryConceptCandidate | null = null;
    let bestSim = 0;
    for (const tc of input.targetConcepts) {
      const { similarity } = computeConceptSemanticSimilarity(tc, {
        id: ev.conceptId,
        label: ev.conceptLabel,
        summary: ev.note || `${ev.conceptLabel} ${ev.topic}`,
        topic: ev.topic,
      });
      if (similarity > bestSim) {
        bestSim = similarity;
        bestTarget = tc;
      }
    }
    if (!bestTarget || bestSim < 0.22) continue;
    const dedupe = `sim:${ev.conceptId}:${bestTarget.id}`;
    if (seenKeys.has(dedupe)) continue;
    seenKeys.add(dedupe);
    callouts.push({
      id: `jit-sim-${ev.conceptId}-${callouts.length + 1}`,
      conceptId: bestTarget.id,
      conceptLabel: bestTarget.label,
      relatedConceptId: ev.conceptId,
      relatedConceptLabel: ev.conceptLabel,
      severity: 'info',
      source: 'semantic_sibling',
      headline: `Transfer insight from "${ev.conceptLabel}" (${Math.round(bestSim * 100)}% overlap)`,
      socraticPrompt: `Earlier on "${ev.conceptLabel}" (${ev.topic}), a slip occurred${ev.misconceptionTag ? ` (${ev.misconceptionTag.replace(/_/g, ' ')})` : ''}. Check if the same trap applies to "${bestTarget.label}".`,
      misconceptionTag: ev.misconceptionTag || 'none',
      hintTierSeen: ev.hintTier,
      wrongCount: 1,
      similarityScore: roundNum(bestSim, 3),
      ts: ev.ts,
    });
    if (callouts.length >= maxCallouts) break;
  }

  return callouts;
}
