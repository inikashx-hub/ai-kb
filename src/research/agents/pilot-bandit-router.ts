/**
 * Pure-ESM PILOT + ParetoBandit Quota-Paced Contextual Bandit Model Router.
 */

import { predictQbatBudget } from '../data/qbat.js';
import { isFlashLiteModel, isNonTextGenerationModel } from './quota-pressure.js';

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
    model: 'gemini-helium',
    tier: 'frontier',
    unitCost: 0.72,
    priorQuality: 0.94,
    latencyPriorMs: 4200,
    supportsXHigh: true,
    isFallback: false,
  },
  {
    model: 'gemini-4-hydrogen',
    tier: 'frontier',
    unitCost: 1.0,
    priorQuality: 0.94,
    latencyPriorMs: 6500,
    supportsXHigh: true,
    isFallback: true,
  },
  {
    model: 'gemini-3.8-flash',
    tier: 'flash',
    unitCost: 0.38,
    priorQuality: 0.81,
    latencyPriorMs: 2800,
    supportsXHigh: false,
    isFallback: true,
  },
  {
    model: 'gemini-3.6-flash',
    tier: 'flash',
    unitCost: 0.28,
    priorQuality: 0.76,
    latencyPriorMs: 2300,
    supportsXHigh: false,
    isFallback: true,
  },
  {
    model: 'gemini-3.5-flash-lite',
    tier: 'flash_lite',
    unitCost: 0.14,
    priorQuality: 0.64,
    latencyPriorMs: 1300,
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

type LooseRecord = Record<string, unknown>;

interface SerializedArmState {
  model: string;
  tier: string;
  unitCost: number;
  priorQuality: number;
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

interface RoutingContextLike {
  vector: number[];
  hardnessScore: number;
  isFinalSynthesis?: boolean;
  isMidLoopToolRound?: boolean;
  quotaSnapshot?: QuotaPressureSnapshot;
  [key: string]: unknown;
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
  const safeLambda = Number.isFinite(Number(regLambda)) && Number(regLambda) > 0 ? Number(regLambda) : 1.0;
  const vecValid = vec.every(v => Number.isFinite(Number(v)));
  const matValid = invMatrix.length === dim * dim && invMatrix.every(v => Number.isFinite(Number(v)));
  if (!vecValid || !matValid) {
    const outIdentity = new Array<number>(dim * dim).fill(0);
    for (let i = 0; i < dim; i++) {
      const idx = i * dim + i;
      outIdentity[idx] = Number.isFinite(Number(invMatrix[idx])) ? Number(invMatrix[idx]) : 1 / safeLambda;
    }
    return matValid ? invMatrix.slice(0, dim * dim) : outIdentity;
  }
  if (gamma < 0.999999) {
    const scale = 1 / gamma;
    const floorCap = 1 / Math.max(1e-4, safeLambda);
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
  const rawQuad = dot(vec, invX);
  const denom = 1 + Math.max(0, Number.isFinite(rawQuad) ? rawQuad : 0);
  const out = new Array<number>(dim * dim);
  for (let r = 0; r < dim; r++) {
    const rowOff = r * dim;
    const ir = invX[r];
    for (let c = 0; c < dim; c++) {
      const val = invBase[rowOff + c] - (ir * invX[c]) / denom;
      out[rowOff + c] = Number.isFinite(val) ? val : invBase[rowOff + c];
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
    for (let c = 0; c < n; c++) {
      const v = Number(A[off + c]);
      row[c] = Number.isFinite(v) ? v : (r === c ? 1 : 0);
    }
    const bv = Number(b[r]);
    row[n] = Number.isFinite(bv) ? bv : 0;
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
    const diag = Math.abs(aug[col][col]) < 1e-9 ? (aug[col][col] >= 0 ? 1e-9 : -1e-9) : aug[col][col];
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
  return aug.map(row => (Number.isFinite(row[n]) ? row[n] : 0));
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
    model: String(model || '').trim() || 'gemini-helium',
    tier: 'frontier',
    unitCost: 1.0,
    priorQuality: 0.92,
    latencyPriorMs: 6500,
    supportsXHigh: /helium|hydrogen/.test(clean),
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
  quotaSummary?: LooseRecord | null;
  quotaToday?: LooseRecord | null;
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
      if (isNonTextGenerationModel(m) || isFlashLiteModel(m)) continue;
      const cnt = Math.max(0, Number(rawCnt) || 0);
      totalCalls += cnt;
      if (/helium|hydrogen|pro|ultra|frontier/i.test(m)) {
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
    if (exhaustedModels.has('gemini-helium') && exhaustedModels.has('gemini-4-hydrogen')) {
      todayPressure = Math.max(todayPressure, 0.92);
    } else if (exhaustedModels.has('gemini-helium')) {
      todayPressure = Math.max(todayPressure, 0.72);
    }
  }

  const peakTotal = Math.max(rollingPressure, todayPressure);
  const pressure = clamp(Math.max(peakTotal, autonomousPressure * 0.95), 0, 1, 0);
  if (tier === 'nominal') {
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
  qbatFeatures?: LooseRecord | null;
  taskQuery?: string;
  round?: number;
  isFinalSynthesis?: boolean;
  hasToolResults?: boolean;
  promptChars?: number;
  toolCount?: number;
  threadRole?: string;
  quotaSummary?: LooseRecord | null;
  quotaToday?: LooseRecord | null;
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
  initialState?: LooseRecord | null;
  persistFn?: ((state: LooseRecord) => void) | null;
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
  let lastDecision: LooseRecord | null = null;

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
    const serializedArms: Record<string, SerializedArmState> = {};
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
      } catch {}
    }
  };

  const loadState = (raw: LooseRecord | null | undefined) => {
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
      lastDecision = { ...(raw.lastDecision as LooseRecord) };
    }
    if (raw.arms && typeof raw.arms === 'object') {
      for (const [m, savedArm] of Object.entries(raw.arms as Record<string, LooseRecord>)) {
        if (!savedArm || typeof savedArm !== 'object') continue;
        const target = getOrCreateArm(m);
        if (!target) continue;
        if (Array.isArray(savedArm.A) && savedArm.A.length === dim * dim) {
          target.A = savedArm.A.map((v: unknown) => (Number.isFinite(Number(v)) ? Number(v) : 0));
        }
        if (Array.isArray(savedArm.AInv) && savedArm.AInv.length === dim * dim) {
          target.AInv = savedArm.AInv.map((v: unknown) => (Number.isFinite(Number(v)) ? Number(v) : 0));
        }
        if (Array.isArray(savedArm.b) && savedArm.b.length === dim) {
          target.b = savedArm.b.map((v: unknown) => (Number.isFinite(Number(v)) ? Number(v) : 0));
        }
        const rawPulls = Number(savedArm.pulls);
        const rawDiscPulls = Number(savedArm.discountedPulls);
        const rawSuccesses = Number(savedArm.successes);
        const rawLat = Number(savedArm.ewmaLatencyMs);
        const rawLast429 = Number(savedArm.last429AtMs);
        const rawLastUsed = Number(savedArm.lastUsedAtMs);
        target.pulls = Number.isFinite(rawPulls) ? Math.max(0, Math.trunc(rawPulls)) : 0;
        target.discountedPulls = Number.isFinite(rawDiscPulls) ? Math.max(0, rawDiscPulls) : 0;
        target.successes = Number.isFinite(rawSuccesses) ? Math.max(0, Math.trunc(rawSuccesses)) : 0;
        target.ewmaReward = clamp(savedArm.ewmaReward, 0, 1, target.priorQuality);
        target.ewmaErrorRate = clamp(savedArm.ewmaErrorRate, 0, 1, 0);
        target.ewmaLatencyMs = Number.isFinite(rawLat) ? Math.max(100, rawLat) : target.latencyPriorMs;
        target.recent429Score = clamp(savedArm.recent429Score, 0, 5, 0);
        target.last429AtMs = Number.isFinite(rawLast429) ? Math.max(0, rawLast429) : 0;
        target.lastUsedAtMs = Number.isFinite(rawLastUsed) ? Math.max(0, rawLastUsed) : 0;
      }
    }
  };

  if (initialState) loadState(initialState);

  const scoreArm = (
    arm: ArmState,
    ctx: RoutingContextLike,
    effectiveDual: number,
    quotaSnap: QuotaPressureSnapshot,
    now: number,
    cscrScoreObj: { cscrScore?: unknown } | null = null,
    stepRoleInfo: { forceEscalate?: boolean; recommendedTier?: string } | null = null
  ) => {
    const x: number[] = ctx.vector;
    const theta = solveLinearSystem(arm.A, arm.b);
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
    primaryModel = 'gemini-helium',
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
    routingContext?: RoutingContextLike | null;
    qbatFeatures?: LooseRecord | null;
    taskQuery?: string;
    round?: number;
    isFinalSynthesis?: boolean;
    hasToolResults?: boolean;
    promptChars?: number;
    toolCount?: number;
    threadRole?: string;
    quotaSummary?: LooseRecord | null;
    quotaToday?: LooseRecord | null;
    stepRoleInfo?: {
      forceEscalate?: boolean;
      recommendedTier?: string;
      allowDowngrade?: boolean;
      stepRole?: string;
    } | null;
    cscrDecision?: { selectedModel?: string; [key: string]: unknown } | null;
  } = {}) => {
    const now = nowFn();
    const skipSet = skippedModels instanceof Set
      ? skippedModels
      : new Set<string>(Array.isArray(skippedModels) ? skippedModels : []);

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

    const cscrMap = new Map<string, any>();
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

    let ordered = [...scored].sort((a, b) => b.scalarizedScore - a.scalarizedScore);
    let decisionReason = 'pilot_bandit_knapsack';

    if (primaryHealthy && !primaryDegraded && (protectForHardness || protectForSynthesis || roleRequiresFrontier) && quotaAllowsReserve) {
      ordered = [
        ...scored.filter(s => s.model === primaryModel),
        ...scored.filter(s => s.model !== primaryModel).sort((a, b) => b.scalarizedScore - a.scalarizedScore),
      ];
      decisionReason = protectForSynthesis
        ? 'reserve_frontier_final_synthesis'
        : stepRoleInfo?.forceEscalate
          ? 'router_r1_error_escalation'
          : roleRequiresFrontier
            ? `router_r1_${stepRoleInfo?.stepRole || 'step'}`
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
      decisionReason = `router_r1_cscr_${stepRoleInfo?.stepRole || 'step'}`;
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
      if (!orderedModels.includes(m)) orderedModels.push(m);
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
    model?: string;
    ok?: boolean;
    status?: number;
    err?: unknown;
    latencyMs?: number;
    round?: number;
    isFinalSynthesis?: boolean;
    hasToolResults?: boolean;
    promptChars?: number;
    taskQuery?: string;
    qbatFeatures?: LooseRecord | null;
    routingContext?: RoutingContextLike | null;
    contextVector?: number[] | null;
    quotaSummary?: LooseRecord | null;
    quotaToday?: LooseRecord | null;
    unitCost?: number | null;
    qualityScore?: number | null;
  } = {}) => {
    const arm = getOrCreateArm(model || '');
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
    const errObj = err && typeof err === 'object' ? (err as { status?: unknown; statusCode?: unknown; message?: unknown }) : null;
    const statusCode = Number(status || errObj?.status || errObj?.statusCode || (ok ? 200 : 500));
    const is429OrOverload = !ok && (statusCode === 429 || statusCode === 503 || statusCode === 504 || /429|resource_exhausted|quota|overload|timeout/i.test(String(errObj?.message || '')));

    const latMs = Math.max(50, Number(latencyMs) || arm.ewmaLatencyMs || arm.latencyPriorMs);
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
    arm.AInv = shermanMorrisonRankOneUpdate(arm.AInv, x, gamma, regLambda);

    const ewmaAlpha = 1 - Math.min(0.9, gamma * 0.85);
    arm.pulls += 1;
    arm.discountedPulls = gamma * arm.discountedPulls + 1;
    if (ok) arm.successes += 1;
    arm.ewmaReward = clamp((1 - ewmaAlpha) * arm.ewmaReward + ewmaAlpha * reward, 0, 1, arm.ewmaReward);
    arm.ewmaErrorRate = clamp((1 - ewmaAlpha) * arm.ewmaErrorRate + ewmaAlpha * (ok ? 0 : 1), 0, 1, 0);
    arm.ewmaLatencyMs = Math.max(100, (1 - ewmaAlpha) * arm.ewmaLatencyMs + ewmaAlpha * latMs);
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

    const dualGradient = obsCost - targetCostBudget + (is429OrOverload ? 0.25 : 0);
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
    const armSummary: Record<string, any> = {};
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
