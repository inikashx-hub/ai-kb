/**
 * Step 6: "Malleable Prompting" Control Widgets (Words to Widgets pattern)
 *
 * Pure zero-dependency TypeScript module mapping direct GUI controls inside
 * every ui://study/<id> artifact to structured generation parameters:
 *   - depth: 'intuition' | 'balanced' | 'rigorous'
 *   - abstraction: 'analogy' | 'balanced' | 'formal'
 *   - scaffoldLevel: 'worked_example' | 'hint_only' | 'cold_recall'
 *   - analogyDomain: 'everyday' | 'finance' | 'cooking' | 'sports' | 'music' | 'software'
 *
 * Produces idempotent, provenance-preserving in-place spec updates so users
 * adjust study artifacts without re-prompting or regenerating HTML.
 */

export type StudyDepthLevel = 'intuition' | 'balanced' | 'rigorous';
export type StudyAbstractionLevel = 'analogy' | 'balanced' | 'formal';
export type StudyScaffoldLevel = 'worked_example' | 'hint_only' | 'cold_recall';
export type StudyAnalogyDomain =
  | 'everyday'
  | 'finance'
  | 'cooking'
  | 'sports'
  | 'music'
  | 'software';

export const STUDY_DEPTH_LEVELS: readonly StudyDepthLevel[] = [
  'intuition',
  'balanced',
  'rigorous',
];

export const STUDY_ABSTRACTION_LEVELS: readonly StudyAbstractionLevel[] = [
  'analogy',
  'balanced',
  'formal',
];

export const STUDY_SCAFFOLD_LEVELS: readonly StudyScaffoldLevel[] = [
  'worked_example',
  'hint_only',
  'cold_recall',
];

export const STUDY_ANALOGY_DOMAINS: readonly StudyAnalogyDomain[] = [
  'everyday',
  'finance',
  'cooking',
  'sports',
  'music',
  'software',
];

export interface StudyMalleableControls {
  depth: StudyDepthLevel;
  abstraction: StudyAbstractionLevel;
  scaffoldLevel: StudyScaffoldLevel;
  analogyDomain: StudyAnalogyDomain;
}

export const DEFAULT_STUDY_MALLEABLE_CONTROLS: StudyMalleableControls = {
  depth: 'balanced',
  abstraction: 'analogy',
  scaffoldLevel: 'hint_only',
  analogyDomain: 'everyday',
};

export const STUDY_DEPTH_LABELS: Record<StudyDepthLevel, string> = {
  intuition: 'Intuition',
  balanced: 'Balanced',
  rigorous: 'Rigorous',
};

export const STUDY_ABSTRACTION_LABELS: Record<StudyAbstractionLevel, string> = {
  analogy: 'Analogy',
  balanced: 'Balanced',
  formal: 'Formal',
};

export const STUDY_SCAFFOLD_LABELS: Record<StudyScaffoldLevel, string> = {
  worked_example: 'Worked Example',
  hint_only: 'Hint-Only',
  cold_recall: 'Cold Recall',
};

export const STUDY_ANALOGY_DOMAIN_LABELS: Record<StudyAnalogyDomain, string> = {
  everyday: 'Everyday',
  finance: 'Finance',
  cooking: 'Cooking',
  sports: 'Sports',
  music: 'Music',
  software: 'Software',
};

export interface StudyMalleableDiffEntry {
  key: keyof StudyMalleableControls;
  before: string;
  after: string;
}

export interface StudyMalleableConceptLike {
  id: string;
  label: string;
  summary: string;
  formula?: string;
}

export interface StudyMalleableSegmentLike {
  id: string;
  conceptId: string;
  heading: string;
  body: string;
  analogy: string;
  sourceChunkId: string;
  microCheckPrompt?: string;
  microCheckOptions?: Array<{ id: string; label: string }>;
  microCheckAnswerId?: string;
}

export interface StudyMalleableStepLike {
  id: string;
  order: number;
  title: string;
  detail: string;
  conceptId?: string;
  formula?: string;
}

export interface StudyMalleableSlideLike {
  id: string;
  index: number;
  title: string;
  bullets: string[];
  keyFormula?: string;
  conceptId: string;
  sourceChunkId: string;
  narrationScript: string;
}

export interface StudyMalleablePatchOp {
  op: 'replace' | 'add';
  path: string;
  value: unknown;
}

function cleanText(val: unknown, maxLen: number): string {
  return String(val ?? '')
    .replace(/[\u0000-\u001f]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, maxLen);
}

export function cloneMalleableControls(
  controls?: Partial<StudyMalleableControls> | null
): StudyMalleableControls {
  return sanitizeMalleableControls(controls, DEFAULT_STUDY_MALLEABLE_CONTROLS);
}

export function sanitizeMalleableControls(
  raw: unknown,
  fallback: Partial<StudyMalleableControls> = DEFAULT_STUDY_MALLEABLE_CONTROLS
): StudyMalleableControls {
  const baseDepth =
    fallback.depth && STUDY_DEPTH_LEVELS.includes(fallback.depth)
      ? fallback.depth
      : DEFAULT_STUDY_MALLEABLE_CONTROLS.depth;
  const baseAbs =
    fallback.abstraction && STUDY_ABSTRACTION_LEVELS.includes(fallback.abstraction)
      ? fallback.abstraction
      : DEFAULT_STUDY_MALLEABLE_CONTROLS.abstraction;
  const baseScaffold =
    fallback.scaffoldLevel && STUDY_SCAFFOLD_LEVELS.includes(fallback.scaffoldLevel)
      ? fallback.scaffoldLevel
      : DEFAULT_STUDY_MALLEABLE_CONTROLS.scaffoldLevel;
  const baseDomain =
    fallback.analogyDomain && STUDY_ANALOGY_DOMAINS.includes(fallback.analogyDomain)
      ? fallback.analogyDomain
      : DEFAULT_STUDY_MALLEABLE_CONTROLS.analogyDomain;

  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) {
    return {
      depth: baseDepth,
      abstraction: baseAbs,
      scaffoldLevel: baseScaffold,
      analogyDomain: baseDomain,
    };
  }

  const rec = raw as Record<string, unknown>;
  const rawDepth = String(rec.depth ?? '').trim().toLowerCase() as StudyDepthLevel;
  const rawAbs = String(rec.abstraction ?? '').trim().toLowerCase() as StudyAbstractionLevel;
  const rawScaffold = String(rec.scaffoldLevel ?? rec.scaffold ?? '')
    .trim()
    .toLowerCase()
    .replace(/[\s-]+/g, '_') as StudyScaffoldLevel;
  const rawDomain = String(rec.analogyDomain ?? rec.domain ?? '')
    .trim()
    .toLowerCase() as StudyAnalogyDomain;

  return {
    depth: STUDY_DEPTH_LEVELS.includes(rawDepth) ? rawDepth : baseDepth,
    abstraction: STUDY_ABSTRACTION_LEVELS.includes(rawAbs) ? rawAbs : baseAbs,
    scaffoldLevel: STUDY_SCAFFOLD_LEVELS.includes(rawScaffold) ? rawScaffold : baseScaffold,
    analogyDomain: STUDY_ANALOGY_DOMAINS.includes(rawDomain) ? rawDomain : baseDomain,
  };
}

export function validateMalleableControls(
  raw: unknown
): { ok: boolean; errors: string[] } {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) {
    return { ok: false, errors: ['malleableControls must be an object.'] };
  }
  const rec = raw as Record<string, unknown>;
  const errors: string[] = [];

  if (rec.depth !== undefined && !STUDY_DEPTH_LEVELS.includes(String(rec.depth) as StudyDepthLevel)) {
    errors.push(
      `malleableControls.depth "${String(rec.depth)}" is invalid. Allowed: ${STUDY_DEPTH_LEVELS.join(', ')}.`
    );
  }
  if (
    rec.abstraction !== undefined &&
    !STUDY_ABSTRACTION_LEVELS.includes(String(rec.abstraction) as StudyAbstractionLevel)
  ) {
    errors.push(
      `malleableControls.abstraction "${String(rec.abstraction)}" is invalid. Allowed: ${STUDY_ABSTRACTION_LEVELS.join(', ')}.`
    );
  }
  if (
    rec.scaffoldLevel !== undefined &&
    !STUDY_SCAFFOLD_LEVELS.includes(String(rec.scaffoldLevel) as StudyScaffoldLevel)
  ) {
    errors.push(
      `malleableControls.scaffoldLevel "${String(rec.scaffoldLevel)}" is invalid. Allowed: ${STUDY_SCAFFOLD_LEVELS.join(', ')}.`
    );
  }
  if (
    rec.analogyDomain !== undefined &&
    !STUDY_ANALOGY_DOMAINS.includes(String(rec.analogyDomain) as StudyAnalogyDomain)
  ) {
    errors.push(
      `malleableControls.analogyDomain "${String(rec.analogyDomain)}" is invalid. Allowed: ${STUDY_ANALOGY_DOMAINS.join(', ')}.`
    );
  }

  return { ok: errors.length === 0, errors };
}

export function isMalleableControlsEqual(
  a: StudyMalleableControls,
  b: StudyMalleableControls
): boolean {
  return (
    a.depth === b.depth &&
    a.abstraction === b.abstraction &&
    a.scaffoldLevel === b.scaffoldLevel &&
    a.analogyDomain === b.analogyDomain
  );
}

export function diffMalleableControls(
  prev: StudyMalleableControls,
  next: StudyMalleableControls
): StudyMalleableDiffEntry[] {
  const diffs: StudyMalleableDiffEntry[] = [];
  const keys: Array<keyof StudyMalleableControls> = [
    'depth',
    'abstraction',
    'scaffoldLevel',
    'analogyDomain',
  ];
  for (const key of keys) {
    if (prev[key] !== next[key]) {
      diffs.push({ key, before: prev[key], after: next[key] });
    }
  }
  return diffs;
}

export function formatMalleableSummary(controls: StudyMalleableControls): string {
  return [
    STUDY_DEPTH_LABELS[controls.depth],
    STUDY_ABSTRACTION_LABELS[controls.abstraction],
    STUDY_SCAFFOLD_LABELS[controls.scaffoldLevel],
    `${STUDY_ANALOGY_DOMAIN_LABELS[controls.analogyDomain]} analogies`,
  ].join(' · ');
}

const DOMAIN_ANALOGY_TEMPLATES: Record<StudyAnalogyDomain, string[]> = {
  everyday: [
    'Think of "{label}" as the starting sticker price on a shelf — every later change acts on whatever number is currently on that tag.',
    'Like climbing stairs and then stepping down from the higher landing, "{label}" resets where your next step begins.',
    'Picture a backpack whose weight shifts twice: "{label}" depends on the current load, not the empty bag you started with.',
    'Treat "{label}" like checking your odometer at the end of a detour — compare final reading directly against where you began.',
  ],
  finance: [
    'Like opening a portfolio at $100 principal, "{label}" locks the baseline against which every return and drawdown is measured.',
    'Similar to a quarterly rally compounding your balance, "{label}" scales up the capital that the next fee or dip hits.',
    'Just as a 20% drawdown after a 20% gain leaves $96 instead of $100, "{label}" operates on the inflated peak balance.',
    'Like computing total return net of volatility drag, "{label}" isolates the exact delta after sequential compounding.',
  ],
  cooking: [
    'Think of "{label}" as your base dough weight — scaling flour and water adjusts every ratio from that anchor.',
    'Like reducing a sauce by a fraction after adding stock, "{label}" transforms the pot currently on the stove, not the first cup.',
    'A pinch taken from a doubled batch removes more seasoning than from a single batch — that mirrors "{label}".',
    'Taste-testing the finished plate against the original recipe captures the net shift described by "{label}".',
  ],
  sports: [
    'Like a team starting a season at 0.500 baseline, "{label}" anchors how every win streak or slump shifts the standings.',
    'In a playoff bracket where momentum changes the point spread, "{label}" updates the live target each possession faces.',
    'Losing 20% of a swollen lead costs more points than losing 20% of the opening score — that asymmetry drives "{label}".',
    'Checking the final scoreboard differential against opening tip-off summarizes the net effect in "{label}".',
  ],
  music: [
    'Think of "{label}" as setting the concert pitch (A440) before shifting intervals — every ratio references that tuned root.',
    'Like raising tempo by a ratio during a bridge, "{label}" establishes the live pulse that the next ritardando scales down.',
    'Dropping tempo by the same fraction from a faster bar lands slightly slower than the opening beat — echoing "{label}".',
    'Comparing the finale measure directly to bar 1 reveals the cumulative modulation captured by "{label}".',
  ],
  software: [
    'Treat "{label}" like initializing an immutable state snapshot (state_0 = 100) before chaining pure reducer transforms.',
    'Like a middleware stage outputting state_1, "{label}" passes a mutated value forward so downstream stages read the new base.',
    'Applying a rollback factor to a scaled buffer removes more bytes than scaling up added — the exact effect in "{label}".',
    'Diffing final state_n against initial state_0 exposes the cross-term drift summarized by "{label}".',
  ],
};

export function buildMalleableAnalogy(
  domain: StudyAnalogyDomain,
  topic: string,
  conceptLabel: string,
  index: number
): string {
  const safeDomain = STUDY_ANALOGY_DOMAINS.includes(domain) ? domain : 'everyday';
  const cleanLabel = cleanText(conceptLabel || topic, 64) || 'this concept';
  const bank = DOMAIN_ANALOGY_TEMPLATES[safeDomain];
  const tpl = bank[Math.abs(index) % bank.length];
  return tpl.replace(/\{label\}/g, cleanLabel);
}

const FRAMING_MARKER = ' || ';

function stripFramingSuffix(text: string): string {
  const idx = text.indexOf(FRAMING_MARKER);
  if (idx >= 0) {
    return text.slice(0, idx).trim();
  }
  return text.trim();
}

export function adaptExplainerBody(
  rawBody: string,
  controls: StudyMalleableControls,
  formula?: string
): string {
  const core = stripFramingSuffix(rawBody);
  const fNote = formula ? ` (${cleanText(formula, 80)})` : '';
  if (controls.depth === 'intuition' && controls.abstraction === 'analogy') {
    return cleanText(
      `${core}${FRAMING_MARKER}Intuition view: focus on the direction and active reference base in the ${STUDY_ANALOGY_DOMAIN_LABELS[controls.analogyDomain].toLowerCase()} analogy before symbols.`,
      480
    );
  }
  if (controls.depth === 'rigorous' && controls.abstraction === 'formal') {
    return cleanText(
      `${core}${FRAMING_MARKER}Formal derivation${fNote}: verify factor composition, domain invariants, and second-order cross-terms explicitly.`,
      480
    );
  }
  if (controls.depth === 'rigorous') {
    return cleanText(
      `${core}${FRAMING_MARKER}Rigorous focus${fNote}: trace exact numeric sensitivity and boundary conditions across steps.`,
      480
    );
  }
  if (controls.depth === 'intuition') {
    return cleanText(
      `${core}${FRAMING_MARKER}Quick intuition: picture why sequential scaling behaves differently from simple addition.`,
      480
    );
  }
  if (controls.abstraction === 'formal') {
    return cleanText(
      `${core}${FRAMING_MARKER}Formal notation${fNote}: keep symbolic multipliers and reference indices explicit.`,
      480
    );
  }
  return cleanText(core, 480);
}

export function adaptStepDetail(
  rawDetail: string,
  controls: StudyMalleableControls,
  formula?: string
): string {
  const core = stripFramingSuffix(rawDetail);
  const fText = formula ? cleanText(formula, 80) : 'the governing relation';
  if (controls.scaffoldLevel === 'worked_example') {
    return cleanText(
      `${core}${FRAMING_MARKER}Worked example: substitute concrete baseline values into ${fText} and inspect the intermediate output.`,
      400
    );
  }
  if (controls.scaffoldLevel === 'cold_recall') {
    return cleanText(
      `${core}${FRAMING_MARKER}Cold recall check: predict this step's output before checking the formula or trace.`,
      400
    );
  }
  if (controls.depth === 'rigorous') {
    return cleanText(
      `${core}${FRAMING_MARKER}Hint-only (rigorous): justify why ${fText} holds under parameter shifts.`,
      400
    );
  }
  return cleanText(core, 400);
}

export function adaptSlideNarration(
  rawNarration: string,
  controls: StudyMalleableControls,
  conceptLabel: string
): string {
  const core = stripFramingSuffix(rawNarration);
  const domainLabel = STUDY_ANALOGY_DOMAIN_LABELS[controls.analogyDomain];
  if (controls.abstraction === 'formal') {
    return cleanText(
      `${core}${FRAMING_MARKER}Formal cue: read each symbol aloud and verify which base quantity "${conceptLabel}" scales.`,
      480
    );
  }
  if (controls.depth === 'intuition') {
    return cleanText(
      `${core}${FRAMING_MARKER}${domainLabel} cue: tie "${conceptLabel}" back to the everyday pattern before jumping to arithmetic.`,
      480
    );
  }
  if (controls.scaffoldLevel === 'cold_recall') {
    return cleanText(
      `${core}${FRAMING_MARKER}Pause and recall the key takeaway for "${conceptLabel}" before advancing to the next slide.`,
      480
    );
  }
  return cleanText(core, 480);
}

export function buildMalleablePatchOps(input: {
  topic: string;
  concepts: StudyMalleableConceptLike[];
  explainerSegments?: StudyMalleableSegmentLike[];
  steps?: StudyMalleableStepLike[];
  slides?: StudyMalleableSlideLike[];
  controls: StudyMalleableControls;
}): StudyMalleablePatchOp[] {
  const { topic, concepts, controls } = input;
  const conceptById = new Map<string, StudyMalleableConceptLike>();
  for (const c of concepts) conceptById.set(c.id, c);

  const ops: StudyMalleablePatchOp[] = [
    { op: 'replace', path: '/malleableControls', value: cloneMalleableControls(controls) },
  ];

  if (Array.isArray(input.explainerSegments) && input.explainerSegments.length > 0) {
    const nextSegs = input.explainerSegments.map((seg, idx) => {
      const concept = conceptById.get(seg.conceptId) || concepts[Math.min(idx, concepts.length - 1)];
      const label = concept?.label || seg.heading;
      const analogy =
        controls.abstraction === 'formal'
          ? `Formal anchor (${STUDY_ANALOGY_DOMAIN_LABELS[controls.analogyDomain]}): map "${label}" to ${concept?.formula || 'a multiplicative state transform'}.`
          : buildMalleableAnalogy(controls.analogyDomain, topic, label, idx);
      return {
        ...seg,
        body: adaptExplainerBody(seg.body, controls, concept?.formula),
        analogy: cleanText(analogy, 320),
      };
    });
    ops.push({ op: 'replace', path: '/explainerSegments', value: nextSegs });
  }

  if (Array.isArray(input.steps) && input.steps.length > 0) {
    const nextSteps = input.steps.map(st => ({
      ...st,
      detail: adaptStepDetail(st.detail, controls, st.formula),
    }));
    ops.push({ op: 'replace', path: '/steps', value: nextSteps });
  }

  if (Array.isArray(input.slides) && input.slides.length > 0) {
    const nextSlides = input.slides.map((sl, idx) => {
      const concept = conceptById.get(sl.conceptId) || concepts[Math.min(idx, concepts.length - 1)];
      return {
        ...sl,
        narrationScript: adaptSlideNarration(
          sl.narrationScript,
          controls,
          concept?.label || sl.title
        ),
      };
    });
    ops.push({ op: 'replace', path: '/slides', value: nextSlides });
  }

  return ops;
}
