import { predictQbatBudget } from "../data/qbat.js";
import { logSwallowed } from "../error-log.js";

type RouterRecord = Record<string, unknown>;

interface QuotaSummaryLike {
  pct5hTotal?: number;
  pct24hTotal?: number;
  pct5hAutonomous?: number;
  pct24hAutonomous?: number;
  allowAutonomous?: boolean;
  tier?: string;
  [key: string]: unknown;
}

interface QuotaTodayLike {
  key_count?: number;
  keyCount?: number;
  counts?: Record<string, unknown>;
  exhausted?: Record<string, unknown>;
  rpm_429s?: Record<string, unknown>;
  [key: string]: unknown;
}

interface QbatFeaturesLike {
  valid?: boolean;
  ambiguityRatio?: number;
  hasFilter?: boolean;
  filterSelectivity?: number;
  sigmaNearZero?: boolean;
  [key: string]: unknown;
}

interface RoutingContextVectorResult {
  vector: number[];
  rawFeatures?: number[];
  hardnessScore: number;
  ambiguityRatio?: number;
  selectivityPressure?: number;
  quotaPressure?: number;
  quotaSnapshot?: QuotaPressureSnapshot;
  isFinalSynthesis?: boolean;
  isMidLoopToolRound?: boolean;
  round?: number;
  source?: string;
}

interface ToolResponsePartLike {
  functionResponse?: {
    name?: string;
    response?: {
      result?: RouterRecord;
      [key: string]: unknown;
    } | RouterRecord;
    [key: string]: unknown;
  };
  functionCall?: unknown;
  [key: string]: unknown;
}

interface RoutingTurnLike {
  parts?: ToolResponsePartLike[];
  [key: string]: unknown;
}

interface StepRoleDiagnostics {
  hasLastToolResponses: boolean;
  lastToolCount: number;
  lastToolNames: string[];
  lastToolOutputChars: number;
  lastTurnHadError: boolean;
  hasSchemaOrValidationErr: boolean;
  hasDeepLogicOrSecurityErr: boolean;
  hasCodeExecOrPatch: boolean;
  recentErrorRounds: number;
  totalToolCalls: number;
}

interface StepRoleInfoLike {
  stepRole?: string;
  recommendedTier?: string;
  allowDowngrade?: boolean;
  forceEscalate?: boolean;
  confidence?: number;
  reason?: string;
  diagnostics?: StepRoleDiagnostics;
}

interface CscrScoreLike {
  model?: string;
  cscrScore?: number;
  [key: string]: unknown;
}

interface CscrDecisionLike {
  selectedModel?: string;
  modelScores?: CscrScoreLike[];
  [key: string]: unknown;
}

interface PersistedArmLike {
  A?: unknown[];
  AInv?: unknown[];
  b?: unknown[];
  pulls?: number;
  discountedPulls?: number;
  successes?: number;
  ewmaReward?: number;
  ewmaErrorRate?: number;
  ewmaLatencyMs?: number;
  recent429Score?: number;
  last429AtMs?: number;
  lastUsedAtMs?: number;
}

interface PersistedPilotStateLike {
  lambdaDual?: number;
  ewmaBurnRatio?: number;
  totalDecisions?: number;
  proactiveDowngrades?: number;
  lastDecision?: RouterRecord | null;
  arms?: Record<string, PersistedArmLike>;
}

interface PersistedCscrStateLike {
  totalRoutes?: number;
  roleDistribution?: Record<string, unknown>;
  prototypes?: Record<string, unknown>;
  experiences?: Array<{
    model?: string;
    stepRole?: string;
    z?: number[];
    reward?: number;
    ok?: boolean;
    atMs?: number;
  }>;
}

function toStringSet(raw: unknown): Set<string> {
  if (raw instanceof Set) return new Set<string>(raw);
  if (raw != null && typeof raw !== 'string' && typeof (raw as Iterable<string>)[Symbol.iterator] === 'function') {
    return new Set<string>(Array.from(raw as Iterable<string>));
  }
  return new Set<string>();
}


// ============================================================================
// PILOT + ParetoBandit quota-paced contextual bandit router (consolidated in cascade-routers.ts)
// ============================================================================

/**
 * Pure-ESM PILOT + ParetoBandit Quota-Paced Contextual Bandit Model Router.
 */


export const PILOT_ROUTER_VERSION = 1;
export const PILOT_CONTEXT_DIM = 8;

export interface PilotArmDefinition {
  model: string;
  tier: string;
  unitCost: number;
  priorQuality: number;
  latencyPriorMs: number;
  supportsXHigh: boolean;
  isFallback: boolean;
}

export const DEFAULT_PILOT_ARMS: PilotArmDefinition[] = [
  {
    model: 'gemini-4-hydrogen',
    tier: 'frontier',
    unitCost: 1.0,
    priorQuality: 0.94,
    latencyPriorMs: 25000,
    supportsXHigh: true,
    isFallback: false,
  },
  {
    model: 'gemini-3.8-flash',
    tier: 'flash',
    unitCost: 0.38,
    priorQuality: 0.81,
    latencyPriorMs: 12000,
    supportsXHigh: false,
    isFallback: true,
  },
  {
    model: 'gemini-3.6-flash',
    tier: 'flash',
    unitCost: 0.28,
    priorQuality: 0.76,
    latencyPriorMs: 10000,
    supportsXHigh: false,
    isFallback: true,
  },
  {
    model: 'gemini-3.5-flash-lite',
    tier: 'flash_lite',
    unitCost: 0.14,
    priorQuality: 0.64,
    latencyPriorMs: 1800,
    supportsXHigh: false,
    isFallback: true,
  },
  {
    model: 'gemini-3.1-flash-lite',
    tier: 'flash_lite',
    unitCost: 0.1,
    priorQuality: 0.58,
    latencyPriorMs: 1100,
    supportsXHigh: false,
    isFallback: true,
  },
];

export const DEFAULT_PILOT_CONFIG = {
  alpha: 0.42,
  lambda: 1.0,
  gamma: 0.94,
  dualStepSize: 0.35,
  maxDual: 2.5,
  targetBurnRate: 0.58,
  proactiveQuotaThreshold: 0.52,
  criticalQuotaThreshold: 0.95,
  hardQueryThreshold: 0.72,
  easyQueryThreshold: 0.5,
  errorPenaltyWeight: 0.68,
  latencyScaleMs: 14000,
  dailyPerKeyFrontierSoftCap: 16,
  dailyPerKeyTotalSoftCap: 45,
};

function clamp(v: unknown, min: number, max: number, fallback = min): number {
  const n = Number(v);
  if (!Number.isFinite(n)) return fallback;
  return Math.max(min, Math.min(max, n));
}

function makeIdentityMatrix(dim: number, scale = 1.0): number[] {
  const m = new Array<number>(dim * dim).fill(0);
  for (let i = 0; i < dim; i++) {
    m[i * dim + i] = scale;
  }
  return m;
}

function dot(a: number[], b: number[]): number {
  let s = 0;
  for (let i = 0; i < a.length; i++) s += a[i] * b[i];
  return s;
}

function matVec(mat: number[], vec: number[], dim: number): number[] {
  const out = new Array<number>(dim).fill(0);
  for (let r = 0; r < dim; r++) {
    let s = 0;
    const rowOff = r * dim;
    for (let c = 0; c < dim; c++) {
      s += mat[rowOff + c] * vec[c];
    }
    out[r] = s;
  }
  return out;
}

/**
 * Exact Sherman-Morrison rank-1 update with optional ParetoBandit geometric forgetting.
 */
export function shermanMorrisonRankOneUpdate(
  invMatrix: number[],
  vec: number[],
  forgettingGamma = 1.0,
  regLambda = 1.0
): number[] {
  const dim = vec.length;
  const gamma = clamp(forgettingGamma, 0.5, 1.0, 1.0);
  const invBase = new Array<number>(dim * dim);
  if (gamma < 0.999999) {
    const scale = 1 / gamma;
    const floorCap = 1 / Math.max(1e-4, Number(regLambda) || 1.0);
    for (let i = 0; i < dim * dim; i++) {
      invBase[i] = invMatrix[i] * scale;
    }
    for (let i = 0; i < dim; i++) {
      const idx = i * dim + i;
      if (invBase[idx] > floorCap * 4) {
        invBase[idx] = floorCap * 4;
      }
    }
  } else {
    for (let i = 0; i < dim * dim; i++) invBase[i] = invMatrix[i];
  }

  const invX = matVec(invBase, vec, dim);
  const denom = 1 + Math.max(0, dot(vec, invX));
  const out = new Array<number>(dim * dim);
  for (let r = 0; r < dim; r++) {
    const rowOff = r * dim;
    const ir = invX[r];
    for (let c = 0; c < dim; c++) {
      out[rowOff + c] = invBase[rowOff + c] - (ir * invX[c]) / denom;
    }
  }
  return out;
}

/**
 * Exact Gauss-Jordan linear solve for small d x d (d = 8) SPD matrices.
 */
export function solveLinearSystem(A: number[], b: number[]): number[] {
  const n = b.length;
  const aug: number[][] = new Array(n);
  for (let r = 0; r < n; r++) {
    const row = new Array<number>(n + 1);
    const off = r * n;
    for (let c = 0; c < n; c++) row[c] = Number(A[off + c] || 0);
    row[n] = Number(b[r] || 0);
    aug[r] = row;
  }

  for (let col = 0; col < n; col++) {
    let pivotRow = col;
    let pivotAbs = Math.abs(aug[col][col]);
    for (let r = col + 1; r < n; r++) {
      const val = Math.abs(aug[r][col]);
      if (val > pivotAbs) {
        pivotAbs = val;
        pivotRow = r;
      }
    }
    if (pivotRow !== col) {
      const tmp = aug[col];
      aug[col] = aug[pivotRow];
      aug[pivotRow] = tmp;
    }
    const rawDiag = aug[col][col];
    const diag = !Number.isFinite(rawDiag) || Math.abs(rawDiag) < 1e-9 ? (rawDiag < 0 ? -1e-9 : 1e-9) : rawDiag;
    for (let c = col; c <= n; c++) aug[col][c] /= diag;
    for (let r = 0; r < n; r++) {
      if (r === col) continue;
      const factor = aug[r][col];
      if (factor === 0) continue;
      for (let c = col; c <= n; c++) {
        aug[r][c] -= factor * aug[col][c];
      }
    }
  }
  return aug.map(row => row[n]);
}

/**
 * Exact Gauss-Jordan inversion for small d x d (d = 8) SPD matrices.
 */
export function invertSpdMatrix(A: number[], dim: number, regLambda = 1.0): number[] {
  const n = Math.max(1, Math.trunc(dim));
  const aug: number[][] = new Array(n);
  for (let r = 0; r < n; r++) {
    const row = new Array<number>(n * 2).fill(0);
    const off = r * n;
    for (let c = 0; c < n; c++) row[c] = Number(A[off + c] || 0);
    row[n + r] = 1;
    aug[r] = row;
  }

  for (let col = 0; col < n; col++) {
    let pivotRow = col;
    let pivotAbs = Math.abs(aug[col][col]);
    for (let r = col + 1; r < n; r++) {
      const val = Math.abs(aug[r][col]);
      if (val > pivotAbs) {
        pivotAbs = val;
        pivotRow = r;
      }
    }
    if (pivotRow !== col) {
      const tmp = aug[col];
      aug[col] = aug[pivotRow];
      aug[pivotRow] = tmp;
    }
    if (!Number.isFinite(aug[col][col]) || Math.abs(aug[col][col]) < 1e-9) {
      return makeIdentityMatrix(n, 1 / Math.max(1e-4, Number(regLambda) || 1.0));
    }
    const diag = aug[col][col];
    for (let c = 0; c < n * 2; c++) aug[col][c] /= diag;
    for (let r = 0; r < n; r++) {
      if (r === col) continue;
      const factor = aug[r][col];
      if (factor === 0) continue;
      for (let c = 0; c < n * 2; c++) {
        aug[r][c] -= factor * aug[col][c];
      }
    }
  }

  const out = new Array<number>(n * n);
  for (let r = 0; r < n; r++) {
    const off = r * n;
    for (let c = 0; c < n; c++) {
      out[off + c] = aug[r][n + c];
    }
  }
  return out;
}

export function normalizeModelTierInfo(
  model: string,
  catalog: PilotArmDefinition[] = DEFAULT_PILOT_ARMS
): PilotArmDefinition {
  const clean = String(model || '').trim().toLowerCase();
  const list = Array.isArray(catalog) && catalog.length ? catalog : DEFAULT_PILOT_ARMS;
  const found = list.find(a => String(a.model || '').toLowerCase() === clean);
  if (found) return { ...found };

  if (/flash-lite/.test(clean)) {
    return {
      model: String(model || '').trim(),
      tier: 'flash_lite',
      unitCost: 0.14,
      priorQuality: 0.62,
      latencyPriorMs: 1300,
      supportsXHigh: false,
      isFallback: true,
    };
  }
  if (/flash/.test(clean)) {
    return {
      model: String(model || '').trim(),
      tier: 'flash',
      unitCost: 0.34,
      priorQuality: 0.78,
      latencyPriorMs: 2500,
      supportsXHigh: false,
      isFallback: true,
    };
  }
  return {
    model: String(model || '').trim() || 'gemini-4-hydrogen',
    tier: 'frontier',
    unitCost: 1.0,
    priorQuality: 0.92,
    latencyPriorMs: 6500,
    supportsXHigh: /hydrogen/.test(clean),
    isFallback: false,
  };
}

export interface QuotaPressureSnapshot {
  pressure: number;
  rollingPressure: number;
  autonomousPressure: number;
  todayPressure: number;
  isTight: boolean;
  isCritical: boolean;
  tier: string;
  allowAutonomous: boolean;
  exhaustedModels: string[];
  rpm429Counts: Record<string, number>;
}

/**
 * Combine workspace rolling quotaSummary and tracker/quota_today.json counts
 * into a single normalized [0, 1] quota pressure snapshot.
 */
export function computeQuotaPressureSnapshot({
  quotaSummary = null,
  quotaToday = null,
  policy = DEFAULT_PILOT_CONFIG,
}: {
  quotaSummary?: QuotaSummaryLike | null;
  quotaToday?: QuotaTodayLike | null;
  policy?: Partial<typeof DEFAULT_PILOT_CONFIG>;
} = {}): QuotaPressureSnapshot {
  const cfg = { ...DEFAULT_PILOT_CONFIG, ...(policy || {}) };
  let rollingPressure = 0;
  let autonomousPressure = 0;
  let tier = 'nominal';
  let allowAutonomous = true;

  if (quotaSummary && typeof quotaSummary === 'object') {
    const p5h = clamp(quotaSummary.pct5hTotal, 0, 1, 0);
    const p24h = clamp(quotaSummary.pct24hTotal, 0, 1, 0);
    const p5a = clamp(quotaSummary.pct5hAutonomous, 0, 1, 0);
    const p24a = clamp(quotaSummary.pct24hAutonomous, 0, 1, 0);
    rollingPressure = Math.max(p5h, p24h);
    autonomousPressure = Math.max(p5a, p24a);
    if (typeof quotaSummary.allowAutonomous === 'boolean') {
      allowAutonomous = quotaSummary.allowAutonomous;
    }
    if (typeof quotaSummary.tier === 'string' && quotaSummary.tier) {
      tier = quotaSummary.tier;
    }
  }

  let todayPressure = 0;
  const exhaustedModels = new Set<string>();
  const rpm429Counts: Record<string, number> = {};
  if (quotaToday && typeof quotaToday === 'object') {
    const keyCount = Math.max(1, Number(quotaToday.key_count ?? quotaToday.keyCount ?? 1));
    const counts = quotaToday.counts && typeof quotaToday.counts === 'object' ? quotaToday.counts : {};
    let frontierCalls = 0;
    let totalCalls = 0;
    for (const [m, rawCnt] of Object.entries(counts)) {
      const cnt = Math.max(0, Number(rawCnt) || 0);
      totalCalls += cnt;
      if (/hydrogen|pro|ultra|frontier/i.test(m)) {
        frontierCalls += cnt;
      }
    }
    const frontierRatio = frontierCalls / Math.max(1, keyCount * cfg.dailyPerKeyFrontierSoftCap);
    const totalRatio = totalCalls / Math.max(1, keyCount * cfg.dailyPerKeyTotalSoftCap);
    todayPressure = clamp(Math.max(frontierRatio, totalRatio), 0, 1, 0);

    if (quotaToday.exhausted && typeof quotaToday.exhausted === 'object') {
      for (const [m, val] of Object.entries(quotaToday.exhausted)) {
        if (val === true || (typeof val === 'number' && val > 0) || (typeof val === 'string' && val.length > 0)) {
          exhaustedModels.add(String(m).trim());
        }
      }
    }
    if (quotaToday.rpm_429s && typeof quotaToday.rpm_429s === 'object') {
      for (const [m, val] of Object.entries(quotaToday.rpm_429s)) {
        const c = Math.max(0, Number(val) || 0);
        if (c > 0) rpm429Counts[String(m).trim()] = c;
      }
    }
    if (exhaustedModels.has('gemini-4-hydrogen')) {
      todayPressure = Math.max(todayPressure, 0.92);
    }
  }

  const peakTotal = Math.max(rollingPressure, todayPressure);
  const pressure = clamp(Math.max(peakTotal, autonomousPressure * 0.95), 0, 1, 0);
  const normTier = String(tier || '').trim().toLowerCase();
  if (!normTier || normTier === 'nominal' || normTier === 'normal' || normTier === 'ok' || normTier === 'healthy') {
    if (pressure >= cfg.criticalQuotaThreshold || !allowAutonomous) tier = 'exhausted';
    else if (pressure >= 0.85) tier = 'throttled';
    else if (pressure >= cfg.proactiveQuotaThreshold) tier = 'conserving';
  }

  return {
    pressure: Number(pressure.toFixed(4)),
    rollingPressure: Number(rollingPressure.toFixed(4)),
    autonomousPressure: Number(autonomousPressure.toFixed(4)),
    todayPressure: Number(todayPressure.toFixed(4)),
    isTight: pressure >= cfg.proactiveQuotaThreshold,
    isCritical: pressure >= cfg.criticalQuotaThreshold,
    tier,
    allowAutonomous,
    exhaustedModels: Array.from(exhaustedModels),
    rpm429Counts,
  };
}

/**
 * Lexical/structural fallback hardness estimator when QBAT D_1(q)/sigma(q) features
 * have not been extracted yet.
 */
export function estimateLexicalQueryHardness(
  taskQuery = '',
  { promptChars = 0, toolCount = 0 } = {}
): { hardnessScore: number; ambiguityRatio: number; source: string } {
  const q = String(taskQuery || '').trim();
  const low = q.toLowerCase();
  if (!q) {
    return { hardnessScore: 0.35, ambiguityRatio: 1.0, source: 'lexical_empty' };
  }

  let score = 0.22;
  const wordCount = q.split(/\s+/).filter(Boolean).length;
  if (wordCount >= 18) score += 0.14;
  if (wordCount >= 40) score += 0.12;
  if (promptChars >= 12000) score += 0.1;

  if (/(compare|contrast|trade[-\s]?off|synthesize|reconcile|contradict|prove|derive|diagnose|debug|architect|across all|multi-hop|root cause|why did)/i.test(low)) {
    score += 0.28;
  }
  if (/(analyze|explain in detail|step by step|design|implement|refactor|security|theorem|lemma|differential)/i.test(low)) {
    score += 0.18;
  }
  if (/^(what is|define|list|summarize|format|convert|translate|who is|when was)\b/i.test(low) && wordCount < 14) {
    score -= 0.14;
  }
  if (toolCount > 6) score += 0.06;

  const hardnessScore = clamp(score, 0.05, 0.95, 0.35);
  const ambiguityRatio = Number((0.4 + hardnessScore * 3.8).toFixed(4));
  return {
    hardnessScore: Number(hardnessScore.toFixed(4)),
    ambiguityRatio,
    source: 'lexical',
  };
}

/**
 * Build the normalized d=8 contextual feature vector x in R^8 for LinUCB & ParetoBandit.
 */
export function extractRoutingContextVector({
  qbatFeatures = null,
  taskQuery = '',
  round = 0,
  isFinalSynthesis = false,
  hasToolResults = false,
  promptChars = 0,
  toolCount = 0,
  threadRole = 'worker',
  quotaSummary = null,
  quotaToday = null,
  quotaPressureSnapshot = null,
}: {
  qbatFeatures?: QbatFeaturesLike | null;
  taskQuery?: string;
  round?: number;
  isFinalSynthesis?: boolean;
  hasToolResults?: boolean;
  promptChars?: number;
  toolCount?: number;
  threadRole?: string;
  quotaSummary?: QuotaSummaryLike | null;
  quotaToday?: QuotaTodayLike | null;
  quotaPressureSnapshot?: QuotaPressureSnapshot | null;
} = {}) {
  const quotaSnap =
    quotaPressureSnapshot && typeof quotaPressureSnapshot.pressure === 'number'
      ? quotaPressureSnapshot
      : computeQuotaPressureSnapshot({ quotaSummary, quotaToday });

  let hardnessScore = 0.4;
  let ambiguityRatio = 1.2;
  let selectivityPressure = 0;
  let source = 'default';

  if (qbatFeatures && qbatFeatures.valid) {
    const pred = predictQbatBudget(qbatFeatures);
    hardnessScore = clamp(pred.hardnessScore, 0, 1, 0.5);
    ambiguityRatio = clamp(qbatFeatures.ambiguityRatio, 0, 12, 1.5);
    selectivityPressure = qbatFeatures.hasFilter
      ? clamp(1 - Number(qbatFeatures.filterSelectivity ?? 1), 0, 1, 0)
      : 0;
    source = 'qbat';
  } else {
    const lex = estimateLexicalQueryHardness(taskQuery, { promptChars, toolCount });
    hardnessScore = lex.hardnessScore;
    ambiguityRatio = lex.ambiguityRatio;
    source = lex.source;
  }

  const cleanRound = Math.max(0, Math.round(Number(round || 0)));
  const finalSyn = Boolean(isFinalSynthesis || String(threadRole || '').toLowerCase() === 'coordinator');
  const midLoop = !finalSyn && (cleanRound > 0 || Boolean(hasToolResults));
  const ambiguityPressure = clamp(ambiguityRatio / 5.5, 0, 1, 0.25);
  const promptScale = clamp(Math.log1p(Math.max(0, Number(promptChars || 0)) / 2000) / Math.log1p(32), 0, 1, 0.15);

  const raw = [
    1.0,
    hardnessScore,
    ambiguityPressure,
    selectivityPressure,
    finalSyn ? 1.0 : 0.0,
    midLoop ? 1.0 : 0.0,
    promptScale,
    quotaSnap.pressure,
  ];
  let normSq = 0;
  for (let i = 0; i < raw.length; i++) normSq += raw[i] * raw[i];
  const invNorm = normSq > 1e-9 ? 1 / Math.sqrt(normSq) : 1;
  const vector = raw.map(v => Number((v * invNorm).toFixed(6)));

  return {
    vector,
    rawFeatures: raw,
    hardnessScore: Number(hardnessScore.toFixed(4)),
    ambiguityRatio: Number(ambiguityRatio.toFixed(4)),
    selectivityPressure: Number(selectivityPressure.toFixed(4)),
    quotaPressure: quotaSnap.pressure,
    quotaSnapshot: quotaSnap,
    isFinalSynthesis: finalSyn,
    isMidLoopToolRound: midLoop,
    round: cleanRound,
    source,
  };
}

interface ArmState {
  model: string;
  tier: string;
  unitCost: number;
  priorQuality: number;
  latencyPriorMs: number;
  A: number[];
  AInv: number[];
  b: number[];
  pulls: number;
  discountedPulls: number;
  successes: number;
  ewmaReward: number;
  ewmaErrorRate: number;
  ewmaLatencyMs: number;
  recent429Score: number;
  last429AtMs: number;
  lastUsedAtMs: number;
}

/**
 * Create a persistent PILOT + ParetoBandit contextual bandit model router.
 */
export function createPilotBanditRouter({
  initialState = null,
  persistFn = null,
  nowFn = () => Date.now(),
  config = {},
  armCatalog = DEFAULT_PILOT_ARMS,
}: {
  initialState?: PersistedPilotStateLike | null;
  persistFn?: ((state: RouterRecord) => void) | null;
  nowFn?: () => number;
  config?: Partial<typeof DEFAULT_PILOT_CONFIG>;
  armCatalog?: PilotArmDefinition[];
} = {}) {
  const cfg = { ...DEFAULT_PILOT_CONFIG, ...(config || {}) };
  const dim = PILOT_CONTEXT_DIM;
  const regLambda = Math.max(0.05, Number(cfg.lambda) || 1.0);
  const gamma = clamp(cfg.gamma, 0.5, 1.0, 0.94);

  let lambdaDual = 0;
  let ewmaBurnRatio = 0.5;
  let totalDecisions = 0;
  let proactiveDowngrades = 0;
  let lastDecision: RouterRecord | null = null;

  const arms = new Map<string, ArmState>();

  const createEmptyArmState = (model: string): ArmState => {
    const meta = normalizeModelTierInfo(model, armCatalog);
    return {
      model: meta.model,
      tier: meta.tier,
      unitCost: meta.unitCost,
      priorQuality: meta.priorQuality,
      latencyPriorMs: meta.latencyPriorMs,
      A: makeIdentityMatrix(dim, regLambda),
      AInv: makeIdentityMatrix(dim, 1 / regLambda),
      b: new Array<number>(dim).fill(0),
      pulls: 0,
      discountedPulls: 0,
      successes: 0,
      ewmaReward: meta.priorQuality,
      ewmaErrorRate: 0,
      ewmaLatencyMs: meta.latencyPriorMs,
      recent429Score: 0,
      last429AtMs: 0,
      lastUsedAtMs: 0,
    };
  };

  for (const armDef of armCatalog) {
    arms.set(armDef.model, createEmptyArmState(armDef.model));
  }

  const getOrCreateArm = (model: string): ArmState | null => {
    const clean = String(model || '').trim();
    if (!clean) return null;
    if (!arms.has(clean)) {
      arms.set(clean, createEmptyArmState(clean));
    }
    return arms.get(clean)!;
  };

  const serialize = () => {
    const serializedArms: RouterRecord = {};
    for (const [m, st] of arms.entries()) {
      serializedArms[m] = {
        model: st.model,
        tier: st.tier,
        unitCost: st.unitCost,
        priorQuality: st.priorQuality,
        A: st.A.map(v => Number(v.toFixed(6))),
        AInv: st.AInv.map(v => Number(v.toFixed(6))),
        b: st.b.map(v => Number(v.toFixed(6))),
        pulls: st.pulls,
        discountedPulls: Number(st.discountedPulls.toFixed(4)),
        successes: st.successes,
        ewmaReward: Number(st.ewmaReward.toFixed(5)),
        ewmaErrorRate: Number(st.ewmaErrorRate.toFixed(5)),
        ewmaLatencyMs: Math.round(st.ewmaLatencyMs),
        recent429Score: Number(st.recent429Score.toFixed(4)),
        last429AtMs: st.last429AtMs,
        lastUsedAtMs: st.lastUsedAtMs,
      };
    }
    return {
      version: PILOT_ROUTER_VERSION,
      dim,
      lambdaDual: Number(lambdaDual.toFixed(5)),
      ewmaBurnRatio: Number(ewmaBurnRatio.toFixed(5)),
      totalDecisions,
      proactiveDowngrades,
      lastDecision,
      arms: serializedArms,
      updatedAtMs: nowFn(),
    };
  };

  const persist = () => {
    if (typeof persistFn === 'function') {
      try {
        persistFn(serialize());
      } catch (err) {
        console.warn('[pilot-bandit-router] persist failed:', err instanceof Error ? err.message : String(err));
      }
    }
  };

  const loadState = (raw: PersistedPilotStateLike | null | undefined) => {
    if (!raw || typeof raw !== 'object') return;
    if (Number.isFinite(Number(raw.lambdaDual))) {
      lambdaDual = clamp(raw.lambdaDual, 0, cfg.maxDual, 0);
    }
    if (Number.isFinite(Number(raw.ewmaBurnRatio))) {
      ewmaBurnRatio = clamp(raw.ewmaBurnRatio, 0, 2, 0.5);
    }
    if (Number.isFinite(Number(raw.totalDecisions))) {
      totalDecisions = Math.max(0, Math.trunc(Number(raw.totalDecisions)));
    }
    if (Number.isFinite(Number(raw.proactiveDowngrades))) {
      proactiveDowngrades = Math.max(0, Math.trunc(Number(raw.proactiveDowngrades)));
    }
    if (raw.lastDecision && typeof raw.lastDecision === 'object') {
      lastDecision = { ...raw.lastDecision };
    }
    if (raw.arms && typeof raw.arms === 'object') {
      for (const [m, savedArm] of Object.entries(raw.arms)) {
        if (!savedArm || typeof savedArm !== 'object') continue;
        const target = getOrCreateArm(m);
        if (!target) continue;
        if (Array.isArray(savedArm.A) && savedArm.A.length === dim * dim) {
          target.A = savedArm.A.map((v: unknown) => (Number.isFinite(Number(v)) ? Number(v) : 0));
          target.AInv = invertSpdMatrix(target.A, dim, regLambda);
        } else if (Array.isArray(savedArm.AInv) && savedArm.AInv.length === dim * dim) {
          target.AInv = savedArm.AInv.map((v: unknown) => (Number.isFinite(Number(v)) ? Number(v) : 0));
        }
        if (Array.isArray(savedArm.b) && savedArm.b.length === dim) {
          target.b = savedArm.b.map((v: unknown) => (Number.isFinite(Number(v)) ? Number(v) : 0));
        }
        target.pulls = Math.max(0, Math.trunc(Number(savedArm.pulls || 0)));
        target.discountedPulls = Math.max(0, Number(savedArm.discountedPulls || 0));
        target.successes = Math.max(0, Math.trunc(Number(savedArm.successes || 0)));
        target.ewmaReward = clamp(savedArm.ewmaReward, 0, 1, target.priorQuality);
        target.ewmaErrorRate = clamp(savedArm.ewmaErrorRate, 0, 1, 0);
        target.ewmaLatencyMs = Math.max(100, Number(savedArm.ewmaLatencyMs || target.latencyPriorMs));
        target.recent429Score = clamp(savedArm.recent429Score, 0, 5, 0);
        target.last429AtMs = Math.max(0, Number(savedArm.last429AtMs || 0));
        target.lastUsedAtMs = Math.max(0, Number(savedArm.lastUsedAtMs || 0));
      }
    }
  };

  if (initialState) loadState(initialState);

  const scoreArm = (
    arm: ArmState,
    ctx: RoutingContextVectorResult,
    effectiveDual: number,
    quotaSnap: QuotaPressureSnapshot,
    now: number,
    cscrScoreObj: CscrScoreLike | null = null,
    stepRoleInfo: StepRoleInfoLike | null = null
  ) => {
    const x: number[] = ctx.vector;
    const theta = matVec(arm.AInv, arm.b, dim);
    const linMean = clamp(dot(theta, x), 0, 1.15, arm.ewmaReward);
    const invX = matVec(arm.AInv, x, dim);
    const variance = Math.max(0, dot(x, invX));
    const ucbBonus = clamp(cfg.alpha * Math.sqrt(variance), 0, 0.75, 0.2);

    const priorWeight = 1 / (1 + arm.discountedPulls / 2.5);
    const blendedMean = priorWeight * arm.priorQuality + (1 - priorWeight) * linMean;

    let taskAffinity = 0;
    if (arm.tier === 'frontier') {
      taskAffinity += ctx.isFinalSynthesis ? 0.18 : 0;
      taskAffinity += ctx.hardnessScore >= cfg.hardQueryThreshold ? 0.22 : 0;
      if (stepRoleInfo?.forceEscalate || stepRoleInfo?.recommendedTier === 'frontier') {
        taskAffinity += 0.2;
      }
    } else if (arm.tier === 'flash' && !ctx.isFinalSynthesis && ctx.hardnessScore <= 0.65) {
      taskAffinity += 0.06;
      if (stepRoleInfo?.recommendedTier === 'flash') taskAffinity += 0.22;
    } else if (arm.tier === 'flash_lite' && ctx.isMidLoopToolRound && ctx.hardnessScore <= cfg.easyQueryThreshold) {
      taskAffinity += 0.1;
      if (stepRoleInfo?.recommendedTier === 'flash_lite') taskAffinity += 0.28;
    } else if (stepRoleInfo?.recommendedTier === 'flash_lite' && arm.tier === 'flash_lite') {
      taskAffinity += 0.28;
    }

    const cscrAffinity = cscrScoreObj ? clamp(Number(cscrScoreObj.cscrScore || 0) * 0.42, -0.35, 0.6, 0) : 0;
    const qualityUcb = clamp(blendedMean + ucbBonus + taskAffinity + cscrAffinity, 0, 1.65, blendedMean);

    const age429Ms = arm.last429AtMs > 0 ? Math.max(0, now - arm.last429AtMs) : Infinity;
    const decayed429 = Number.isFinite(age429Ms) ? arm.recent429Score * Math.exp(-age429Ms / 300_000) : 0;
    const today429Count = Number(quotaSnap.rpm429Counts?.[arm.model] || 0);
    const reliabilityPenalty = clamp(
      arm.ewmaErrorRate * cfg.errorPenaltyWeight + decayed429 * 0.22 + Math.min(0.4, today429Count * 0.08),
      0,
      1.2,
      0
    );

    const budgetPenalty = effectiveDual * arm.unitCost;
    const scalarizedScore = qualityUcb - budgetPenalty - reliabilityPenalty;

    return {
      model: arm.model,
      tier: arm.tier,
      unitCost: arm.unitCost,
      qualityUcb: Number(qualityUcb.toFixed(4)),
      blendedMean: Number(blendedMean.toFixed(4)),
      ucbBonus: Number(ucbBonus.toFixed(4)),
      cscrAffinity: Number(cscrAffinity.toFixed(4)),
      budgetPenalty: Number(budgetPenalty.toFixed(4)),
      reliabilityPenalty: Number(reliabilityPenalty.toFixed(4)),
      scalarizedScore: Number(scalarizedScore.toFixed(4)),
      ewmaLatencyMs: Math.round(arm.ewmaLatencyMs),
      ewmaErrorRate: Number(arm.ewmaErrorRate.toFixed(4)),
      pulls: arm.pulls,
    };
  };

  /**
   * Solve the online primal-dual Multi-Choice Knapsack selection across candidate models.
   */
  const selectModelCascade = ({
    primaryModel = 'gemini-4-hydrogen',
    fallbackModels = [],
    skippedModels = null,
    routingContext = null,
    qbatFeatures = null,
    taskQuery = '',
    round = 0,
    isFinalSynthesis = false,
    hasToolResults = false,
    promptChars = 0,
    toolCount = 0,
    threadRole = 'worker',
    quotaSummary = null,
    quotaToday = null,
    stepRoleInfo = null,
    cscrDecision = null,
  }: {
    primaryModel?: string;
    fallbackModels?: string[];
    skippedModels?: Iterable<string> | null;
    routingContext?: RoutingContextVectorResult | null;
    qbatFeatures?: QbatFeaturesLike | null;
    taskQuery?: string;
    round?: number;
    isFinalSynthesis?: boolean;
    hasToolResults?: boolean;
    promptChars?: number;
    toolCount?: number;
    threadRole?: string;
    quotaSummary?: QuotaSummaryLike | null;
    quotaToday?: QuotaTodayLike | null;
    stepRoleInfo?: StepRoleInfoLike | null;
    cscrDecision?: CscrDecisionLike | null;
  } = {}) => {
    const now = nowFn();
    const skipSet = toStringSet(skippedModels);

    const ctx =
      routingContext && Array.isArray(routingContext.vector) && routingContext.vector.length === dim
        ? routingContext
        : extractRoutingContextVector({
            qbatFeatures,
            taskQuery,
            round,
            isFinalSynthesis,
            hasToolResults,
            promptChars,
            toolCount,
            threadRole,
            quotaSummary,
            quotaToday,
          });

    const quotaSnap: QuotaPressureSnapshot = ctx.quotaSnapshot || computeQuotaPressureSnapshot({ quotaSummary, quotaToday });
    const exhaustedSet = new Set<string>(quotaSnap.exhaustedModels || []);

    const candidateList: string[] = [];
    const seen = new Set<string>();
    for (const rawM of [primaryModel, ...(Array.isArray(fallbackModels) ? fallbackModels : [])]) {
      const m = String(rawM || '').trim();
      if (!m || seen.has(m)) continue;
      seen.add(m);
      candidateList.push(m);
    }

    const activeCandidates = candidateList.filter(m => !skipSet.has(m) && !exhaustedSet.has(m));
    const eligibleModels = activeCandidates.length ? activeCandidates : candidateList.filter(m => !skipSet.has(m));
    const finalPool = eligibleModels.length ? eligibleModels : candidateList;

    const qP = quotaSnap.pressure;
    const instantaneousDual =
      qP >= cfg.criticalQuotaThreshold
        ? 1.45
        : qP >= 0.85
          ? 0.95
          : qP >= cfg.proactiveQuotaThreshold
            ? 0.45 + (qP - cfg.proactiveQuotaThreshold) * 1.4
            : qP * 0.18;
    const effectiveDual = clamp(Math.max(lambdaDual, instantaneousDual), 0, cfg.maxDual, 0);
    const knapsackBudget = Number(clamp(1.0 - 0.85 * qP, 0.14, 1.0, 1.0).toFixed(3));

    const cscrMap = new Map<string, CscrScoreLike>();
    if (Array.isArray(cscrDecision?.modelScores)) {
      for (const item of cscrDecision.modelScores) {
        if (item?.model) cscrMap.set(item.model, item);
      }
    }

    const scored = finalPool.map(m => {
      const arm = getOrCreateArm(m)!;
      return scoreArm(arm, ctx, effectiveDual, quotaSnap, now, cscrMap.get(m) || null, stepRoleInfo);
    });

    const primaryInfo = normalizeModelTierInfo(primaryModel, armCatalog);
    const primaryHealthy =
      finalPool.includes(primaryModel) &&
      !exhaustedSet.has(primaryModel) &&
      !skipSet.has(primaryModel);
    const primaryArm = arms.get(primaryModel);
    const primaryDegraded =
      primaryArm &&
      ((primaryArm.ewmaErrorRate >= 0.45 && primaryArm.pulls >= 2) ||
        (primaryArm.recent429Score >= 1.2 && now - primaryArm.last429AtMs < 180_000));

    const protectForHardness =
      ctx.hardnessScore >= cfg.hardQueryThreshold || Boolean(qbatFeatures?.sigmaNearZero);
    const protectForSynthesis = Boolean(ctx.isFinalSynthesis);
    const roleRequiresFrontier = Boolean(
      stepRoleInfo &&
        (stepRoleInfo.forceEscalate || stepRoleInfo.recommendedTier === 'frontier')
    );
    const roleProactiveSubtaskDelegation = Boolean(
      stepRoleInfo?.allowDowngrade &&
        (stepRoleInfo.recommendedTier === 'flash_lite' || stepRoleInfo.recommendedTier === 'flash')
    );
    const quotaAllowsReserve = !quotaSnap.isCritical && !(exhaustedSet.has(primaryModel));
    const isModelDegraded = (modelName: string) => {
      const mArm = arms.get(modelName);
      return Boolean(
        mArm &&
          ((mArm.ewmaErrorRate >= 0.45 && mArm.pulls >= 2) ||
            (mArm.recent429Score >= 1.2 && now - mArm.last429AtMs < 180_000))
      );
    };
    const isModelHealthy = (modelName: string) =>
      finalPool.includes(modelName) &&
      !exhaustedSet.has(modelName) &&
      !skipSet.has(modelName) &&
      !isModelDegraded(modelName);

    const needsFrontier = protectForHardness || protectForSynthesis || roleRequiresFrontier;
    let pinnedFrontierModel = '';
    if (needsFrontier && (quotaAllowsReserve || roleRequiresFrontier)) {
      if (primaryInfo.tier === 'frontier' && primaryHealthy && !primaryDegraded && quotaAllowsReserve) {
        pinnedFrontierModel = primaryModel;
      } else {
        const healthyFrontiers = scored
          .filter(s => normalizeModelTierInfo(s.model, armCatalog).tier === 'frontier' && isModelHealthy(s.model))
          .sort((a, b) => b.scalarizedScore - a.scalarizedScore);
        if (healthyFrontiers.length > 0) {
          pinnedFrontierModel = healthyFrontiers[0].model;
        } else if (roleRequiresFrontier) {
          const fallbackFrontiers = scored
            .filter(s => normalizeModelTierInfo(s.model, armCatalog).tier === 'frontier' && !skipSet.has(s.model))
            .sort((a, b) => b.scalarizedScore - a.scalarizedScore);
          if (fallbackFrontiers.length > 0) {
            pinnedFrontierModel = fallbackFrontiers[0].model;
          }
        }
      }
    }

    let ordered = [...scored].sort((a, b) => b.scalarizedScore - a.scalarizedScore);
    let decisionReason = 'pilot_bandit_knapsack';

    if (pinnedFrontierModel) {
      ordered = [
        ...scored.filter(s => s.model === pinnedFrontierModel),
        ...scored.filter(s => s.model !== pinnedFrontierModel).sort((a, b) => b.scalarizedScore - a.scalarizedScore),
      ];
      decisionReason = protectForSynthesis
        ? 'reserve_frontier_final_synthesis'
        : stepRoleInfo?.forceEscalate
          ? 'router_r1_error_escalation'
          : roleRequiresFrontier
            ? `router_r1_${stepRoleInfo?.stepRole || 'general_reasoning'}`
            : 'reserve_frontier_high_hardness';
    } else if (roleProactiveSubtaskDelegation && cscrDecision?.selectedModel && !primaryDegraded) {
      const cscrTop = cscrDecision.selectedModel;
      const topScoreItem = ordered[0];
      if (topScoreItem?.model === primaryModel && cscrTop !== primaryModel && finalPool.includes(cscrTop)) {
        ordered = [
          ...scored.filter(s => s.model === cscrTop),
          ...scored.filter(s => s.model !== cscrTop).sort((a, b) => b.scalarizedScore - a.scalarizedScore),
        ];
      }
      decisionReason = `router_r1_cscr_${stepRoleInfo?.stepRole || 'general_reasoning'}`;
    } else if (primaryHealthy && !primaryDegraded && !quotaSnap.isTight && qP < 0.35 && effectiveDual < 0.35) {
      ordered = [
        ...scored.filter(s => s.model === primaryModel),
        ...scored.filter(s => s.model !== primaryModel).sort((a, b) => b.scalarizedScore - a.scalarizedScore),
      ];
      decisionReason = 'nominal_quota_primary';
    } else if (primaryDegraded && ordered[0]?.model !== primaryModel) {
      decisionReason = 'pareto_nonstationary_shift';
    } else if (ordered[0]?.model !== primaryModel) {
      decisionReason = quotaSnap.isTight ? 'pilot_quota_paced_conserve' : 'pilot_bandit_efficiency';
    }

    const orderedModels: string[] = [];
    for (const item of ordered) orderedModels.push(item.model);
    for (const m of candidateList) {
      if (!orderedModels.includes(m) && !skipSet.has(m)) orderedModels.push(m);
    }

    const selectedModel = orderedModels[0] || primaryModel;
    const switchedFromPrimary = Boolean(selectedModel && primaryInfo.model && selectedModel !== primaryModel);

    totalDecisions += 1;
    if (switchedFromPrimary) proactiveDowngrades += 1;

    lastDecision = {
      atMs: now,
      round: ctx.round,
      selectedModel,
      primaryModel,
      switchedFromPrimary,
      decisionReason,
      hardnessScore: ctx.hardnessScore,
      quotaPressure: qP,
      effectiveDual: Number(effectiveDual.toFixed(4)),
      knapsackBudget,
      isFinalSynthesis: ctx.isFinalSynthesis,
    };

    return {
      selectedModel,
      orderedModels,
      switchedFromPrimary,
      decisionReason,
      dualLambda: Number(lambdaDual.toFixed(4)),
      effectiveDual: Number(effectiveDual.toFixed(4)),
      knapsackBudget,
      quotaPressure: qP,
      quotaTier: quotaSnap.tier,
      hardnessScore: ctx.hardnessScore,
      isFinalSynthesis: ctx.isFinalSynthesis,
      vector: ctx.vector,
      armScores: ordered,
    };
  };

  /**
   * Record execution outcome for an arm and update LinUCB, EWMA estimators,
   * and the online primal-dual budget multiplier.
   */
  const recordOutcome = ({
    model,
    ok = true,
    status = 200,
    err = null,
    latencyMs = 0,
    round = 0,
    isFinalSynthesis = false,
    hasToolResults = false,
    promptChars = 0,
    taskQuery = '',
    qbatFeatures = null,
    routingContext = null,
    contextVector = null,
    quotaSummary = null,
    quotaToday = null,
    unitCost = null,
    qualityScore = null,
  }: {
    model: string;
    ok?: boolean;
    status?: number;
    err?: { status?: number; statusCode?: number; message?: string } | Error | null;
    latencyMs?: number;
    round?: number;
    isFinalSynthesis?: boolean;
    hasToolResults?: boolean;
    promptChars?: number;
    taskQuery?: string;
    qbatFeatures?: QbatFeaturesLike | null;
    routingContext?: RoutingContextVectorResult | null;
    contextVector?: number[] | null;
    quotaSummary?: QuotaSummaryLike | null;
    quotaToday?: QuotaTodayLike | null;
    unitCost?: number | null;
    qualityScore?: number | null;
  }) => {
    const arm = getOrCreateArm(model);
    if (!arm) return null;

    const now = nowFn();
    const ctx =
      routingContext && Array.isArray(routingContext.vector) && routingContext.vector.length === dim
        ? routingContext
        : Array.isArray(contextVector) && contextVector.length === dim
          ? {
              vector: contextVector,
              hardnessScore: 0.4,
              quotaSnapshot: computeQuotaPressureSnapshot({ quotaSummary, quotaToday }),
            }
          : extractRoutingContextVector({
              qbatFeatures,
              taskQuery,
              round,
              isFinalSynthesis,
              hasToolResults,
              promptChars,
              quotaSummary,
              quotaToday,
            });

    const x: number[] = ctx.vector;
    const errRec = err && typeof err === 'object' ? (err as { status?: number; statusCode?: number; message?: string }) : null;
    const statusCode = Number(status || errRec?.status || errRec?.statusCode || (ok ? 200 : 500));
    const is429OrOverload = !ok && (statusCode === 429 || statusCode === 503 || statusCode === 504 || /429|resource_exhausted|quota|overload|timeout/i.test(String(err?.message || '')));

    const rawLat = Number(latencyMs);
    const latMs = Number.isFinite(rawLat) && rawLat > 0
      ? clamp(rawLat, 50, 3_600_000, arm.ewmaLatencyMs)
      : clamp(arm.ewmaLatencyMs || arm.latencyPriorMs, 50, 3_600_000, 2500);
    const latTerm = clamp(1 - latMs / Math.max(1000, cfg.latencyScaleMs), 0.1, 1.0, 0.7);
    let reward: number;
    if (typeof qualityScore === 'number' && Number.isFinite(qualityScore)) {
      reward = clamp(qualityScore, 0, 1, ok ? 0.8 : 0);
    } else if (!ok) {
      reward = 0;
    } else {
      reward = clamp(0.65 * arm.priorQuality + 0.35 * latTerm, 0.25, 1.0, 0.75);
    }

    for (let r = 0; r < dim; r++) {
      const off = r * dim;
      for (let c = 0; c < dim; c++) {
        arm.A[off + c] = gamma * arm.A[off + c] + (r === c ? (1 - gamma) * regLambda : 0) + x[r] * x[c];
      }
      arm.b[r] = gamma * arm.b[r] + reward * x[r];
    }
    arm.AInv =
      gamma >= 0.999999
        ? shermanMorrisonRankOneUpdate(arm.AInv, x, 1.0, regLambda)
        : invertSpdMatrix(arm.A, dim, regLambda);

    const ewmaAlpha = 1 - Math.min(0.9, gamma * 0.85);
    arm.pulls += 1;
    arm.discountedPulls = gamma * arm.discountedPulls + 1;
    if (ok) arm.successes += 1;
    arm.ewmaReward = clamp((1 - ewmaAlpha) * arm.ewmaReward + ewmaAlpha * reward, 0, 1, arm.ewmaReward);
    arm.ewmaErrorRate = clamp((1 - ewmaAlpha) * arm.ewmaErrorRate + ewmaAlpha * (ok ? 0 : 1), 0, 1, 0);
    arm.ewmaLatencyMs = clamp((1 - ewmaAlpha) * arm.ewmaLatencyMs + ewmaAlpha * latMs, 100, 3_600_000, latMs);
    arm.lastUsedAtMs = now;

    if (is429OrOverload) {
      arm.recent429Score = clamp(arm.recent429Score * 0.7 + 1.0, 0, 5, 1.0);
      arm.last429AtMs = now;
    } else if (ok) {
      arm.recent429Score = clamp(arm.recent429Score * 0.65, 0, 5, 0);
    }

    const obsCost = clamp(unitCost ?? arm.unitCost, 0.05, 1.5, arm.unitCost);
    const quotaSnap = ctx.quotaSnapshot || computeQuotaPressureSnapshot({ quotaSummary, quotaToday });
    const targetCostBudget = clamp(1.0 - 0.82 * quotaSnap.pressure, 0.14, 1.0, cfg.targetBurnRate);
    ewmaBurnRatio = clamp((1 - ewmaAlpha) * ewmaBurnRatio + ewmaAlpha * obsCost, 0, 1.5, obsCost);

    const dualGradient = obsCost - targetCostBudget;
    lambdaDual = clamp(lambdaDual * gamma + cfg.dualStepSize * dualGradient, 0, cfg.maxDual, 0);

    persist();

    return {
      model: arm.model,
      reward: Number(reward.toFixed(4)),
      dualLambda: Number(lambdaDual.toFixed(4)),
      ewmaBurnRatio: Number(ewmaBurnRatio.toFixed(4)),
      ewmaErrorRate: Number(arm.ewmaErrorRate.toFixed(4)),
      ewmaLatencyMs: Math.round(arm.ewmaLatencyMs),
      pulls: arm.pulls,
    };
  };

  const getTelemetry = () => {
    const armSummary: RouterRecord = {};
    for (const [m, st] of arms.entries()) {
      armSummary[m] = {
        tier: st.tier,
        unitCost: st.unitCost,
        pulls: st.pulls,
        successes: st.successes,
        ewmaReward: Number(st.ewmaReward.toFixed(4)),
        ewmaErrorRate: Number(st.ewmaErrorRate.toFixed(4)),
        ewmaLatencyMs: Math.round(st.ewmaLatencyMs),
        recent429Score: Number(st.recent429Score.toFixed(3)),
      };
    }
    return {
      version: PILOT_ROUTER_VERSION,
      dualLambda: Number(lambdaDual.toFixed(4)),
      ewmaBurnRatio: Number(ewmaBurnRatio.toFixed(4)),
      totalDecisions,
      proactiveDowngrades,
      lastDecision,
      arms: armSummary,
      config: {
        alpha: cfg.alpha,
        gamma,
        dualStepSize: cfg.dualStepSize,
        proactiveQuotaThreshold: cfg.proactiveQuotaThreshold,
        hardQueryThreshold: cfg.hardQueryThreshold,
      },
    };
  };

  const reset = () => {
    lambdaDual = 0;
    ewmaBurnRatio = 0.5;
    totalDecisions = 0;
    proactiveDowngrades = 0;
    lastDecision = null;
    arms.clear();
    for (const armDef of armCatalog) {
      arms.set(armDef.model, createEmptyArmState(armDef.model));
    }
    persist();
  };

  return {
    selectModelCascade,
    recordOutcome,
    getTelemetry,
    loadState,
    toJSON: serialize,
    reset,
  };
}


// ============================================================================
// Router-R1 & CSCR cost-aware contrastive router (consolidated in cascade-routers.ts)
// ============================================================================

/**
 * Pure-ESM Router-R1 (arXiv:2506.09033) & CSCR Cost-Aware Contrastive Routing (arXiv:2508.12491).
 */


export const CSCR_ROUTER_VERSION = 1;
export const CSCR_DIM = 12;

export const STEP_ROLES = Object.freeze({
  PLANNING: 'planning',
  CODE_SYNTHESIS: 'code_synthesis',
  TOOL_OUTPUT_PARSING: 'tool_output_parsing',
  SCHEMA_REPAIR: 'schema_repair',
  ERROR_RECOVERY: 'error_recovery',
  AGGREGATION_SYNTHESIS: 'aggregation_synthesis',
  GENERAL_REASONING: 'general_reasoning',
} as const);

export const DEFAULT_MODEL_CONTRASTIVE_PROTOTYPES: Record<string, number[]> = {
  'gemini-4-hydrogen': [
    0.92, 0.94, 0.25, 0.2, 0.95, 0.35, 0.95, 0.92, 0.85, 0.55, 0.94, 0.1,
  ],
  'gemini-3.8-flash': [
    0.7, 0.72, 0.72, 0.65, 0.68, 0.78, 0.74, 0.65, 0.65, 0.72, 0.55, 0.6,
  ],
  'gemini-3.6-flash': [
    0.55, 0.58, 0.82, 0.78, 0.52, 0.84, 0.6, 0.5, 0.5, 0.78, 0.4, 0.75,
  ],
  'gemini-3.5-flash-lite': [
    0.22, 0.2, 0.95, 0.96, 0.2, 0.92, 0.25, 0.18, 0.3, 0.85, 0.15, 0.95,
  ],
  'gemini-3.1-flash-lite': [
    0.15, 0.14, 0.92, 0.94, 0.14, 0.9, 0.18, 0.12, 0.25, 0.82, 0.1, 0.98,
  ],
};

export const DEFAULT_CSCR_CONFIG = {
  kNeighbors: 5,
  maxExperiences: 72,
  contrastiveTemp: 0.25,
  costPenaltyWeight: 0.26,
  knnWeight: 0.35,
  protoLearningRate: 0.14,
};

function clampCscr(v: unknown, min: number, max: number, fallback = min): number {
  const n = Number(v);
  if (!Number.isFinite(n)) return fallback;
  return Math.max(min, Math.min(max, n));
}

export function l2Normalize(vec: number[]): number[] {
  let sumSq = 0;
  for (let i = 0; i < vec.length; i++) {
    const val = Number(vec[i]) || 0;
    sumSq += val * val;
  }
  const norm = Math.sqrt(sumSq);
  if (norm <= 1e-9) {
    const out = new Array<number>(vec.length).fill(0);
    if (out.length > 0) out[0] = 1;
    return out;
  }
  return vec.map(v => Number(((Number(v) || 0) / norm).toFixed(6)));
}

export function cosineSimilarity(a: number[], b: number[]): number {
  const len = Math.min(a.length, b.length);
  let d = 0;
  for (let i = 0; i < len; i++) d += (Number(a[i]) || 0) * (Number(b[i]) || 0);
  return clampCscr(d, -1, 1, 0);
}

/**
 * Extract recent tool response diagnostics from conversation turns.
 */
export function inspectLastTurnToolSignals(activeContents: RoutingTurnLike[] = []) {
  const turns = Array.isArray(activeContents) ? activeContents : [];
  let lastToolResponses: ToolResponsePartLike[] = [];
  let recentErrorRounds = 0;
  let totalToolCalls = 0;

  for (let idx = turns.length - 1; idx >= 0; idx--) {
    const turn = turns[idx];
    const parts = Array.isArray(turn?.parts) ? turn.parts : [];
    const fnResps = parts.filter((p: ToolResponsePartLike) => Boolean(p?.functionResponse));
    const fnCalls = parts.filter((p: ToolResponsePartLike) => Boolean(p?.functionCall));
    totalToolCalls += fnCalls.length;
    if (fnResps.length > 0) {
      if (idx === turns.length - 1) {
        lastToolResponses = fnResps;
      }
      const hadError = fnResps.some((p: ToolResponsePartLike) => {
        const resp = p?.functionResponse?.response;
        const resObj = (resp && 'result' in resp ? resp.result : resp) as RouterRecord | undefined;
        return Boolean(
          resObj &&
          (resObj.error ||
            resObj.ok === false ||
            (typeof resObj.exitCode === 'number' && resObj.exitCode !== 0))
        );
      });
      if (hadError && idx >= Math.max(0, turns.length - 4)) {
        recentErrorRounds += 1;
      }
    }
  }

  let hasSchemaOrValidationErr = false;
  let hasCodeExecOrPatch = false;
  let hasDeepLogicOrSecurityErr = false;
  const lastToolNames: string[] = [];
  let lastToolOutputChars = 0;
  let lastTurnHadError = false;

  for (const part of lastToolResponses) {
    const fr = part?.functionResponse || {};
    const toolName = String(fr.name || '').trim();
    if (toolName) lastToolNames.push(toolName);
    const resObj = (fr.response?.result ?? fr.response ?? {}) as RouterRecord;
    let serializedLen = 0;
    try {
      serializedLen = JSON.stringify(resObj).length;
    } catch (serErr) {
      logSwallowed('cascade-routers:inspectLastTurnToolSignals', serErr);
      serializedLen = 200;
    }
    lastToolOutputChars += serializedLen;

    const errText = String(resObj?.error || resObj?.stderr || '').toLowerCase();
    const isErr = Boolean(
      resObj?.error ||
      resObj?.ok === false ||
      (typeof resObj?.exitCode === 'number' && resObj.exitCode !== 0)
    );
    if (isErr) lastTurnHadError = true;

    if (
      isErr &&
      /(schema|invalid argument|invalid args|required parameter|missing field|json|parse error|syntaxerror|typeerror|unexpected token|must be|validation|unknown field|progent|invalid path)/i.test(
        errText
      )
    ) {
      hasSchemaOrValidationErr = true;
    } else if (isErr) {
      hasDeepLogicOrSecurityErr = true;
    }

    if (/^(vm_|coding_|sandbox_|run_code|patch|apply_patch|git_|edit_file)/i.test(toolName)) {
      hasCodeExecOrPatch = true;
    }
  }

  return {
    hasLastToolResponses: lastToolResponses.length > 0,
    lastToolCount: lastToolResponses.length,
    lastToolNames,
    lastToolOutputChars,
    lastTurnHadError,
    hasSchemaOrValidationErr,
    hasDeepLogicOrSecurityErr,
    hasCodeExecOrPatch,
    recentErrorRounds,
    totalToolCalls,
  };
}

/**
 * Router-R1 Step-Role Classifier.
 */
export function classifyRoundStepRole({
  round = 0,
  activeContents = [],
  traceSteps = [],
  taskQuery = '',
  qbatFeatures = null,
  isFinalSynthesis = false,
  toolDeclarations = [],
  threadRole = 'worker',
}: {
  round?: number;
  activeContents?: RoutingTurnLike[];
  traceSteps?: Array<{ status?: string; round?: number; [key: string]: unknown }>;
  taskQuery?: string;
  qbatFeatures?: QbatFeaturesLike | null;
  isFinalSynthesis?: boolean;
  toolDeclarations?: unknown[];
  threadRole?: string;
} = {}) {
  const cleanRound = Math.max(0, Math.round(Number(round || 0)));
  const cleanRole = String(threadRole || 'worker').toLowerCase();
  const qLower = String(taskQuery || '').toLowerCase();
  const diag = inspectLastTurnToolSignals(activeContents);

  const recentTraceErrs = Array.isArray(traceSteps)
    ? traceSteps
        .slice(-4)
        .filter((t: { status?: string; round?: number }) => {
          if (t?.status !== 'error') return false;
          if (diag.lastTurnHadError && Number.isFinite(Number(t?.round)) && Number(t.round) === cleanRound - 1) {
            return false;
          }
          return true;
        }).length
    : 0;
  const totalRecentErrs = diag.recentErrorRounds + recentTraceErrs;

  if (isFinalSynthesis) {
    return {
      stepRole: STEP_ROLES.AGGREGATION_SYNTHESIS,
      recommendedTier: 'frontier',
      allowDowngrade: false,
      forceEscalate: true,
      confidence: 0.96,
      reason: 'Final synthesis/aggregation turn requires frontier coherence',
      diagnostics: diag,
    };
  }

  if (diag.hasLastToolResponses && diag.hasSchemaOrValidationErr && totalRecentErrs <= 1) {
    return {
      stepRole: STEP_ROLES.SCHEMA_REPAIR,
      recommendedTier: 'flash_lite',
      allowDowngrade: true,
      forceEscalate: false,
      confidence: 0.92,
      reason: 'Last tool turn hit schema/argument validation error; routing to fast schema repair tier',
      diagnostics: diag,
    };
  }

  if (totalRecentErrs >= 2 || (diag.hasLastToolResponses && diag.hasDeepLogicOrSecurityErr)) {
    return {
      stepRole: STEP_ROLES.ERROR_RECOVERY,
      recommendedTier: 'frontier',
      allowDowngrade: false,
      forceEscalate: true,
      confidence: 0.9,
      reason: 'Recent execution or repeated tool error triggers Router-R1 escalation',
      diagnostics: diag,
    };
  }

  const isCodingIntent =
    diag.hasCodeExecOrPatch ||
    /\b(implement|refactor|write code|patch|debug|fix bug|function|typescript|python|sql|endpoint|compile|unit test)\b/i.test(
      qLower
    );
  if (isCodingIntent && (cleanRound === 0 || diag.hasCodeExecOrPatch)) {
    return {
      stepRole: STEP_ROLES.CODE_SYNTHESIS,
      recommendedTier: 'frontier',
      allowDowngrade: false,
      forceEscalate: false,
      confidence: 0.84,
      reason: 'Code synthesis/VM edit step routed to strong reasoning tier',
      diagnostics: diag,
    };
  }

  if (diag.hasLastToolResponses && !diag.lastTurnHadError) {
    const isHardQbat = Boolean(
      qbatFeatures?.valid && (qbatFeatures.sigmaNearZero || Number(qbatFeatures.ambiguityRatio || 0) >= 8)
    );
    return {
      stepRole: STEP_ROLES.TOOL_OUTPUT_PARSING,
      recommendedTier: isHardQbat ? 'flash' : 'flash_lite',
      allowDowngrade: true,
      forceEscalate: false,
      confidence: 0.88,
      reason: isHardQbat
        ? 'Intermediate tool-output parsing with moderate ambiguity routed to Flash'
        : 'Clean tool output parsing/chaining routed to Flash-Lite tier',
      diagnostics: diag,
    };
  }

  const isComplexPlan =
    cleanRole === 'coordinator' ||
    (cleanRound === 0 &&
      (toolDeclarations.length >= 4 ||
        /\b(plan|architect|compare|synthesize|contradict|multi-step|orchestrate|design|analyze)\b/i.test(qLower) ||
        Boolean(qbatFeatures?.valid && qbatFeatures.sigmaNearZero)));
  if (isComplexPlan) {
    return {
      stepRole: STEP_ROLES.PLANNING,
      recommendedTier: 'frontier',
      allowDowngrade: false,
      forceEscalate: false,
      confidence: 0.86,
      reason: 'Initial multi-tool planning or coordinator step routed to frontier tier',
      diagnostics: diag,
    };
  }

  return {
    stepRole: STEP_ROLES.GENERAL_REASONING,
    recommendedTier: 'adaptive',
    allowDowngrade: true,
    forceEscalate: false,
    confidence: 0.65,
    reason: 'General reasoning round open to CSCR contrastive k-NN selection',
    diagnostics: diag,
  };
}

/**
 * CSCR Prompt Contrastive Encoder:
 * Encodes the current round step into the shared R^12 L2-normalized embedding space.
 */
export function encodeStepPromptContrastive({
  stepRole = STEP_ROLES.GENERAL_REASONING,
  round = 0,
  taskQuery = '',
  qbatFeatures = null,
  isFinalSynthesis = false,
  promptChars = 0,
  toolCount = 0,
  quotaPressure = 0,
  diagnostics = null,
}: {
  stepRole?: string;
  round?: number;
  taskQuery?: string;
  qbatFeatures?: QbatFeaturesLike | null;
  isFinalSynthesis?: boolean;
  promptChars?: number;
  toolCount?: number;
  quotaPressure?: number;
  diagnostics?: StepRoleDiagnostics | null;
} = {}): number[] {
  const qLower = String(taskQuery || '').toLowerCase();
  const vec = new Array<number>(CSCR_DIM).fill(0);

  vec[0] = stepRole === STEP_ROLES.PLANNING ? 0.95 : round === 0 ? 0.45 : 0.15;
  vec[1] =
    stepRole === STEP_ROLES.CODE_SYNTHESIS
      ? 0.95
      : /\b(code|implement|debug|patch|script|test|sql|api)\b/i.test(qLower)
        ? 0.65
        : 0.1;
  vec[2] = stepRole === STEP_ROLES.TOOL_OUTPUT_PARSING ? 0.95 : diagnostics?.hasLastToolResponses ? 0.6 : 0.1;
  vec[3] = stepRole === STEP_ROLES.SCHEMA_REPAIR ? 0.98 : diagnostics?.hasSchemaOrValidationErr ? 0.8 : 0.05;
  vec[4] = /\b(prove|derive|theorem|equation|calculate|complexity|probability|optimiz)\b/i.test(qLower)
    ? 0.9
    : 0.15;
  vec[5] = /^(list|what is|find|lookup|get|read|summarize|fetch|show)\b/i.test(qLower) ? 0.9 : 0.25;
  vec[6] = isFinalSynthesis || stepRole === STEP_ROLES.AGGREGATION_SYNTHESIS ? 0.98 : 0.12;
  vec[7] = stepRole === STEP_ROLES.ERROR_RECOVERY ? 0.95 : clampCscr((diagnostics?.recentErrorRounds || 0) * 0.4, 0, 0.9, 0);
  vec[8] = clampCscr(Math.log1p(Math.max(0, Number(promptChars || 0)) / 3000) / Math.log1p(24), 0, 1, 0.15);
  vec[9] = clampCscr(Number(toolCount || 0) / 14, 0, 1, 0.15);
  const qbatHard = qbatFeatures?.valid
    ? (qbatFeatures.sigmaNearZero ? 0.95 : clampCscr(Number(qbatFeatures.ambiguityRatio || 0) / 5.5, 0, 1, 0.4))
    : /\b(compare|contrast|synthesize|contradict|root cause|trade-off)\b/i.test(qLower)
      ? 0.82
      : 0.3;
  vec[10] = qbatHard;
  vec[11] = clampCscr(
    Math.max(
      Number(quotaPressure || 0),
      stepRole === STEP_ROLES.TOOL_OUTPUT_PARSING || stepRole === STEP_ROLES.SCHEMA_REPAIR ? 0.78 : 0.15
    ),
    0,
    1,
    0.2
  );

  return l2Normalize(vec);
}

interface CscrExperience {
  model: string;
  stepRole: string;
  z: number[];
  reward: number;
  ok: boolean;
  atMs: number;
}

/**
 * Create a persistent CSCR Cost-Aware Contrastive Router.
 */
export function createCscrRouter({
  initialState = null,
  persistFn = null,
  nowFn = () => Date.now(),
  config = {},
  armCatalog = DEFAULT_PILOT_ARMS,
}: {
  initialState?: PersistedCscrStateLike | null;
  persistFn?: ((state: RouterRecord) => void) | null;
  nowFn?: () => number;
  config?: Partial<typeof DEFAULT_CSCR_CONFIG>;
  armCatalog?: PilotArmDefinition[];
} = {}) {
  const cfg = { ...DEFAULT_CSCR_CONFIG, ...(config || {}) };
  const prototypes = new Map<string, number[]>();
  const experiences: CscrExperience[] = [];
  let totalRoutes = 0;
  const roleDistribution: Record<string, number> = {};

  const resetPrototypes = () => {
    prototypes.clear();
    for (const arm of armCatalog) {
      const rawProto =
        DEFAULT_MODEL_CONTRASTIVE_PROTOTYPES[arm.model] ||
        (arm.tier === 'flash_lite'
          ? DEFAULT_MODEL_CONTRASTIVE_PROTOTYPES['gemini-3.5-flash-lite']
          : arm.tier === 'flash'
            ? DEFAULT_MODEL_CONTRASTIVE_PROTOTYPES['gemini-3.8-flash']
            : DEFAULT_MODEL_CONTRASTIVE_PROTOTYPES['gemini-4-hydrogen']);
      prototypes.set(arm.model, l2Normalize(rawProto));
    }
  };
  resetPrototypes();

  const serialize = () => ({
    version: CSCR_ROUTER_VERSION,
    dim: CSCR_DIM,
    totalRoutes,
    roleDistribution: { ...roleDistribution },
    prototypes: Object.fromEntries(Array.from(prototypes.entries()).map(([m, v]) => [m, v])),
    experiences: experiences.slice(-cfg.maxExperiences),
    updatedAtMs: nowFn(),
  });

  const persist = () => {
    if (typeof persistFn === 'function') {
      try {
        persistFn(serialize());
      } catch (err) {
        console.warn('[router-r1-cscr] persist failed:', err instanceof Error ? err.message : String(err));
      }
    }
  };

  const loadState = (raw: PersistedCscrStateLike | null | undefined) => {
    if (!raw || typeof raw !== 'object') return;
    if (Number.isFinite(Number(raw.totalRoutes))) {
      totalRoutes = Math.max(0, Math.trunc(Number(raw.totalRoutes)));
    }
    if (raw.roleDistribution && typeof raw.roleDistribution === 'object') {
      for (const [k, v] of Object.entries(raw.roleDistribution)) {
        roleDistribution[k] = Math.max(0, Math.trunc(Number(v || 0)));
      }
    }
    if (raw.prototypes && typeof raw.prototypes === 'object') {
      for (const [m, vec] of Object.entries(raw.prototypes)) {
        if (Array.isArray(vec) && vec.length === CSCR_DIM) {
          prototypes.set(m, l2Normalize(vec as number[]));
        }
      }
    }
    if (Array.isArray(raw.experiences)) {
      experiences.length = 0;
      for (const ex of raw.experiences.slice(-cfg.maxExperiences)) {
        if (ex && Array.isArray(ex.z) && ex.z.length === CSCR_DIM && ex.model) {
          experiences.push({
            model: String(ex.model),
            stepRole: String(ex.stepRole || STEP_ROLES.GENERAL_REASONING),
            z: l2Normalize(ex.z),
            reward: clampCscr(ex.reward, 0, 1, 0.5),
            ok: Boolean(ex.ok),
            atMs: Number(ex.atMs || 0),
          });
        }
      }
    }
  };

  if (initialState) loadState(initialState);

  const getOrInitPrototype = (model: string): number[] => {
    if (!prototypes.has(model)) {
      const info = normalizeModelTierInfo(model, armCatalog);
      const base =
        DEFAULT_MODEL_CONTRASTIVE_PROTOTYPES[info.model] ||
        (info.tier === 'flash_lite'
          ? DEFAULT_MODEL_CONTRASTIVE_PROTOTYPES['gemini-3.5-flash-lite']
          : info.tier === 'flash'
            ? DEFAULT_MODEL_CONTRASTIVE_PROTOTYPES['gemini-3.8-flash']
            : DEFAULT_MODEL_CONTRASTIVE_PROTOTYPES['gemini-4-hydrogen']);
      prototypes.set(model, l2Normalize(base));
    }
    return prototypes.get(model)!;
  };

  /**
   * Microsecond Cost-Aware Contrastive k-NN Routing.
   */
  const routeStep = ({
    primaryModel = 'gemini-4-hydrogen',
    fallbackModels = [],
    skippedModels = null,
    stepRoleInfo = null,
    round = 0,
    activeContents = [],
    taskQuery = '',
    qbatFeatures = null,
    isFinalSynthesis = false,
    promptChars = 0,
    toolCount = 0,
    quotaPressure = 0,
    threadRole = 'worker',
    toolDeclarations = [],
  }: {
    primaryModel?: string;
    fallbackModels?: string[];
    skippedModels?: Iterable<string> | null;
    stepRoleInfo?: StepRoleInfoLike | null;
    round?: number;
    activeContents?: RoutingTurnLike[];
    taskQuery?: string;
    qbatFeatures?: QbatFeaturesLike | null;
    isFinalSynthesis?: boolean;
    promptChars?: number;
    toolCount?: number;
    quotaPressure?: number;
    threadRole?: string;
    toolDeclarations?: unknown[];
  } = {}) => {
    const t0 = nowFn();
    const roleMeta =
      stepRoleInfo ||
      classifyRoundStepRole({
        round,
        activeContents,
        taskQuery,
        qbatFeatures,
        isFinalSynthesis,
        toolDeclarations,
        threadRole,
      });

    const zPrompt = encodeStepPromptContrastive({
      stepRole: roleMeta.stepRole,
      round,
      taskQuery,
      qbatFeatures,
      isFinalSynthesis,
      promptChars,
      toolCount,
      quotaPressure,
      diagnostics: roleMeta.diagnostics,
    });

    const skipSet = toStringSet(skippedModels);

    const candidates: string[] = [];
    const seen = new Set<string>();
    for (const raw of [primaryModel, ...(Array.isArray(fallbackModels) ? fallbackModels : [])]) {
      const m = String(raw || '').trim();
      if (!m || seen.has(m) || skipSet.has(m)) continue;
      seen.add(m);
      candidates.push(m);
    }
    if (!candidates.length && primaryModel) candidates.push(primaryModel);

    const rawK = Number(cfg.kNeighbors);
    const k = Number.isFinite(rawK) ? Math.max(1, Math.min(16, Math.round(rawK))) : 5;
    const neighborList = experiences
      .map(ex => ({
        ...ex,
        sim: cosineSimilarity(zPrompt, ex.z),
      }))
      .sort((a, b) => b.sim - a.sim)
      .slice(0, k);

    const effCostWeight =
      cfg.costPenaltyWeight *
      (1 + Number(quotaPressure || 0) * 1.15 + (roleMeta.allowDowngrade ? 0.35 : -0.5));

    const scored = candidates.map(model => {
      const info = normalizeModelTierInfo(model, armCatalog);
      const proto = getOrInitPrototype(model);
      const protoSim = cosineSimilarity(zPrompt, proto);

      let knnWeightSum = 0;
      let knnRewardSum = 0;
      for (const n of neighborList) {
        if (n.model !== model || n.sim <= 0.25) continue;
        const w = Math.exp(n.sim / Math.max(0.05, cfg.contrastiveTemp));
        knnWeightSum += w;
        knnRewardSum += w * (n.ok ? n.reward : -0.6);
      }
      const knnTerm = knnWeightSum > 0 ? clampCscr(knnRewardSum / knnWeightSum, -0.6, 1.0, 0) : 0;

      let roleBonus = 0;
      if (roleMeta.recommendedTier === info.tier) {
        roleBonus = 0.26;
      } else if (roleMeta.recommendedTier === 'flash_lite' && info.tier === 'flash') {
        roleBonus = 0.12;
      } else if (roleMeta.forceEscalate && info.tier === 'frontier') {
        roleBonus = 0.35;
      }

      const costPenalty = Math.max(0, effCostWeight) * info.unitCost;
      const totalScore = protoSim + cfg.knnWeight * knnTerm + roleBonus - costPenalty;

      return {
        model,
        tier: info.tier,
        unitCost: info.unitCost,
        protoSim: Number(protoSim.toFixed(4)),
        knnTerm: Number(knnTerm.toFixed(4)),
        roleBonus: Number(roleBonus.toFixed(4)),
        costPenalty: Number(costPenalty.toFixed(4)),
        cscrScore: Number(totalScore.toFixed(4)),
      };
    });

    scored.sort((a, b) => b.cscrScore - a.cscrScore);
    const orderedModels = scored.map(s => s.model);
    const selectedModel = orderedModels[0] || primaryModel;
    const margin =
      scored.length >= 2 ? Number((scored[0].cscrScore - scored[1].cscrScore).toFixed(4)) : 1.0;

    totalRoutes += 1;
    const roleKey = String(roleMeta.stepRole || STEP_ROLES.GENERAL_REASONING);
    roleDistribution[roleKey] = (roleDistribution[roleKey] || 0) + 1;

    return {
      selectedModel,
      orderedModels,
      switchedFromPrimary: selectedModel !== primaryModel,
      stepRole: roleMeta.stepRole,
      recommendedTier: roleMeta.recommendedTier,
      reason: roleMeta.reason,
      zPrompt,
      margin,
      neighborCount: neighborList.length,
      modelScores: scored,
      routingElapsedMs: Math.max(0, nowFn() - t0),
    };
  };

  /**
   * Contrastive InfoNCE-inspired prototype update + bounded k-NN memory insertion.
   */
  const recordContrastiveOutcome = ({
    model,
    zPrompt = null,
    stepRole = STEP_ROLES.GENERAL_REASONING,
    ok = true,
    latencyMs = 0,
    qualityScore = null,
  }: {
    model: string;
    zPrompt?: number[] | null;
    stepRole?: string;
    ok?: boolean;
    latencyMs?: number;
    qualityScore?: number | null;
  }) => {
    const cleanModel = String(model || '').trim();
    if (!cleanModel) return null;
    const proto = getOrInitPrototype(cleanModel);
    const z = Array.isArray(zPrompt) && zPrompt.length === CSCR_DIM
      ? l2Normalize(zPrompt)
      : encodeStepPromptContrastive({ stepRole });

    const latScore = clampCscr(1 - Math.max(0, Number(latencyMs || 0)) / 14000, 0.1, 1.0, 0.7);
    const reward =
      typeof qualityScore === 'number' && Number.isFinite(qualityScore)
        ? clampCscr(qualityScore, 0, 1, ok ? 0.8 : 0)
        : ok
          ? clampCscr(0.65 + 0.35 * latScore, 0.3, 1.0, 0.8)
          : 0.0;

    const stepEta = ok ? cfg.protoLearningRate * reward : -cfg.protoLearningRate * 0.8;
    const updated = new Array<number>(CSCR_DIM);
    for (let i = 0; i < CSCR_DIM; i++) {
      updated[i] = proto[i] + stepEta * (z[i] - proto[i]);
    }
    const normProto = l2Normalize(updated);
    prototypes.set(cleanModel, normProto);

    experiences.push({
      model: cleanModel,
      stepRole: String(stepRole || STEP_ROLES.GENERAL_REASONING),
      z,
      reward: Number(reward.toFixed(4)),
      ok: Boolean(ok),
      atMs: nowFn(),
    });
    while (experiences.length > cfg.maxExperiences) {
      experiences.shift();
    }

    persist();
    return {
      model: cleanModel,
      stepRole,
      reward: Number(reward.toFixed(4)),
      experienceCount: experiences.length,
    };
  };

  const getTelemetry = () => ({
    version: CSCR_ROUTER_VERSION,
    dim: CSCR_DIM,
    totalRoutes,
    experienceCount: experiences.length,
    roleDistribution: { ...roleDistribution },
    prototypes: Object.fromEntries(Array.from(prototypes.entries())),
  });

  const reset = () => {
    totalRoutes = 0;
    for (const k of Object.keys(roleDistribution)) delete roleDistribution[k];
    experiences.length = 0;
    resetPrototypes();
    persist();
  };

  return {
    routeStep,
    recordContrastiveOutcome,
    getTelemetry,
    loadState,
    toJSON: serialize,
    reset,
  };
}
