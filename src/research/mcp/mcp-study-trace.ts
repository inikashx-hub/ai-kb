/**
 * Step 5: Deterministic Pre-Computed Execution Traces (AnimatedLLM pattern)
 *
 * Pure zero-dependency TypeScript solver suite that runs math/algorithm
 * traces deterministically into compact JSON snapshots:
 *   { step, label, state, diff, annotation, formula, conceptId, sourceChunkId }
 *
 * Bundled inside StudyArtifactSpec.trace for instant, backend-free,
 * client-side scrubbable playback and smooth numeric interpolation.
 */

export type StudyTraceDomain =
  | 'successive_percent'
  | 'compound_growth'
  | 'binary_search'
  | 'gradient_descent'
  | 'mixture_replacement'
  | 'circular_seating'
  | 'floor_constraint'
  | 'dijkstra_shortest_path';

export const STUDY_TRACE_DOMAINS: readonly StudyTraceDomain[] = [
  'successive_percent',
  'compound_growth',
  'binary_search',
  'gradient_descent',
  'mixture_replacement',
  'circular_seating',
  'floor_constraint',
  'dijkstra_shortest_path',
];

export type StudyTraceScalar = number | string | boolean | null;

export interface StudyTraceDiffEntry {
  key: string;
  before: StudyTraceScalar;
  after: StudyTraceScalar;
  delta?: number;
}

export interface StudyTraceSnapshot {
  step: number;
  label: string;
  state: Record<string, StudyTraceScalar>;
  diff: StudyTraceDiffEntry[];
  annotation: string;
  formula?: string;
  conceptId?: string;
  sourceChunkId?: string;
  highlightKey?: string;
}

export interface StudyExecutionTrace {
  id: string;
  domain: StudyTraceDomain;
  title: string;
  parameters: Record<string, number>;
  computedAt: string;
  totalSteps: number;
  snapshots: StudyTraceSnapshot[];
}

export interface ComputeStepTraceInput {
  domain?: StudyTraceDomain | string;
  title?: string;
  parameters?: Record<string, number>;
  conceptIds?: string[];
  sourceChunkIds?: string[];
  nowIso?: string;
  /** Optional custom numeric array for binary_search */
  array?: number[];
  /** Optional target value for binary_search or gradient_descent */
  target?: number;
}

export interface InterpolatedTraceFrame {
  position: number;
  fromStep: number;
  toStep: number;
  alpha: number;
  activeSnapshot: StudyTraceSnapshot;
  numericState: Record<string, number>;
  displayState: Record<string, StudyTraceScalar>;
  numericBounds: Record<string, { min: number; max: number }>;
}

const DEFAULT_BS_ARRAY = [4, 9, 15, 22, 31, 44, 58, 72, 85, 93];

function roundNum(value: number, digits = 2): number {
  const factor = 10 ** digits;
  return Math.round((Number.isFinite(value) ? value : 0) * factor) / factor;
}

function clamp(value: number, min: number, max: number): number {
  if (!Number.isFinite(value)) return min;
  return Math.min(max, Math.max(min, value));
}

function computeStateDiff(
  prev: Record<string, StudyTraceScalar>,
  next: Record<string, StudyTraceScalar>
): StudyTraceDiffEntry[] {
  const keys = Array.from(new Set([...Object.keys(prev), ...Object.keys(next)]));
  const diff: StudyTraceDiffEntry[] = [];
  for (const key of keys) {
    const before = Object.prototype.hasOwnProperty.call(prev, key) ? prev[key] : null;
    const after = Object.prototype.hasOwnProperty.call(next, key) ? next[key] : null;
    if (before === after) continue;
    const entry: StudyTraceDiffEntry = { key, before, after };
    if (typeof before === 'number' && typeof after === 'number') {
      entry.delta = roundNum(after - before, 4);
    }
    diff.push(entry);
  }
  return diff;
}

function slugTraceId(domain: string, suffix: string): string {
  const clean = `${domain}-${suffix}`
    .toLowerCase()
    .replace(/[^a-z0-9_-]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 48);
  return clean || `trace-${domain}`;
}

function buildSuccessivePercentTrace(input: ComputeStepTraceInput): StudyExecutionTrace {
  const params = input.parameters || {};
  const base = roundNum(clamp(Number(params.base ?? 100), 1, 10000), 2);
  const markupPct = roundNum(clamp(Number(params.markupPct ?? 20), -80, 200), 2);
  const discountPct = roundNum(clamp(Number(params.discountPct ?? 20), -80, 95), 2);
  const nowIso = input.nowIso || new Date().toISOString();

  const b1 = roundNum(base * (1 + markupPct / 100), 2);
  const markupDelta = roundNum(b1 - base, 2);
  const b2 = roundNum(b1 * (1 - discountPct / 100), 2);
  const discountDelta = roundNum(b2 - b1, 2);
  const netPct = roundNum(((b2 - base) / base) * 100, 2);
  const crossTermPct = roundNum(-(markupPct * discountPct) / 100, 2);

  const cIds = input.conceptIds || ['base', 'rise', 'drop', 'net'];
  const sChunks = input.sourceChunkIds || ['quant-pct-01', 'quant-pct-01', 'quant-pct-02', 'quant-pct-02'];

  const s0: Record<string, StudyTraceScalar> = {
    value: base,
    factor: 1,
    netPct: 0,
    crossTermPct: 0,
  };
  const s1: Record<string, StudyTraceScalar> = {
    value: b1,
    factor: roundNum(1 + markupPct / 100, 4),
    netPct: markupPct,
    crossTermPct: 0,
  };
  const s2: Record<string, StudyTraceScalar> = {
    value: b2,
    factor: roundNum((1 + markupPct / 100) * (1 - discountPct / 100), 4),
    netPct,
    crossTermPct,
  };
  const s3: Record<string, StudyTraceScalar> = {
    value: b2,
    factor: roundNum((1 + markupPct / 100) * (1 - discountPct / 100), 4),
    netPct,
    crossTermPct,
    verified: Math.abs(netPct - roundNum(markupPct - discountPct + crossTermPct, 2)) < 0.05,
  };

  const snapshots: StudyTraceSnapshot[] = [
    {
      step: 0,
      label: 'Anchor Base (B₀)',
      state: s0,
      diff: [{ key: 'value', before: null, after: base }],
      annotation: `Initialize reference base B₀ = ${base} so percentage changes map straight to exact units.`,
      formula: `B₀ = ${base}`,
      conceptId: cIds[0] || 'base',
      sourceChunkId: sChunks[0] || 'quant-pct-01',
      highlightKey: 'value',
    },
    {
      step: 1,
      label: `Apply Markup (${markupPct >= 0 ? '+' : ''}${markupPct}%)`,
      state: s1,
      diff: computeStateDiff(s0, s1),
      annotation: `Multiply B₀ by ${(1 + markupPct / 100).toFixed(2)}: ${base} → ${b1} (${markupDelta >= 0 ? '+' : ''}${markupDelta} units). The next shift applies to this new base.`,
      formula: `B₁ = ${base} × (1 + ${markupPct}/100) = ${b1}`,
      conceptId: cIds[1] || cIds[0] || 'rise',
      sourceChunkId: sChunks[1] || sChunks[0] || 'quant-pct-01',
      highlightKey: 'value',
    },
    {
      step: 2,
      label: `Apply Discount (−${discountPct}%)`,
      state: s2,
      diff: computeStateDiff(s1, s2),
      annotation: `Discount applies to B₁ (${b1}), not B₀ (${base}): subtracting ${roundNum(Math.abs(discountDelta), 2)} yields ${b2}.`,
      formula: `B₂ = ${b1} × (1 − ${discountPct}/100) = ${b2}`,
      conceptId: cIds[2] || cIds[1] || 'drop',
      sourceChunkId: sChunks[2] || sChunks[0] || 'quant-pct-02',
      highlightKey: 'netPct',
    },
    {
      step: 3,
      label: 'Verify Cross-Term Formula',
      state: s3,
      diff: computeStateDiff(s2, s3),
      annotation: `Combined shift = r − d − (r·d)/100 = ${markupPct} − ${discountPct} + (${crossTermPct}) = ${netPct}% vs base ${base}.`,
      formula: `Net % = ${markupPct} − ${discountPct} − (${markupPct}×${discountPct})/100 = ${netPct}%`,
      conceptId: cIds[3] || cIds[2] || 'net',
      sourceChunkId: sChunks[3] || sChunks[2] || 'quant-pct-02',
      highlightKey: 'crossTermPct',
    },
  ];

  return {
    id: slugTraceId('successive_percent', `${markupPct}-${discountPct}`),
    domain: 'successive_percent',
    title: input.title || `Successive % Trace (+${markupPct}% / −${discountPct}%)`,
    parameters: { base, markupPct, discountPct },
    computedAt: nowIso,
    totalSteps: snapshots.length,
    snapshots,
  };
}

function buildCompoundGrowthTrace(input: ComputeStepTraceInput): StudyExecutionTrace {
  const params = input.parameters || {};
  const principal = roundNum(clamp(Number(params.principal ?? 1000), 1, 1_000_000), 2);
  const ratePct = roundNum(clamp(Number(params.ratePct ?? 10), 0, 100), 2);
  const periods = Math.round(clamp(Number(params.periods ?? 5), 1, 12));
  const nowIso = input.nowIso || new Date().toISOString();
  const cIds = input.conceptIds || [];
  const sChunks = input.sourceChunkIds || [];

  const snapshots: StudyTraceSnapshot[] = [];
  let prevState: Record<string, StudyTraceScalar> = {
    period: 0,
    balance: principal,
    interest: 0,
    cumulativeInterest: 0,
    growthFactor: 1,
  };

  snapshots.push({
    step: 0,
    label: 'Initial Principal (t=0)',
    state: { ...prevState },
    diff: [{ key: 'balance', before: null, after: principal }],
    annotation: `Start with principal P = ${principal} at ${ratePct}% per period.`,
    formula: `A(0) = ${principal}`,
    conceptId: cIds[0],
    sourceChunkId: sChunks[0],
    highlightKey: 'balance',
  });

  let balance = principal;
  let cumInterest = 0;
  for (let t = 1; t <= periods; t++) {
    const interest = roundNum(balance * (ratePct / 100), 2);
    balance = roundNum(balance + interest, 2);
    cumInterest = roundNum(cumInterest + interest, 2);
    const growthFactor = roundNum(balance / principal, 4);
    const nextState: Record<string, StudyTraceScalar> = {
      period: t,
      balance,
      interest,
      cumulativeInterest: cumInterest,
      growthFactor,
    };
    const cIdx = Math.min(Math.max(0, cIds.length - 1), Math.floor((t / periods) * Math.max(1, cIds.length - 1)));
    snapshots.push({
      step: t,
      label: `Period ${t} (+${interest})`,
      state: nextState,
      diff: computeStateDiff(prevState, nextState),
      annotation: `Interest earned on prior balance is ${interest}, pushing total to ${balance} (${growthFactor.toFixed(2)}× principal).`,
      formula: `A(${t}) = A(${t - 1}) × ${(1 + ratePct / 100).toFixed(2)} = ${balance}`,
      conceptId: cIds[cIdx],
      sourceChunkId: sChunks[cIdx] || sChunks[0],
      highlightKey: 'balance',
    });
    prevState = nextState;
  }

  return {
    id: slugTraceId('compound_growth', `${ratePct}-${periods}`),
    domain: 'compound_growth',
    title: input.title || `Compound Growth (${ratePct}% × ${periods} periods)`,
    parameters: { principal, ratePct, periods },
    computedAt: nowIso,
    totalSteps: snapshots.length,
    snapshots,
  };
}

function buildBinarySearchTrace(input: ComputeStepTraceInput): StudyExecutionTrace {
  const params = input.parameters || {};
  const rawArr = Array.isArray(input.array) && input.array.length >= 3
    ? input.array.filter(n => typeof n === 'number' && Number.isFinite(n)).slice(0, 32).sort((a, b) => a - b)
    : DEFAULT_BS_ARRAY;
  const target = Number.isFinite(Number(input.target ?? params.target))
    ? Number(input.target ?? params.target)
    : 44;
  const nowIso = input.nowIso || new Date().toISOString();
  const cIds = input.conceptIds || [];
  const sChunks = input.sourceChunkIds || [];

  const snapshots: StudyTraceSnapshot[] = [];
  let lo = 0;
  let hi = rawArr.length - 1;
  let prevState: Record<string, StudyTraceScalar> = {
    lo,
    mid: Math.floor((lo + hi) / 2),
    hi,
    midVal: rawArr[Math.floor((lo + hi) / 2)],
    target,
    windowSize: hi - lo + 1,
    found: false,
  };
  let step = 0;
  let found = false;

  while (lo <= hi && step < 12) {
    const mid = Math.floor((lo + hi) / 2);
    const midVal = rawArr[mid];
    found = midVal === target;
    const nextState: Record<string, StudyTraceScalar> = {
      lo,
      mid,
      hi,
      midVal,
      target,
      windowSize: hi - lo + 1,
      found,
    };
    const cmpText = found
      ? `Match! arr[${mid}] === ${target}.`
      : midVal < target
        ? `${midVal} < ${target}, discard left half [lo..${mid}].`
        : `${midVal} > ${target}, discard right half [${mid}..hi].`;
    const cIdx = Math.min(Math.max(0, cIds.length - 1), step);
    snapshots.push({
      step,
      label: found ? `Found at index ${mid}` : `Probe mid=${mid} (${midVal})`,
      state: nextState,
      diff: step === 0 ? [{ key: 'midVal', before: null, after: midVal }] : computeStateDiff(prevState, nextState),
      annotation: `Window [${lo}, ${hi}] (size ${hi - lo + 1}): ${cmpText}`,
      formula: `mid = floor((${lo} + ${hi}) / 2) = ${mid}`,
      conceptId: cIds[cIdx],
      sourceChunkId: sChunks[cIdx] || sChunks[0],
      highlightKey: 'midVal',
    });
    prevState = nextState;
    step++;
    if (found) break;
    if (midVal < target) lo = mid + 1;
    else hi = mid - 1;
  }

  return {
    id: slugTraceId('binary_search', `${target}-${rawArr.length}`),
    domain: 'binary_search',
    title: input.title || `Binary Search Trace (target = ${target})`,
    parameters: { target, length: rawArr.length },
    computedAt: nowIso,
    totalSteps: snapshots.length,
    snapshots,
  };
}

function buildGradientDescentTrace(input: ComputeStepTraceInput): StudyExecutionTrace {
  const params = input.parameters || {};
  const x0 = roundNum(clamp(Number(params.x0 ?? 8), -50, 50), 3);
  const target = roundNum(clamp(Number(input.target ?? params.target ?? 2), -50, 50), 3);
  const lr = roundNum(clamp(Number(params.lr ?? 0.25), 0.01, 0.95), 3);
  const iterations = Math.round(clamp(Number(params.iterations ?? 6), 2, 12));
  const nowIso = input.nowIso || new Date().toISOString();
  const cIds = input.conceptIds || [];
  const sChunks = input.sourceChunkIds || [];

  const snapshots: StudyTraceSnapshot[] = [];
  let x = x0;
  let prevState: Record<string, StudyTraceScalar> = {
    iter: 0,
    x,
    loss: roundNum((x - target) ** 2, 4),
    grad: roundNum(2 * (x - target), 4),
  };

  snapshots.push({
    step: 0,
    label: `Start (x=${x})`,
    state: { ...prevState },
    diff: [{ key: 'loss', before: null, after: prevState.loss }],
    annotation: `Minimize f(x) = (x − ${target})² starting at x₀ = ${x0} with learning rate η = ${lr}.`,
    formula: `f(${x}) = (${x} − ${target})² = ${prevState.loss}`,
    conceptId: cIds[0],
    sourceChunkId: sChunks[0],
    highlightKey: 'loss',
  });

  for (let i = 1; i <= iterations; i++) {
    const grad = roundNum(2 * (x - target), 4);
    const nextX = roundNum(x - lr * grad, 4);
    const loss = roundNum((nextX - target) ** 2, 4);
    const nextState: Record<string, StudyTraceScalar> = {
      iter: i,
      x: nextX,
      loss,
      grad: roundNum(2 * (nextX - target), 4),
    };
    const cIdx = Math.min(Math.max(0, cIds.length - 1), i);
    snapshots.push({
      step: i,
      label: `Step ${i} (loss=${loss})`,
      state: nextState,
      diff: computeStateDiff(prevState, nextState),
      annotation: `Update x ← ${x} − ${lr} × (${grad}) = ${nextX}. Loss dropped to ${loss}.`,
      formula: `x_${i} = ${x} − ${lr}·(${grad}) = ${nextX}`,
      conceptId: cIds[cIdx],
      sourceChunkId: sChunks[cIdx] || sChunks[0],
      highlightKey: 'loss',
    });
    prevState = nextState;
    x = nextX;
  }

  return {
    id: slugTraceId('gradient_descent', `${x0}-${lr}`),
    domain: 'gradient_descent',
    title: input.title || `Gradient Descent Trace (η=${lr}, target=${target})`,
    parameters: { x0, target, lr, iterations },
    computedAt: nowIso,
    totalSteps: snapshots.length,
    snapshots,
  };
}

function buildMixtureReplacementTrace(input: ComputeStepTraceInput): StudyExecutionTrace {
  const params = input.parameters || {};
  const volume = roundNum(clamp(Number(params.volume ?? 80), 5, 10000), 2);
  const drawn = roundNum(clamp(Number(params.drawn ?? 16), 1, volume * 0.9), 2);
  const cycles = Math.trunc(clamp(Number(params.cycles ?? 3), 1, 8));
  const nowIso = input.nowIso || new Date().toISOString();
  const retention = roundNum(1 - drawn / volume, 4);
  const cIds = input.conceptIds || ['replacement-decay', 'alligation-linear'];
  const sChunks = input.sourceChunkIds || ['quant-mix-01', 'quant-mix-02'];

  const snapshots: StudyTraceSnapshot[] = [];
  let milk = volume;
  let prevState: Record<string, StudyTraceScalar> = {
    cycle: 0,
    milkL: volume,
    waterL: 0,
    concentrationPct: 100,
    retentionFactor: retention,
  };
  snapshots.push({
    step: 0,
    label: 'Initial Pure Vessel',
    state: { ...prevState },
    diff: [],
    annotation: `Start with ${volume} L pure milk (100% concentration). Each cycle replaces ${drawn} L (factor ${retention}).`,
    formula: `M₀ = ${volume}`,
    conceptId: cIds[0],
    sourceChunkId: sChunks[0],
    highlightKey: 'milkL',
  });

  for (let i = 1; i <= cycles; i += 1) {
    const nextMilk = roundNum(milk * retention, 2);
    const nextWater = roundNum(volume - nextMilk, 2);
    const concPct = roundNum((nextMilk / volume) * 100, 2);
    const nextState: Record<string, StudyTraceScalar> = {
      cycle: i,
      milkL: nextMilk,
      waterL: nextWater,
      concentrationPct: concPct,
      retentionFactor: retention,
    };
    snapshots.push({
      step: i,
      label: `Cycle ${i} Replacement`,
      state: nextState,
      diff: computeStateDiff(prevState, nextState),
      annotation: `Drawn ${drawn} L of diluted mix removes ${roundNum(milk - nextMilk, 2)} L milk (not ${drawn} L!). Remaining milk = ${nextMilk} L (${concPct}%).`,
      formula: `M_${i} = ${milk} × (1 − ${drawn}/${volume}) = ${nextMilk}`,
      conceptId: cIds[i % cIds.length],
      sourceChunkId: sChunks[i % sChunks.length],
      highlightKey: 'milkL',
    });
    prevState = nextState;
    milk = nextMilk;
  }

  return {
    id: slugTraceId('mixture_replacement', `${volume}-${drawn}-${cycles}`),
    domain: 'mixture_replacement',
    title: input.title || `Mixture Replacement Trace (${volume}L, −${drawn}L × ${cycles})`,
    parameters: { volume, drawn, cycles },
    computedAt: nowIso,
    totalSteps: snapshots.length,
    snapshots,
  };
}

function buildCircularSeatingTrace(input: ComputeStepTraceInput): StudyExecutionTrace {
  const params = input.parameters || {};
  const seats = Math.trunc(clamp(Number(params.seats ?? 8), 4, 12));
  const nowIso = input.nowIso || new Date().toISOString();
  const cIds = input.conceptIds || ['circular-facing-in', 'circular-facing-out'];
  const sChunks = input.sourceChunkIds || ['logic-circ-01', 'logic-circ-02'];
  const wrap = (seat: number): number => ((seat - 1 + seats * 4) % seats) + 1;

  const s0: Record<string, StudyTraceScalar> = { activeEntity: 'A', seat: 1, facing: 'IN', stepDelta: 0 };
  const seatB = wrap(1 - 2);
  const s1: Record<string, StudyTraceScalar> = { activeEntity: 'B', seat: seatB, facing: 'OUT', stepDelta: -2 };
  const seatC = wrap(seatB - 3);
  const s2: Record<string, StudyTraceScalar> = { activeEntity: 'C', seat: seatC, facing: 'IN', stepDelta: -3 };
  const seatD = wrap(1 + Math.floor(seats / 2));
  const s3: Record<string, StudyTraceScalar> = { activeEntity: 'D', seat: seatD, facing: 'IN', stepDelta: Math.floor(seats / 2) };

  return {
    id: slugTraceId('circular_seating', `${seats}-seat`),
    domain: 'circular_seating',
    title: input.title || `${seats}-Person Circular Seating Polarity Trace`,
    parameters: { seats },
    computedAt: nowIso,
    totalSteps: 4,
    snapshots: [
      {
        step: 0,
        label: 'Anchor A (Facing IN)',
        state: s0,
        diff: [],
        annotation: 'Pin A at seat 1 facing IN: left = clockwise (+1), right = counter-clockwise (−1).',
        formula: 'IN: right = −1 mod N',
        conceptId: cIds[0],
        sourceChunkId: sChunks[0],
        highlightKey: 'seat',
      },
      {
        step: 1,
        label: 'Place B (2nd Right of A)',
        state: s1,
        diff: computeStateDiff(s0, s1),
        annotation: `A faces IN, so 2nd right moves counter-clockwise (−2) to seat ${seatB}. B faces OUT, inverting polarity.`,
        formula: `seat(B) = wrap(1 − 2) = ${seatB}`,
        conceptId: cIds[1 % cIds.length],
        sourceChunkId: sChunks[1 % sChunks.length],
        highlightKey: 'seat',
      },
      {
        step: 2,
        label: 'Place C (3rd Left of B)',
        state: s2,
        diff: computeStateDiff(s1, s2),
        annotation: `B faces OUT, so 3rd left moves counter-clockwise (−3) from seat ${seatB} to seat ${seatC}.`,
        formula: `seat(C) = wrap(${seatB} − 3) = ${seatC}`,
        conceptId: cIds[1 % cIds.length],
        sourceChunkId: sChunks[1 % sChunks.length],
        highlightKey: 'seat',
      },
      {
        step: 3,
        label: 'Place D Opposite A',
        state: s3,
        diff: computeStateDiff(s2, s3),
        annotation: `Opposite across a ${seats}-seat circle offsets by +${Math.floor(seats / 2)}, anchoring D at seat ${seatD}.`,
        formula: `seat(D) = wrap(1 + ${Math.floor(seats / 2)}) = ${seatD}`,
        conceptId: cIds[0],
        sourceChunkId: sChunks[0],
        highlightKey: 'seat',
      },
    ],
  };
}

function buildFloorConstraintTrace(input: ComputeStepTraceInput): StudyExecutionTrace {
  const params = input.parameters || {};
  const totalFloors = Math.trunc(clamp(Number(params.totalFloors ?? 7), 4, 12));
  const nowIso = input.nowIso || new Date().toISOString();
  const cIds = input.conceptIds || ['floor-between-inclusive', 'people-between-exclusive'];
  const sChunks = input.sourceChunkIds || ['logic-floor-01', 'logic-floor-02'];

  const s0: Record<string, StudyTraceScalar> = { placedCount: 1, floorP: 6, floorQ: 0, vacantFloor: 0, remainingSlots: totalFloors - 1 };
  const s1: Record<string, StudyTraceScalar> = { placedCount: 2, floorP: 6, floorQ: 3, vacantFloor: 0, remainingSlots: totalFloors - 2 };
  const s2: Record<string, StudyTraceScalar> = { placedCount: 3, floorP: 6, floorQ: 3, vacantFloor: 1, remainingSlots: totalFloors - 4 };
  const s3: Record<string, StudyTraceScalar> = { placedCount: 6, floorP: 6, floorQ: 3, vacantFloor: 1, remainingSlots: 0 };

  return {
    id: slugTraceId('floor_constraint', `${totalFloors}-floor`),
    domain: 'floor_constraint',
    title: input.title || `${totalFloors}-Floor Vacant-Slot Deduction Trace`,
    parameters: { totalFloors },
    computedAt: nowIso,
    totalSteps: 4,
    snapshots: [
      {
        step: 0,
        label: 'Anchor P = Floor 6',
        state: s0,
        diff: [],
        annotation: `Initialize ${totalFloors} slots (1 vacant). Fix P on floor 6.`,
        formula: 'slot(P) = 6',
        conceptId: cIds[0],
        sourceChunkId: sChunks[0],
        highlightKey: 'remainingSlots',
      },
      {
        step: 1,
        label: 'Propagate Q (2 Floors Below)',
        state: s1,
        diff: computeStateDiff(s0, s1),
        annotation: 'Exactly 2 floors between P(6) and Q places Q on floor 3 (floors 4 and 5 lie inside the gap).',
        formula: '|6 − 3| − 1 = 2',
        conceptId: cIds[0],
        sourceChunkId: sChunks[0],
        highlightKey: 'floorQ',
      },
      {
        step: 2,
        label: 'Eliminate Odd Floors Below 4',
        state: s2,
        diff: computeStateDiff(s1, s2),
        annotation: 'R occupies floor 4 (above Q=3). Odd floor below 4 excluding Q(3) forces Vacant = Floor 1.',
        formula: 'vacant ∈ {1, 3} \\ {3} = {1}',
        conceptId: cIds[1 % cIds.length],
        sourceChunkId: sChunks[1 % sChunks.length],
        highlightKey: 'vacantFloor',
      },
      {
        step: 3,
        label: 'Complete Remaining Assignments',
        state: s3,
        diff: computeStateDiff(s2, s3),
        annotation: 'S sits immediately above vacant (floor 2). T > U on remaining {5, 7} puts T = Floor 7 and U = Floor 5.',
        formula: 'T = 7, U = 5, S = 2, Vacant = 1',
        conceptId: cIds[1 % cIds.length],
        sourceChunkId: sChunks[1 % sChunks.length],
        highlightKey: 'placedCount',
      },
    ],
  };
}

function buildDijkstraTrace(input: ComputeStepTraceInput): StudyExecutionTrace {
  const params = input.parameters || {};
  const edgeBA = Math.max(1, Math.min(10, Math.round(Number(params.edgeWeight ?? 2))));
  const nowIso = input.nowIso || new Date().toISOString();
  const cIds = input.conceptIds || ['pq', 'lock', 'relax', 'nonneg'];
  const sChunks = input.sourceChunkIds || ['alg-dijk-01', 'alg-dijk-02'];
  const wSA = 4;
  const wSB = 1;
  const wAT = 1;
  const wBT = 6;
  const relaxedA = Math.min(wSA, wSB + edgeBA);
  const settledT = Math.min(wSB + wBT, relaxedA + wAT);

  const s0: Record<string, StudyTraceScalar> = { popped: 'S', distS: 0, distA: 99, distB: 99, distT: 99, relaxedEdge: 'init', settled: 'S' };
  const s1: Record<string, StudyTraceScalar> = { popped: 'B', distS: 0, distA: wSA, distB: wSB, distT: 99, relaxedEdge: 'S->A,S->B', settled: 'S,B' };
  const s2: Record<string, StudyTraceScalar> = { popped: 'A', distS: 0, distA: relaxedA, distB: wSB, distT: wSB + wBT, relaxedEdge: 'B->A,B->T', settled: 'S,B,A' };
  const s3: Record<string, StudyTraceScalar> = { popped: 'T', distS: 0, distA: relaxedA, distB: wSB, distT: settledT, relaxedEdge: 'A->T', settled: 'S,B,A,T' };

  return {
    id: slugTraceId('dijkstra_shortest_path', `ba-${edgeBA}`),
    domain: 'dijkstra_shortest_path',
    title: input.title || `Dijkstra Shortest-Path Relaxation (B→A = ${edgeBA})`,
    parameters: { edgeWeight: edgeBA },
    computedAt: nowIso,
    totalSteps: 4,
    snapshots: [
      {
        step: 0,
        label: 'Initialize Source S = 0',
        state: s0,
        diff: [],
        annotation: 'Pin dist[S] = 0 and push (0, S) into the min-priority queue. All other vertices start at ∞.',
        formula: 'dist[S] = 0, others = ∞',
        conceptId: cIds[0],
        sourceChunkId: sChunks[0],
        highlightKey: 'distS',
      },
      {
        step: 1,
        label: 'Relax Outgoing Edges of S, Pop B',
        state: s1,
        diff: computeStateDiff(s0, s1),
        annotation: `From S: A becomes ${wSA}, B becomes ${wSB}. Because weights are ≥ 0, min node B (${wSB}) is locked permanently.`,
        formula: `lock(B) = ${wSB} < ${wSA}`,
        conceptId: cIds[1 % cIds.length],
        sourceChunkId: sChunks[0],
        highlightKey: 'distB',
      },
      {
        step: 2,
        label: `Relax B→A (${edgeBA}) & B→T (${wBT})`,
        state: s2,
        diff: computeStateDiff(s1, s2),
        annotation: `Via B: dist[A] updates to min(${wSA}, ${wSB}+${edgeBA}) = ${relaxedA}. dist[T] becomes ${wSB + wBT}. Next min locked: A.`,
        formula: `dist[A] = min(${wSA}, ${wSB} + ${edgeBA}) = ${relaxedA}`,
        conceptId: cIds[2 % cIds.length],
        sourceChunkId: sChunks[1 % sChunks.length],
        highlightKey: 'distA',
      },
      {
        step: 3,
        label: `Relax A→T (${wAT}), Settle T = ${settledT}`,
        state: s3,
        diff: computeStateDiff(s2, s3),
        annotation: `Via A: dist[T] updates to min(${wSB + wBT}, ${relaxedA}+${wAT}) = ${settledT}. All shortest paths locked.`,
        formula: `dist[T] = min(${wSB + wBT}, ${relaxedA} + ${wAT}) = ${settledT}`,
        conceptId: cIds[3 % cIds.length],
        sourceChunkId: sChunks[1 % sChunks.length],
        highlightKey: 'distT',
      },
    ],
  };
}

export function computeStepTrace(input: ComputeStepTraceInput = {}): StudyExecutionTrace {
  const domainRaw = String(input.domain || 'successive_percent').trim() as StudyTraceDomain;
  switch (domainRaw) {
    case 'compound_growth':
      return buildCompoundGrowthTrace(input);
    case 'binary_search':
      return buildBinarySearchTrace(input);
    case 'gradient_descent':
      return buildGradientDescentTrace(input);
    case 'mixture_replacement':
      return buildMixtureReplacementTrace(input);
    case 'circular_seating':
      return buildCircularSeatingTrace(input);
    case 'floor_constraint':
      return buildFloorConstraintTrace(input);
    case 'dijkstra_shortest_path':
      return buildDijkstraTrace(input);
    case 'successive_percent':
    default:
      return buildSuccessivePercentTrace(input);
  }
}

export function buildTraceForArtifactSpec(spec: {
  id?: string;
  title?: string;
  subject?: string;
  concepts?: Array<{ id: string; label?: string; summary?: string; formula?: string; provenance?: { sourceChunkId?: string } }>;
  steps?: Array<{ id: string; order: number; title: string; detail: string; conceptId?: string; formula?: string; provenance?: { sourceChunkId?: string } }>;
  parameters?: Array<{ key: string; defaultValue?: number; value?: number }>;
  state?: { parameters?: Record<string, number> };
}): StudyExecutionTrace {
  const liveParams = spec.state?.parameters || {};
  const conceptIds = (spec.concepts || []).map(c => c.id).filter(Boolean);
  const sourceChunkIds = (spec.concepts || []).map(c => c.provenance?.sourceChunkId || '').filter(Boolean);

  if (
    typeof liveParams.markupPct === 'number' ||
    typeof liveParams.discountPct === 'number' ||
    (spec.id && spec.id.includes('di-ratios'))
  ) {
    return computeStepTrace({
      domain: 'successive_percent',
      title: spec.title ? `${spec.title} · Execution Trace` : undefined,
      parameters: {
        base: 100,
        markupPct: Number(liveParams.markupPct ?? 20),
        discountPct: Number(liveParams.discountPct ?? 20),
      },
      conceptIds: conceptIds.length ? conceptIds : undefined,
      sourceChunkIds: sourceChunkIds.length ? sourceChunkIds : undefined,
    });
  }

  // Generic deterministic trace derived from artifact steps + live parameters
  const paramKeys = Object.keys(liveParams);
  const scale = Number(liveParams[paramKeys[0] || 'scale'] ?? 1);
  const steps = (spec.steps || []).slice().sort((a, b) => a.order - b.order);
  const snapshots: StudyTraceSnapshot[] = [];
  let prevState: Record<string, StudyTraceScalar> = {
    progressPct: 0,
    activeIndex: 0,
    parameterValue: roundNum(scale, 2),
  };

  const count = Math.max(1, steps.length);
  steps.forEach((st, idx) => {
    const progressPct = roundNum(((idx + 1) / count) * 100, 0);
    const computedValue = roundNum(scale * (idx + 1), 2);
    const nextState: Record<string, StudyTraceScalar> = {
      progressPct,
      activeIndex: idx + 1,
      parameterValue: roundNum(scale, 2),
      computedValue,
    };
    snapshots.push({
      step: idx,
      label: st.title,
      state: nextState,
      diff: idx === 0
        ? [{ key: 'computedValue', before: null, after: computedValue }]
        : computeStateDiff(prevState, nextState),
      annotation: st.detail,
      formula: st.formula,
      conceptId: st.conceptId || conceptIds[Math.min(idx, Math.max(0, conceptIds.length - 1))],
      sourceChunkId: st.provenance?.sourceChunkId || sourceChunkIds[0],
      highlightKey: 'computedValue',
    });
    prevState = nextState;
  });

  if (!snapshots.length) {
    return computeStepTrace({
      domain: 'compound_growth',
      title: spec.title ? `${spec.title} · Execution Trace` : undefined,
      parameters: { principal: 100, ratePct: 10, periods: 4 },
      conceptIds: conceptIds.length ? conceptIds : undefined,
      sourceChunkIds: sourceChunkIds.length ? sourceChunkIds : undefined,
    });
  }

  return {
    id: slugTraceId('artifact', spec.id || 'generic'),
    domain: 'successive_percent',
    title: spec.title ? `${spec.title} · Step Trace` : 'Step Execution Trace',
    parameters: { ...liveParams },
    computedAt: new Date().toISOString(),
    totalSteps: snapshots.length,
    snapshots,
  };
}

export function interpolateTraceFrame(
  snapshots: StudyTraceSnapshot[],
  rawPosition: number
): InterpolatedTraceFrame {
  if (!Array.isArray(snapshots) || snapshots.length === 0) {
    const empty: StudyTraceSnapshot = {
      step: 0,
      label: 'Empty trace',
      state: {},
      diff: [],
      annotation: 'No pre-computed snapshots available.',
    };
    return {
      position: 0,
      fromStep: 0,
      toStep: 0,
      alpha: 0,
      activeSnapshot: empty,
      numericState: {},
      displayState: {},
      numericBounds: {},
    };
  }

  const maxIdx = snapshots.length - 1;
  const pos = clamp(Number.isFinite(rawPosition) ? rawPosition : 0, 0, maxIdx);
  const fromIdx = Math.floor(pos);
  const toIdx = Math.min(maxIdx, Math.ceil(pos));
  const alpha = fromIdx === toIdx ? 0 : pos - fromIdx;
  const fromSnap = snapshots[fromIdx];
  const toSnap = snapshots[toIdx];
  const activeSnapshot = snapshots[Math.round(pos)] || fromSnap;

  const numericKeys = new Set<string>();
  const numericBounds: Record<string, { min: number; max: number }> = {};
  for (const snap of snapshots) {
    if (!snap || !snap.state || typeof snap.state !== 'object') continue;
    for (const [k, v] of Object.entries(snap.state)) {
      if (typeof v === 'number' && Number.isFinite(v)) {
        numericKeys.add(k);
        const cur = numericBounds[k];
        if (!cur) numericBounds[k] = { min: Math.min(0, v), max: Math.max(1, v) };
        else {
          cur.min = Math.min(cur.min, v);
          cur.max = Math.max(cur.max, v);
        }
      }
    }
  }

  const fromState = fromSnap && fromSnap.state && typeof fromSnap.state === 'object' ? fromSnap.state : {};
  const toState = toSnap && toSnap.state && typeof toSnap.state === 'object' ? toSnap.state : {};
  const activeState = activeSnapshot && activeSnapshot.state && typeof activeSnapshot.state === 'object' ? activeSnapshot.state : {};
  const numericState: Record<string, number> = {};
  const displayState: Record<string, StudyTraceScalar> = { ...activeState };
  for (const k of numericKeys) {
    const rawA = fromState[k];
    const rawB = toState[k];
    const a = typeof rawA === 'number' && Number.isFinite(rawA) ? rawA : 0;
    const b = typeof rawB === 'number' && Number.isFinite(rawB) ? rawB : a;
    const lerped = roundNum(a + (b - a) * alpha, 2);
    numericState[k] = lerped;
    displayState[k] = lerped;
  }

  return {
    position: roundNum(pos, 3),
    fromStep: fromIdx,
    toStep: toIdx,
    alpha: roundNum(alpha, 3),
    activeSnapshot,
    numericState,
    displayState,
    numericBounds,
  };
}

export function cloneStudyExecutionTrace(trace?: StudyExecutionTrace | null): StudyExecutionTrace | undefined {
  if (!trace || typeof trace !== 'object') return undefined;
  return {
    id: String(trace.id || ''),
    domain: STUDY_TRACE_DOMAINS.includes(trace.domain) ? trace.domain : 'successive_percent',
    title: String(trace.title || ''),
    parameters: { ...(trace.parameters || {}) },
    computedAt: String(trace.computedAt || ''),
    totalSteps: Array.isArray(trace.snapshots) ? trace.snapshots.length : 0,
    snapshots: (trace.snapshots || []).map((s, idx) => ({
      step: typeof s.step === 'number' && Number.isFinite(s.step) ? s.step : idx,
      label: String(s.label || `Step ${idx + 1}`),
      state: { ...(s.state || {}) },
      diff: Array.isArray(s.diff) ? s.diff.map(d => ({ ...d })) : [],
      annotation: String(s.annotation || ''),
      ...(s.formula ? { formula: String(s.formula) } : {}),
      ...(s.conceptId ? { conceptId: String(s.conceptId) } : {}),
      ...(s.sourceChunkId ? { sourceChunkId: String(s.sourceChunkId) } : {}),
      ...(s.highlightKey ? { highlightKey: String(s.highlightKey) } : {}),
    })),
  };
}

export function validateStudyExecutionTrace(trace: unknown): { ok: boolean; errors: string[] } {
  const errors: string[] = [];
  if (!trace || typeof trace !== 'object' || Array.isArray(trace)) {
    return { ok: false, errors: ['trace must be an object.'] };
  }
  const t = trace as Record<string, unknown>;
  if (typeof t.id !== 'string' || !t.id.trim()) errors.push('trace.id must be a non-empty string.');
  if (!STUDY_TRACE_DOMAINS.includes(t.domain as StudyTraceDomain)) {
    errors.push(`trace.domain must be one of ${STUDY_TRACE_DOMAINS.join(', ')}.`);
  }
  if (!Array.isArray(t.snapshots) || t.snapshots.length === 0) {
    errors.push('trace.snapshots must be a non-empty array.');
  } else {
    t.snapshots.forEach((raw, idx) => {
      if (!raw || typeof raw !== 'object' || Array.isArray(raw)) {
        errors.push(`trace.snapshots[${idx}] must be an object.`);
        return;
      }
      const s = raw as Record<string, unknown>;
      if (typeof s.step !== 'number' || !Number.isFinite(s.step)) {
        errors.push(`trace.snapshots[${idx}].step must be a finite number.`);
      }
      if (!s.state || typeof s.state !== 'object' || Array.isArray(s.state)) {
        errors.push(`trace.snapshots[${idx}].state must be an object.`);
      }
      if (!Array.isArray(s.diff)) {
        errors.push(`trace.snapshots[${idx}].diff must be an array.`);
      }
      if (typeof s.annotation !== 'string' || !s.annotation.trim()) {
        errors.push(`trace.snapshots[${idx}].annotation must be a non-empty string.`);
      }
    });
  }
  return { ok: errors.length === 0, errors };
}
