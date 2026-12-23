/**
 * Step 7: Symbol Ledger & Pedagogy-First Authoring Pipeline
 *
 * Implements:
 * - Symbol Ledger (symbol -> meaning -> color token -> units) planned before
 *   generating or rendering SVG/Canvas/HTML representations so labels, units,
 *   and color tokens remain invariant across concept map, chart, and steps.
 * - Symbolic Cognitive Scaffolding State (attemptCount, hintTier, misconceptionTag)
 *   escalating progressively:
 *     1. socratic_question
 *     2. structural_hint
 *     3. faded_worked_example
 *     4. full_reveal
 *   while preventing premature answer-dumping.
 *
 * Pure zero-dependency TypeScript (browser & server safe, DAG leaf module).
 */

export type StudyColorToken = 'slate' | 'blue' | 'amber' | 'green' | 'teal' | 'rose';

export const STUDY_COLOR_TOKENS: readonly StudyColorToken[] = [
  'slate',
  'blue',
  'amber',
  'green',
  'teal',
  'rose',
];

export const SYMBOL_COLOR_PALETTE: Record<StudyColorToken, { hex: string; label: string }> = {
  slate: { hex: '#94a3b8', label: 'Slate' },
  blue: { hex: '#3b82f6', label: 'Blue' },
  amber: { hex: '#f59e0b', label: 'Amber' },
  green: { hex: '#22c55e', label: 'Green' },
  teal: { hex: '#14b8a6', label: 'Teal' },
  rose: { hex: '#f43f5e', label: 'Rose' },
};

export type StudySymbolRole =
  | 'baseline'
  | 'rate'
  | 'intermediate'
  | 'output'
  | 'cross_term'
  | 'parameter'
  | 'variable';

export const STUDY_SYMBOL_ROLES: readonly StudySymbolRole[] = [
  'baseline',
  'rate',
  'intermediate',
  'output',
  'cross_term',
  'parameter',
  'variable',
];

export interface StudySymbolLedgerEntry {
  id: string;
  symbol: string;
  meaning: string;
  colorToken: StudyColorToken;
  colorHex: string;
  units: string;
  role: StudySymbolRole;
  conceptId?: string;
  seriesId?: string;
}

export interface StudyPedagogyPlan {
  plannedBeforeRender: boolean;
  learningObjective: string;
  prereqOrder: string[];
  antiAnswerLeakGuard: boolean;
  ledgerVersion: number;
  notationRule: string;
}

export interface StudySymbolConsistencyIssue {
  code:
    | 'empty_ledger'
    | 'duplicate_symbol'
    | 'invalid_color_token'
    | 'color_hex_mismatch'
    | 'missing_units'
    | 'series_color_drift'
    | 'unregistered_concept_symbol';
  severity: 'error' | 'warning';
  entityRef: string;
  message: string;
}

export interface StudySymbolConsistencyReport {
  ok: boolean;
  coveragePct: number;
  repairedCount: number;
  issues: StudySymbolConsistencyIssue[];
}

export type StudyScaffoldingStage =
  | 'initial'
  | 'socratic_question'
  | 'structural_hint'
  | 'faded_worked_example'
  | 'full_reveal';

export const STUDY_SCAFFOLDING_LADDER: readonly StudyScaffoldingStage[] = [
  'socratic_question',
  'structural_hint',
  'faded_worked_example',
  'full_reveal',
];

export const STUDY_SCAFFOLDING_STAGE_LABELS: Record<StudyScaffoldingStage, string> = {
  initial: 'Cold Probe',
  socratic_question: 'Tier 1 · Socratic Question',
  structural_hint: 'Tier 2 · Structural Hint',
  faded_worked_example: 'Tier 3 · Faded Worked Example',
  full_reveal: 'Tier 4 · Full Reveal',
};

export type StudyMisconceptionTag =
  | 'none'
  | 'additive_cancellation_fallacy'
  | 'base_shift_omission'
  | 'sign_or_direction_inversion'
  | 'constant_output_assumption'
  | 'domain_boundary_confusion'
  | 'premature_guess_without_hint'
  | 'unverified_derivation';

export const STUDY_MISCONCEPTION_LABELS: Record<StudyMisconceptionTag, string> = {
  none: 'None recorded',
  additive_cancellation_fallacy: 'Additive cancellation fallacy (+r and −r assumed zero)',
  base_shift_omission: 'Base-shift omission (−d% applied to B₀ instead of B₁)',
  sign_or_direction_inversion: 'Direction / sign inversion on net change',
  constant_output_assumption: 'Constant-output assumption (ignoring scale multiplier)',
  domain_boundary_confusion: 'Domain / boundary invariant confusion',
  premature_guess_without_hint: 'Unanchored guess before inspecting ledger trace',
  unverified_derivation: 'Step derivation gap between intermediate & final value',
};

export interface StudyScaffoldingState {
  attemptCount: number;
  hintTier: number;
  stage: StudyScaffoldingStage;
  misconceptionTag: StudyMisconceptionTag;
  misconceptionLabel: string;
  activePrompt: string;
  answerWithheld: boolean;
  lastEscalationReason: string;
  updatedAt: string;
}

export interface StudyPedagogyConceptInput {
  id: string;
  label: string;
  summary: string;
  formula?: string;
  role?: string;
  symbol?: string;
  colorToken?: StudyColorToken;
  colorHex?: string;
  units?: string;
}

export interface StudyPedagogyParamInput {
  key: string;
  label: string;
  unit?: string;
  value: number;
}

export interface StudyPedagogyQuestionContext {
  id?: string;
  prompt: string;
  options: Array<{ id: string; label: string }>;
  correctOptionId: string;
  explanation: string;
  hints: string[];
}

function cleanPedStr(val: unknown, maxLen: number): string {
  return String(val ?? '')
    .replace(/[\u0000-\u001f]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, maxLen);
}

function sanitizeSymId(val: unknown, maxLen = 48): string {
  return String(val ?? '')
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9_-]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, maxLen);
}

export function resolveColorHex(token: StudyColorToken | string | undefined): {
  colorToken: StudyColorToken;
  colorHex: string;
} {
  const norm = String(token || '').trim().toLowerCase() as StudyColorToken;
  if (STUDY_COLOR_TOKENS.includes(norm)) {
    return { colorToken: norm, colorHex: SYMBOL_COLOR_PALETTE[norm].hex };
  }
  return { colorToken: 'blue', colorHex: SYMBOL_COLOR_PALETTE.blue.hex };
}

export function sanitizeSymbolLedgerEntry(
  raw: unknown,
  idx = 0
): StudySymbolLedgerEntry | null {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return null;
  const obj = raw as Record<string, unknown>;
  const symbol = cleanPedStr(obj.symbol, 24);
  const meaning = cleanPedStr(obj.meaning, 140);
  if (!symbol || !meaning) return null;
  const rawToken = String(obj.colorToken || '').trim().toLowerCase() as StudyColorToken;
  const resolved = STUDY_COLOR_TOKENS.includes(rawToken)
    ? resolveColorHex(rawToken)
    : resolveColorHex(STUDY_COLOR_TOKENS[idx % STUDY_COLOR_TOKENS.length]);
  const units = cleanPedStr(obj.units || 'units', 32) || 'units';
  const rawRole = String(obj.role || 'variable').trim().toLowerCase() as StudySymbolRole;
  const role: StudySymbolRole = STUDY_SYMBOL_ROLES.includes(rawRole) ? rawRole : 'variable';
  const conceptId = obj.conceptId ? sanitizeSymId(obj.conceptId) : undefined;
  const seriesId = obj.seriesId ? sanitizeSymId(obj.seriesId) : undefined;
  const id = sanitizeSymId(obj.id || `sym-${idx + 1}-${symbol}`) || `sym-${idx + 1}`;
  return {
    id,
    symbol,
    meaning,
    colorToken: resolved.colorToken,
    colorHex: resolved.colorHex,
    units,
    role,
    ...(conceptId ? { conceptId } : {}),
    ...(seriesId ? { seriesId } : {}),
  };
}

export function buildSymbolLedgerForTopic(input: {
  topic: string;
  parameters?: StudyPedagogyParamInput[];
  concepts?: StudyPedagogyConceptInput[];
}): StudySymbolLedgerEntry[] {
  const params = Array.isArray(input.parameters) ? input.parameters : [];
  const concepts = Array.isArray(input.concepts) ? input.concepts : [];
  const isSuccessivePct = params.some(p => p.key === 'markupPct' || p.key === 'discountPct');
  const isCompoundGrowth = params.some(p => p.key === 'principal' || p.key === 'ratePct' || p.key === 'periods');
  const isGradientDescent = params.some(p => p.key === 'lr' || p.key === 'x0');
  const isBinarySearch =
    params.some(p => p.key === 'length') && params.some(p => p.key === 'target');

  const resolveConceptOverride = (
    c: StudyPedagogyConceptInput | undefined,
    fallbackSymbol: string,
    fallbackToken: StudyColorToken,
    fallbackUnits: string
  ) => {
    const token =
      c?.colorToken && STUDY_COLOR_TOKENS.includes(c.colorToken) ? c.colorToken : fallbackToken;
    const resolved = resolveColorHex(token);
    return {
      symbol: cleanPedStr(c?.symbol || fallbackSymbol, 24) || fallbackSymbol,
      colorToken: resolved.colorToken,
      colorHex: resolved.colorHex,
      units: cleanPedStr(c?.units || fallbackUnits, 32) || fallbackUnits,
    };
  };

  if (isSuccessivePct) {
    const c0 = concepts[0];
    const c1 = concepts[1] || c0;
    const c2 = concepts[2] || c1;
    const c3 = concepts[3] || c2;
    const o0 = resolveConceptOverride(c0, 'B₀', 'slate', 'units');
    const o1 = resolveConceptOverride(c1, 'B₁', 'teal', 'units');
    const o2 = resolveConceptOverride(c2, 'd', 'amber', '%');
    const o3 = resolveConceptOverride(c3, 'B₂', 'green', 'units');
    return [
      {
        id: 'sym-b0',
        symbol: o0.symbol,
        meaning: 'Initial reference quantity before sequential percentage shifts',
        colorToken: o0.colorToken,
        colorHex: o0.colorHex,
        units: o0.units,
        role: 'baseline',
        conceptId: c0?.id || 'base',
        seriesId: 'series-base',
      },
      {
        id: 'sym-r',
        symbol: 'r',
        meaning: 'First percentage markup (+r%) applied to B₀',
        colorToken: 'blue',
        colorHex: SYMBOL_COLOR_PALETTE.blue.hex,
        units: '%',
        role: 'rate',
        conceptId: c1?.id || c0?.id || 'base',
      },
      {
        id: 'sym-b1',
        symbol: o1.symbol === o0.symbol ? 'B₁' : o1.symbol,
        meaning: 'Enlarged intermediate base B₀ × (1 + r/100)',
        colorToken: o1.colorToken,
        colorHex: o1.colorHex,
        units: o1.units,
        role: 'intermediate',
        conceptId: c1?.id || c0?.id || 'base',
        seriesId: 'series-rise',
      },
      {
        id: 'sym-d',
        symbol: o2.symbol === o1.symbol ? 'd' : o2.symbol,
        meaning: 'Second percentage reduction (−d%) acting on B₁',
        colorToken: o2.colorToken,
        colorHex: o2.colorHex,
        units: o2.units,
        role: 'rate',
        conceptId: c2?.id || c1?.id || 'base',
      },
      {
        id: 'sym-b2',
        symbol: o3.symbol === o2.symbol ? 'B₂' : o3.symbol,
        meaning: 'Final value B₁ × (1 − d/100) compared against B₀',
        colorToken: o3.colorToken,
        colorHex: o3.colorHex,
        units: o3.units,
        role: 'output',
        conceptId: c3?.id || c2?.id || 'base',
        seriesId: 'series-drop',
      },
      {
        id: 'sym-cross',
        symbol: '−r·d/100',
        meaning: 'Second-order cross-term causing net loss when r = d',
        colorToken: 'rose',
        colorHex: SYMBOL_COLOR_PALETTE.rose.hex,
        units: '% pts',
        role: 'cross_term',
        conceptId: c3?.id || c2?.id || 'base',
      },
    ];
  }

  const c0 = concepts[0];
  const c1 = concepts[1] || c0;
  const c2 = concepts[2] || c1;
  const c3 = concepts[3] || c2;

  if (isCompoundGrowth) {
    const o0 = resolveConceptOverride(c0, 'P₀', 'slate', '$');
    const o1 = resolveConceptOverride(c1, 'P₁', 'teal', '$');
    const o2 = resolveConceptOverride(c2, 't', 'amber', 'yr');
    const o3 = resolveConceptOverride(c3, 'Pₜ', 'green', '$');
    return [
      {
        id: 'sym-p0',
        symbol: o0.symbol,
        meaning: c0 ? `${c0.label}: initial compounding principal` : 'Initial principal',
        colorToken: o0.colorToken,
        colorHex: o0.colorHex,
        units: o0.units,
        role: 'baseline',
        conceptId: c0?.id,
        seriesId: 'series-base',
      },
      {
        id: 'sym-rate',
        symbol: 'r%',
        meaning: 'Periodic interest / growth rate applied to current balance',
        colorToken: 'blue',
        colorHex: SYMBOL_COLOR_PALETTE.blue.hex,
        units: '%',
        role: 'rate',
        conceptId: c1?.id,
      },
      {
        id: 'sym-p1',
        symbol: o1.symbol === o0.symbol ? 'P₁' : o1.symbol,
        meaning: c1 ? `${c1.label}: balance after 1 compounding step P₀·(1+r)` : 'First-period balance',
        colorToken: o1.colorToken,
        colorHex: o1.colorHex,
        units: o1.units,
        role: 'intermediate',
        conceptId: c1?.id,
        seriesId: 'series-rise',
      },
      {
        id: 'sym-periods',
        symbol: o2.symbol === o1.symbol ? 't' : o2.symbol,
        meaning: c2 ? `${c2.label}: compounding exponent` : 'Number of compounding periods',
        colorToken: o2.colorToken,
        colorHex: o2.colorHex,
        units: o2.units,
        role: 'parameter',
        conceptId: c2?.id,
      },
      {
        id: 'sym-pt',
        symbol: o3.symbol === o2.symbol ? 'Pₜ' : o3.symbol,
        meaning: c3 ? `${c3.label}: terminal compounded balance P₀·(1+r)^t` : 'Terminal balance',
        colorToken: o3.colorToken,
        colorHex: o3.colorHex,
        units: o3.units,
        role: 'output',
        conceptId: c3?.id,
        seriesId: 'series-drop',
      },
    ];
  }

  if (isGradientDescent) {
    const o0 = resolveConceptOverride(c0, 'x₀', 'slate', 'units');
    const o1 = resolveConceptOverride(c1, 'x₁', 'teal', 'units');
    const o2 = resolveConceptOverride(c2, 'η', 'amber', 'step');
    const o3 = resolveConceptOverride(c3, 'L(x)', 'green', 'loss');
    return [
      {
        id: 'sym-x0',
        symbol: o0.symbol,
        meaning: c0 ? `${c0.label}: initial iterate before gradient steps` : 'Initial iterate',
        colorToken: o0.colorToken,
        colorHex: o0.colorHex,
        units: o0.units,
        role: 'baseline',
        conceptId: c0?.id,
        seriesId: 'series-base',
      },
      {
        id: 'sym-grad',
        symbol: '∇L',
        meaning: 'Local derivative / slope guiding descent direction',
        colorToken: 'blue',
        colorHex: SYMBOL_COLOR_PALETTE.blue.hex,
        units: 'slope',
        role: 'rate',
        conceptId: c1?.id,
      },
      {
        id: 'sym-x1',
        symbol: o1.symbol === o0.symbol ? 'x₁' : o1.symbol,
        meaning: c1 ? `${c1.label}: updated iterate x₀ − η·∇L(x₀)` : 'Next iterate',
        colorToken: o1.colorToken,
        colorHex: o1.colorHex,
        units: o1.units,
        role: 'intermediate',
        conceptId: c1?.id,
        seriesId: 'series-rise',
      },
      {
        id: 'sym-lr',
        symbol: o2.symbol === o1.symbol ? 'η' : o2.symbol,
        meaning: c2 ? `${c2.label}: learning rate step size` : 'Learning rate',
        colorToken: o2.colorToken,
        colorHex: o2.colorHex,
        units: o2.units,
        role: 'parameter',
        conceptId: c2?.id,
      },
      {
        id: 'sym-loss',
        symbol: o3.symbol === o2.symbol ? 'L(x)' : o3.symbol,
        meaning: c3 ? `${c3.label}: converged objective loss` : 'Final loss',
        colorToken: o3.colorToken,
        colorHex: o3.colorHex,
        units: o3.units,
        role: 'output',
        conceptId: c3?.id,
        seriesId: 'series-drop',
      },
    ];
  }

  if (isBinarySearch) {
    const o0 = resolveConceptOverride(c0, 'n', 'slate', 'items');
    const o1 = resolveConceptOverride(c1, 'mid', 'teal', 'idx');
    const o2 = resolveConceptOverride(c2, 'tgt', 'amber', 'val');
    const o3 = resolveConceptOverride(c3, '⌈log₂n⌉', 'green', 'probes');
    return [
      {
        id: 'sym-n',
        symbol: o0.symbol,
        meaning: c0 ? `${c0.label}: sorted search span [lo, hi]` : 'Sorted array length',
        colorToken: o0.colorToken,
        colorHex: o0.colorHex,
        units: o0.units,
        role: 'baseline',
        conceptId: c0?.id,
        seriesId: 'series-base',
      },
      {
        id: 'sym-mid',
        symbol: o1.symbol === o0.symbol ? 'mid' : o1.symbol,
        meaning: c1 ? `${c1.label}: midpoint probe bisecting candidate interval` : 'Midpoint index',
        colorToken: o1.colorToken,
        colorHex: o1.colorHex,
        units: o1.units,
        role: 'intermediate',
        conceptId: c1?.id,
        seriesId: 'series-rise',
      },
      {
        id: 'sym-tgt',
        symbol: o2.symbol === o1.symbol ? 'tgt' : o2.symbol,
        meaning: c2 ? `${c2.label}: searched target key` : 'Target key',
        colorToken: o2.colorToken,
        colorHex: o2.colorHex,
        units: o2.units,
        role: 'parameter',
        conceptId: c2?.id,
      },
      {
        id: 'sym-probes',
        symbol: o3.symbol === o2.symbol ? '⌈log₂n⌉' : o3.symbol,
        meaning: c3 ? `${c3.label}: worst-case probe count` : 'Max probes',
        colorToken: o3.colorToken,
        colorHex: o3.colorHex,
        units: o3.units,
        role: 'output',
        conceptId: c3?.id,
        seriesId: 'series-drop',
      },
    ];
  }

  const p0 = params[0];
  const p1 = params[1];
  const kSymbol = p0 ? cleanPedStr(p0.key.slice(0, 8), 16) : 'k';
  const bSymbol = p1 ? cleanPedStr(p1.key.slice(0, 8), 16) : 'b';
  const g0 = resolveConceptOverride(c0, 'x₀', 'slate', 'units');
  const g1 = resolveConceptOverride(c1, 'y₁', 'teal', 'units');
  const g2 = resolveConceptOverride(c2, bSymbol === g1.symbol ? 'b' : bSymbol, 'amber', p1?.unit || 'units');
  const g3 = resolveConceptOverride(c3, 'y', 'green', 'units');

  const used = new Set<string>([g0.symbol.toLowerCase()]);
  const uniq = (cand: string, fallback: string) => {
    const k = cand.toLowerCase();
    if (!used.has(k)) {
      used.add(k);
      return cand;
    }
    let out = fallback;
    let suffix = 2;
    while (used.has(out.toLowerCase())) {
      out = `${fallback}${suffix}`;
      suffix += 1;
    }
    used.add(out.toLowerCase());
    return out;
  };
  const symK = uniq(kSymbol, 'k');
  const symY1 = uniq(g1.symbol, 'y₁');
  const symB = uniq(g2.symbol, 'b');
  const symY = uniq(g3.symbol, 'y');

  return [
    {
      id: 'sym-x',
      symbol: g0.symbol,
      meaning: c0 ? `${c0.label}: fixed baseline probe input` : 'Baseline input anchor',
      colorToken: g0.colorToken,
      colorHex: g0.colorHex,
      units: g0.units,
      role: 'baseline',
      conceptId: c0?.id,
      seriesId: 'series-base',
    },
    {
      id: 'sym-k',
      symbol: symK,
      meaning: p0 ? `${p0.label} scaling parameter` : 'Primary scaling factor',
      colorToken: 'blue',
      colorHex: SYMBOL_COLOR_PALETTE.blue.hex,
      units: cleanPedStr(p0?.unit || 'multiplier', 24) || 'multiplier',
      role: 'parameter',
      conceptId: c1?.id,
    },
    {
      id: 'sym-y1',
      symbol: symY1,
      meaning: c1 ? `${c1.label}: scaled intermediate state (${symK}·${g0.symbol})` : 'Scaled intermediate output',
      colorToken: g1.colorToken,
      colorHex: g1.colorHex,
      units: g1.units,
      role: 'intermediate',
      conceptId: c1?.id,
      seriesId: 'series-rise',
    },
    {
      id: 'sym-b',
      symbol: symB,
      meaning: p1 ? `${p1.label} additive boundary offset` : 'Additive boundary term',
      colorToken: g2.colorToken,
      colorHex: g2.colorHex,
      units: g2.units,
      role: 'parameter',
      conceptId: c2?.id,
    },
    {
      id: 'sym-y',
      symbol: symY,
      meaning: c3 ? `${c3.label}: final transformed output` : 'Final model output',
      colorToken: g3.colorToken,
      colorHex: g3.colorHex,
      units: g3.units,
      role: 'output',
      conceptId: c3?.id,
      seriesId: 'series-drop',
    },
  ];
}

export function buildPedagogyPlan(input: {
  topic: string;
  learningObjective?: string;
  concepts?: StudyPedagogyConceptInput[];
  symbolLedger: StudySymbolLedgerEntry[];
  ledgerVersion?: number;
}): StudyPedagogyPlan {
  const concepts = Array.isArray(input.concepts) ? input.concepts : [];
  const prereqOrder = concepts.map(c => c.id);
  const symbolPreview = input.symbolLedger
    .slice(0, 4)
    .map(e => `${e.symbol} (${SYMBOL_COLOR_PALETTE[e.colorToken].label}/${e.units})`)
    .join(', ');
  return {
    plannedBeforeRender: true,
    learningObjective:
      cleanPedStr(
        input.learningObjective ||
          `Build notation-consistent intuition for ${input.topic} before formal answer verification.`,
        220
      ) || `Master ${input.topic} using locked symbol notation.`,
    prereqOrder,
    antiAnswerLeakGuard: true,
    ledgerVersion: Math.max(1, Math.trunc(Number(input.ledgerVersion || 1))),
    notationRule: symbolPreview
      ? `Locked notation across all views: ${symbolPreview}.`
      : `Locked notation across all views for ${input.topic}.`,
  };
}

export function validateSymbolLedger(rawLedger: unknown): {
  ok: boolean;
  errors: string[];
} {
  if (!Array.isArray(rawLedger) || rawLedger.length === 0) {
    return { ok: false, errors: ['symbolLedger must be a non-empty array.'] };
  }
  if (rawLedger.length > 16) {
    return { ok: false, errors: ['symbolLedger cannot exceed 16 entries.'] };
  }
  const errors: string[] = [];
  const seenSymbols = new Set<string>();
  rawLedger.forEach((raw, idx) => {
    if (!raw || typeof raw !== 'object' || Array.isArray(raw)) {
      errors.push(`symbolLedger[${idx}] must be an object.`);
      return;
    }
    const obj = raw as Record<string, unknown>;
    const symbol = cleanPedStr(obj.symbol, 24);
    const meaning = cleanPedStr(obj.meaning, 140);
    const units = cleanPedStr(obj.units, 32);
    const token = String(obj.colorToken || '').trim().toLowerCase() as StudyColorToken;
    if (!symbol) errors.push(`symbolLedger[${idx}].symbol is required.`);
    else {
      const symKey = symbol.toLowerCase();
      if (seenSymbols.has(symKey)) {
        errors.push(`symbolLedger[${idx}].symbol "${symbol}" duplicates an existing ledger symbol.`);
      }
      seenSymbols.add(symKey);
    }
    if (!meaning) errors.push(`symbolLedger[${idx}].meaning is required.`);
    if (!units) errors.push(`symbolLedger[${idx}].units is required.`);
    if (!STUDY_COLOR_TOKENS.includes(token)) {
      errors.push(
        `symbolLedger[${idx}].colorToken "${String(obj.colorToken)}" is invalid. Allowed: ${STUDY_COLOR_TOKENS.join(', ')}.`
      );
    } else if (obj.colorHex && String(obj.colorHex).toLowerCase() !== SYMBOL_COLOR_PALETTE[token].hex.toLowerCase()) {
      errors.push(
        `symbolLedger[${idx}].colorHex "${String(obj.colorHex)}" mismatches token "${token}" (${SYMBOL_COLOR_PALETTE[token].hex}).`
      );
    }
  });
  return { ok: errors.length === 0, errors };
}

export function checkSymbolLedgerConsistency(input: {
  symbolLedger?: StudySymbolLedgerEntry[];
  concepts?: StudyPedagogyConceptInput[];
  steps?: Array<{ id: string; title?: string; conceptId?: string; symbol?: string; colorHex?: string }>;
  chartSeries?: Array<{ id: string; label: string; color?: string; symbol?: string; colorHex?: string }>;
}): StudySymbolConsistencyReport {
  const ledger = Array.isArray(input.symbolLedger) ? input.symbolLedger : [];
  const issues: StudySymbolConsistencyIssue[] = [];
  if (!ledger.length) {
    return {
      ok: false,
      coveragePct: 0,
      repairedCount: 0,
      issues: [
        {
          code: 'empty_ledger',
          severity: 'error',
          entityRef: 'symbolLedger',
          message: 'Symbol Ledger has not been generated yet before rendering.',
        },
      ],
    };
  }

  const seen = new Set<string>();
  const byConcept = new Map<string, StudySymbolLedgerEntry>();
  const bySeries = new Map<string, StudySymbolLedgerEntry>();

  for (const entry of ledger) {
    const key = entry.symbol.toLowerCase();
    if (seen.has(key)) {
      issues.push({
        code: 'duplicate_symbol',
        severity: 'error',
        entityRef: entry.id,
        message: `Duplicate ledger symbol "${entry.symbol}" causes ambiguous notation.`,
      });
    }
    seen.add(key);
    if (!STUDY_COLOR_TOKENS.includes(entry.colorToken)) {
      issues.push({
        code: 'invalid_color_token',
        severity: 'error',
        entityRef: entry.id,
        message: `Symbol "${entry.symbol}" has invalid colorToken "${entry.colorToken}".`,
      });
    } else if (entry.colorHex.toLowerCase() !== SYMBOL_COLOR_PALETTE[entry.colorToken].hex.toLowerCase()) {
      issues.push({
        code: 'color_hex_mismatch',
        severity: 'warning',
        entityRef: entry.id,
        message: `Symbol "${entry.symbol}" hex ${entry.colorHex} differs from canonical ${entry.colorToken}.`,
      });
    }
    if (!cleanPedStr(entry.units, 32)) {
      issues.push({
        code: 'missing_units',
        severity: 'warning',
        entityRef: entry.id,
        message: `Symbol "${entry.symbol}" is missing explicit units.`,
      });
    }
    if (entry.conceptId && !byConcept.has(entry.conceptId)) {
      byConcept.set(entry.conceptId, entry);
    }
    if (entry.seriesId && !bySeries.has(entry.seriesId)) {
      bySeries.set(entry.seriesId, entry);
    }
  }

  const concepts = Array.isArray(input.concepts) ? input.concepts : [];
  let matchedCount = 0;
  let totalChecks = 0;
  for (const c of concepts) {
    totalChecks += 1;
    const matched =
      byConcept.get(c.id) ||
      (c.symbol ? ledger.find(l => l.symbol.toLowerCase() === c.symbol?.toLowerCase()) : undefined);
    if (matched) {
      matchedCount += 1;
      if (c.colorHex && c.colorHex.toLowerCase() !== matched.colorHex.toLowerCase()) {
        issues.push({
          code: 'color_hex_mismatch',
          severity: 'warning',
          entityRef: `concept:${c.id}`,
          message: `Concept "${c.label}" color ${c.colorHex} drifted from ledger symbol "${matched.symbol}" (${matched.colorHex}).`,
        });
      }
    } else {
      issues.push({
        code: 'unregistered_concept_symbol',
        severity: 'warning',
        entityRef: `concept:${c.id}`,
        message: `Concept "${c.label}" is not bound to a registered Symbol Ledger token.`,
      });
    }
  }

  const series = Array.isArray(input.chartSeries) ? input.chartSeries : [];
  for (const s of series) {
    totalChecks += 1;
    const matched = bySeries.get(s.id);
    if (matched) {
      matchedCount += 1;
      if (s.color && s.color.toLowerCase() !== matched.colorHex.toLowerCase()) {
        issues.push({
          code: 'series_color_drift',
          severity: 'warning',
          entityRef: `series:${s.id}`,
          message: `Chart series "${s.label}" color ${s.color} differs from ledger token ${matched.colorHex}.`,
        });
      }
    }
  }

  const steps = Array.isArray(input.steps) ? input.steps : [];
  for (const st of steps) {
    totalChecks += 1;
    const matched =
      (st.conceptId ? byConcept.get(st.conceptId) : undefined) ||
      (st.symbol ? ledger.find(l => l.symbol.toLowerCase() === st.symbol?.toLowerCase()) : undefined);
    if (matched) {
      matchedCount += 1;
      if (st.colorHex && st.colorHex.toLowerCase() !== matched.colorHex.toLowerCase()) {
        issues.push({
          code: 'color_hex_mismatch',
          severity: 'warning',
          entityRef: `step:${st.id}`,
          message: `Step "${st.title || st.id}" color ${st.colorHex} drifted from ledger symbol "${matched.symbol}" (${matched.colorHex}).`,
        });
      }
    } else {
      issues.push({
        code: 'unregistered_concept_symbol',
        severity: 'warning',
        entityRef: `step:${st.id}`,
        message: `Step "${st.title || st.id}" is not bound to a registered Symbol Ledger token.`,
      });
    }
  }

  const coveragePct = totalChecks > 0 ? Math.round((matchedCount / totalChecks) * 100) : 100;
  const hasErrors = issues.some(i => i.severity === 'error');
  return {
    ok: !hasErrors && issues.length === 0,
    coveragePct,
    repairedCount: 0,
    issues,
  };
}

export function detectMisconceptionTag(input: {
  selectedOptionId?: string;
  correctOptionId?: string;
  options?: Array<{ id: string; label: string }>;
  prompt?: string;
  attemptCount?: number;
  hintTier?: number;
}): StudyMisconceptionTag {
  const chosenId = sanitizeSymId(input.selectedOptionId || '');
  const correctId = sanitizeSymId(input.correctOptionId || '');
  if (chosenId && correctId && chosenId === correctId) {
    return 'none';
  }
  const chosenOpt = (input.options || []).find(o => sanitizeSymId(o.id) === chosenId);
  const label = cleanPedStr(chosenOpt?.label || '', 200).toLowerCase();
  const prompt = cleanPedStr(input.prompt || '', 260).toLowerCase();

  if (
    /no net change|cancel|returns? to 100|exact same value|unchanged|0%/.test(label)
  ) {
    return 'additive_cancellation_fallacy';
  }
  if (/original base|initial base|same base|ignores? intermediate/.test(label) || /discount|markup/.test(prompt)) {
    if (/double|twice|larger|gain/.test(label)) {
      return 'sign_or_direction_inversion';
    }
    return 'base_shift_omission';
  }
  if (
    /facing|clockwise|counter-?clockwise|circular|left|right|opposite|seat\s+\d|direction|north|south|east|west/.test(prompt) &&
    !/stays? fixed|constant regardless/.test(label)
  ) {
    return 'sign_or_direction_inversion';
  }
  if (/stays? fixed|constant regardless|unchanged/.test(label)) {
    return 'constant_output_assumption';
  }
  if (/undefined|zero|negative|infinity/.test(label)) {
    return 'domain_boundary_confusion';
  }
  if (Number(input.hintTier || 0) === 0 && Number(input.attemptCount || 0) <= 1) {
    return 'premature_guess_without_hint';
  }
  return 'unverified_derivation';
}

export function hintTierToStage(hintTier: number): StudyScaffoldingStage {
  const n = Math.trunc(Number(hintTier || 0));
  if (n <= 0) return 'initial';
  if (n === 1) return 'socratic_question';
  if (n === 2) return 'structural_hint';
  if (n === 3) return 'faded_worked_example';
  return 'full_reveal';
}

export function stageToHintTier(stage: StudyScaffoldingStage): number {
  switch (stage) {
    case 'socratic_question':
      return 1;
    case 'structural_hint':
      return 2;
    case 'faded_worked_example':
      return 3;
    case 'full_reveal':
      return 4;
    default:
      return 0;
  }
}

function normalizeMinus(s: string): string {
  return s.replace(/[\u2212\u2013\u2014]/g, '-');
}

function escapeRegExp(s: string): string {
  return s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

export function scrubAnswerLeak(
  text: string,
  question?: StudyPedagogyQuestionContext
): string {
  let out = normalizeMinus(cleanPedStr(text, 280));
  if (!out) return out;
  if (question?.correctOptionId) {
    const escapedId = escapeRegExp(question.correctOptionId.trim());
    if (escapedId) {
      const reOpt = new RegExp(`\\boption\\s+["']?${escapedId}["']?(?!['’]s)\\b`, 'gi');
      out = out.replace(reOpt, 'the target option');
      const reChoice = new RegExp(`\\b(?:choice|correct\\s+(?:answer|choice)|answer(?:\\s+is|\\s*:)|pick(?:ing)?)\\s+["']?${escapedId}["']?(?!['’]s)\\b`, 'gi');
      out = out.replace(reChoice, 'the target choice');
    }
    const correctOpt = question.options.find(
      o => o.id.toLowerCase() === question.correctOptionId.toLowerCase()
    );
    if (correctOpt) {
      const normLabel = normalizeMinus(correctOpt.label.trim());
      if (normLabel.length >= 4) {
        out = out.replace(new RegExp(escapeRegExp(normLabel), 'gi'), '[target expression]');
      }
      // Also scrub specific distinctive answer tokens (decimals, % values, comma-formatted ints, multi-word slot tags)
      const tokenMatches = normLabel.match(/-?\d{1,3}(?:,\d{3})*(?:\.\d+)?(?:\s*(?:%|pp|L))?|-?\d+(?:\.\d+)?(?:\s*(?:%|pp|L))?|\b(?:seat|floor|vacant)\s*:?\s*\d+\b/gi) || [];
      for (const rawTok of tokenMatches) {
        const tok = rawTok.trim();
        // Skip tiny plain integers like "1", "2", "10" unless they carry a unit or decimal or decimal-comma
        const isGenericSmallInt = /^\d{1,2}$/.test(tok);
        if (isGenericSmallInt || tok.length < 2) continue;
        // Also strip comma-less variant (e.g. 4,320 -> 4320)
        const variants = new Set<string>([tok, tok.replace(/,/g, '')]);
        for (const v of variants) {
          if (v.length >= 2) {
            out = out.replace(
              new RegExp(`(?<![A-Za-z0-9])${escapeRegExp(v)}(?![A-Za-z0-9])`, 'gi'),
              '[ ? ]'
            );
          }
        }
      }
    }
  }
  return cleanPedStr(out, 280);
}

export function buildScaffoldingPromptForStage(input: {
  stage: StudyScaffoldingStage;
  misconceptionTag: StudyMisconceptionTag;
  question: StudyPedagogyQuestionContext;
  symbolLedger: StudySymbolLedgerEntry[];
  topic: string;
}): {
  activePrompt: string;
  answerWithheld: boolean;
} {
  const { stage, misconceptionTag, question, symbolLedger, topic } = input;
  const primarySym = symbolLedger[0]?.symbol || 'B₀';
  const rateSym = symbolLedger.find(e => e.role === 'rate' || e.role === 'parameter')?.symbol || 'r';
  const interSym = symbolLedger.find(e => e.role === 'intermediate')?.symbol || 'B₁';
  const outSym = symbolLedger.find(e => e.role === 'output')?.symbol || 'B₂';
  const rawHints = Array.isArray(question.hints) ? question.hints : [];

  if (stage === 'initial') {
    return {
      activePrompt: `Reason through the Symbol Ledger (${primarySym} -> ${interSym} -> ${outSym}) before picking an option.`,
      answerWithheld: true,
    };
  }

  if (stage === 'socratic_question') {
    const customSocratic = rawHints[0] ? scrubAnswerLeak(rawHints[0], question) : '';
    const misconceptionPrompt =
      misconceptionTag === 'additive_cancellation_fallacy'
        ? `Check your base assumption: when ${rateSym} raises ${primarySym} to ${interSym}, does the next percentage act on ${primarySym} or on ${interSym}?`
        : misconceptionTag === 'base_shift_omission'
          ? `Which quantity serves as the active base during step 2 — ${primarySym} or ${interSym}? Compare both values in the trace.`
          : misconceptionTag === 'constant_output_assumption'
            ? `Move ${rateSym} from minimum to maximum: how does ${interSym} respond to ${rateSym}?`
            : customSocratic ||
              `Before computing digits, ask: what reference base does the second step of ${topic} operate on (${primarySym} vs ${interSym})?`;
    return {
      activePrompt: cleanPedStr(misconceptionPrompt, 280),
      answerWithheld: true,
    };
  }

  if (stage === 'structural_hint') {
    const baseStruct = rawHints[1] ? scrubAnswerLeak(rawHints[1], question) : '';
    const structText =
      baseStruct ||
      `Structural invariant: track the two-stage relation ${primarySym} -> ${interSym} -> ${outSym} symbolically so the multiplier factor appears explicitly.`;
    return {
      activePrompt: cleanPedStr(structText, 280),
      answerWithheld: true,
    };
  }

  if (stage === 'faded_worked_example') {
    const hasB = symbolLedger.some(s => s.symbol === 'B₁' || s.symbol === 'B₂');
    const hasP = symbolLedger.some(s => s.symbol === 'P₀' || s.symbol === 'Pₜ');
    const faded = hasB
      ? `Faded worked example: Step 1: B₁ = B₀ × (1 + r/100) = [ ? ]. Step 2: B₂ = B₁ × (1 − d/100) = [ ? ]. Compare B₂ against B₀ = 100 to deduce Net %.`
      : hasP
        ? `Faded worked example: Step 1: ${interSym} = ${primarySym} × (1 + r%/100) = [ ? ]. Step 2: scale ${interSym} over periods (${outSym} = [ ? ]) and subtract ${primarySym}.`
        : `Faded worked example: Step 1: ${interSym} = apply ${rateSym} to ${primarySym} = [ ? ]. Step 2: compute ${outSym} from ${interSym}, then compare ${outSym} vs ${primarySym}.`;
    return {
      activePrompt: cleanPedStr(faded, 280),
      answerWithheld: true,
    };
  }

  // Tier 4: full_reveal
  const optionText = question.options.find(
    o => o.id.toLowerCase() === question.correctOptionId.toLowerCase()
  )?.label;
  const fullReveal = `Full Reveal (${question.correctOptionId.toUpperCase()}${optionText ? `: ${optionText}` : ''}): ${question.explanation}`;
  return {
    activePrompt: cleanPedStr(fullReveal, 320),
    answerWithheld: false,
  };
}

export function createInitialScaffoldingState(
  input: {
    topic: string;
    question: StudyPedagogyQuestionContext;
    symbolLedger: StudySymbolLedgerEntry[];
    attemptCount?: number;
    hintTier?: number;
  }
): StudyScaffoldingState {
  const hintTier = Math.max(0, Math.min(4, Math.trunc(Number(input.hintTier || 0))));
  const stage = hintTierToStage(hintTier);
  const built = buildScaffoldingPromptForStage({
    stage,
    misconceptionTag: 'none',
    question: input.question,
    symbolLedger: input.symbolLedger,
    topic: input.topic,
  });
  return {
    attemptCount: Math.max(0, Math.trunc(Number(input.attemptCount || 0))),
    hintTier,
    stage,
    misconceptionTag: 'none',
    misconceptionLabel: STUDY_MISCONCEPTION_LABELS.none,
    activePrompt: built.activePrompt,
    answerWithheld: built.answerWithheld,
    lastEscalationReason: 'Initialized at cold cognitive probe.',
    updatedAt: new Date().toISOString(),
  };
}

export function escalateCognitiveScaffolding(
  prev: StudyScaffoldingState | undefined,
  action: 'request_hint' | 'wrong_attempt' | 'correct_attempt' | 'set_stage',
  context: {
    topic: string;
    question: StudyPedagogyQuestionContext;
    symbolLedger: StudySymbolLedgerEntry[];
    selectedOptionId?: string;
    targetStage?: StudyScaffoldingStage;
  }
): StudyScaffoldingState {
  const current: StudyScaffoldingState =
    prev ||
    createInitialScaffoldingState({
      topic: context.topic,
      question: context.question,
      symbolLedger: context.symbolLedger,
    });
  const nowIso = new Date().toISOString();

  if (action === 'correct_attempt') {
    const nextAttempts = current.attemptCount + 1;
    const revealed = buildScaffoldingPromptForStage({
      stage: 'full_reveal',
      misconceptionTag: 'none',
      question: context.question,
      symbolLedger: context.symbolLedger,
      topic: context.topic,
    });
    return {
      attemptCount: nextAttempts,
      hintTier: Math.max(current.hintTier, 1),
      stage: 'full_reveal',
      misconceptionTag: 'none',
      misconceptionLabel: STUDY_MISCONCEPTION_LABELS.none,
      activePrompt: revealed.activePrompt,
      answerWithheld: false,
      lastEscalationReason: `Verified correct answer on attempt #${nextAttempts}.`,
      updatedAt: nowIso,
    };
  }

  if (action === 'wrong_attempt') {
    const nextAttempts = current.attemptCount + 1;
    const tag = detectMisconceptionTag({
      selectedOptionId: context.selectedOptionId,
      correctOptionId: context.question.correctOptionId,
      options: context.question.options,
      prompt: context.question.prompt,
      attemptCount: nextAttempts,
      hintTier: current.hintTier,
    });
    // Step up gently by 1 tier on repeated wrong attempts, capped before full_reveal until attempt >= 4
    const maxAutoTier = nextAttempts >= 4 ? 4 : 3;
    const nextTier = Math.min(maxAutoTier, Math.max(1, current.hintTier + 1));
    const nextStage = hintTierToStage(nextTier);
    const built = buildScaffoldingPromptForStage({
      stage: nextStage,
      misconceptionTag: tag,
      question: context.question,
      symbolLedger: context.symbolLedger,
      topic: context.topic,
    });
    return {
      attemptCount: nextAttempts,
      hintTier: nextTier,
      stage: nextStage,
      misconceptionTag: tag,
      misconceptionLabel: STUDY_MISCONCEPTION_LABELS[tag],
      activePrompt: built.activePrompt,
      answerWithheld: built.answerWithheld,
      lastEscalationReason: `Misconception "${tag}" detected on attempt #${nextAttempts}; escalated to ${STUDY_SCAFFOLDING_STAGE_LABELS[nextStage]}.`,
      updatedAt: nowIso,
    };
  }

  if (action === 'set_stage' && context.targetStage) {
    const targetStage = context.targetStage;
    const targetTier = stageToHintTier(targetStage);
    const built = buildScaffoldingPromptForStage({
      stage: targetStage,
      misconceptionTag: current.misconceptionTag,
      question: context.question,
      symbolLedger: context.symbolLedger,
      topic: context.topic,
    });
    return {
      ...current,
      hintTier: targetTier,
      stage: targetStage,
      activePrompt: built.activePrompt,
      answerWithheld: built.answerWithheld,
      lastEscalationReason: `Manually set scaffolding tier to ${STUDY_SCAFFOLDING_STAGE_LABELS[targetStage]}.`,
      updatedAt: nowIso,
    };
  }

  // request_hint: advance sequentially 0 -> 1 -> 2 -> 3 -> 4
  const nextTier = Math.min(4, current.hintTier + 1);
  const nextStage = hintTierToStage(nextTier);
  const built = buildScaffoldingPromptForStage({
    stage: nextStage,
    misconceptionTag: current.misconceptionTag,
    question: context.question,
    symbolLedger: context.symbolLedger,
    topic: context.topic,
  });
  return {
    ...current,
    hintTier: nextTier,
    stage: nextStage,
    activePrompt: built.activePrompt,
    answerWithheld: built.answerWithheld,
    lastEscalationReason: `Hint requested: escalated to ${STUDY_SCAFFOLDING_STAGE_LABELS[nextStage]}.`,
    updatedAt: nowIso,
  };
}
