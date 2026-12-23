import fs from 'node:fs';
import path from 'node:path';
import { GoogleGenAI } from '@google/genai';
import { acquireWarmBrowserContext } from '../server-browser.mjs';
import {
  createStudyArtifactStore,
  renderStudyArtifactHtml,
  type StudyArtifactSpec,
} from '../src/research/mcp/mcp-study-ui-bridge';
import { resolveSynchronizedSelection } from '../src/research/mcp/mcp-study-schema';
import { buildDoubleIsolatedIframeSrcdoc } from '../src/research/mcp/mcp-study-security';
import { computeStepTrace, type StudyTraceDomain } from '../src/research/mcp/mcp-study-trace';
import { scrubAnswerLeak } from '../src/research/mcp/mcp-study-pedagogy';
import { buildMalleableAnalogy } from '../src/research/mcp/mcp-study-malleable';
import { runClosedLoopStudyRavVerification } from '../src/server/services/study-rav-runner';

const MODEL = 'gemini-4-hydrogen';
const OUT_DIR = path.resolve('.playwright-cli');
const REPORT_PATH = path.resolve('benchmarks/interactive-artifacts-h4-report.json');
fs.mkdirSync(OUT_DIR, { recursive: true });
fs.mkdirSync(path.dirname(REPORT_PATH), { recursive: true });

interface BenchSet {
  id: string;
  kind: 'DI' | 'PUZZLE';
  topic: string;
  subject: string;
  traceDomain: StudyTraceDomain;
  traceParams: Record<string, number>;
  sourceText: string;
  question: string;
  options: Array<{ id: string; label: string }>;
  correctOptionId: string;
  trapOptionId: string;
  expectedAnswerContains: string;
  baselineConcepts: Array<{ id: string; label: string; summary: string; formula: string; symbol: string; colorHex: string; colorToken: string }>;
  baselineEdges: Array<{ from: string; to: string; label: string }>;
  baselineSteps: Array<{ id: string; order: number; title: string; detail: string; formula: string; conceptId: string }>;
  baselineParameters: Array<{ key: string; label: string; min: number; max: number; step: number; value: number; unit: string }>;
  baselineHints: string[];
  baselineExplainer: string[];
  baselineSlides: Array<{ title: string; bullets: string[]; narration: string }>;
}

const SETS: BenchSet[] = [
  {
    id: 'di-missing-margin',
    kind: 'DI',
    topic: 'Missing-Table Revenue, Markup & Successive Discount',
    subject: 'Data Interpretation',
    traceDomain: 'successive_percent',
    traceParams: { base: 100, markupPct: 40, discountPct: 25 },
    sourceText:
      'North branch Cost Price is ₹2,500. It marks up the price by 40%, gives a festival discount of 25%, and then gives a loyalty discount of 10% on the discounted price. Central branch had a 20% markup followed by a 20% discount on Cost Price ₹1,000.',
    question:
      'What is the North branch net profit or loss percentage on Cost Price, and how does it compare with Central branch?',
    options: [
      { id: 'a', label: 'North: −5.5% loss; Central: −4% loss' },
      { id: 'b', label: 'North: +5% profit; Central: 0% break-even' },
      { id: 'c', label: 'North: −5% loss; Central: −4% loss' },
      { id: 'd', label: 'North: −1.5% loss; Central: −2% loss' },
    ],
    correctOptionId: 'a',
    trapOptionId: 'b',
    expectedAnswerContains: '5.5',
    baselineConcepts: [
      { id: 'cp-base', label: 'Cost Price Anchor', summary: 'Initial base CP₀ before any percentage shift.', formula: 'B₀ = 100%', symbol: 'B₀', colorHex: '#3b82f6', colorToken: 'blue' },
      { id: 'markup-shift', label: 'Markup Base Shift', summary: 'Raises the running base before discounts apply.', formula: 'B₁ = B₀ × (1 + m/100)', symbol: 'M', colorHex: '#14b8a6', colorToken: 'teal' },
      { id: 'pct-change', label: 'Successive Multiplier', summary: 'Each discount acts on the new running base, never CP₀.', formula: 'net = ∏(1 + rᵢ/100) − 1', symbol: 'R', colorHex: '#f59e0b', colorToken: 'amber' },
      { id: 'pct-points', label: 'Percentage-Point Trap', summary: 'Adding +40−25−10 ignores the cross-term base shrinkage.', formula: 'Δpp ≠ Δ%', symbol: 'Δ', colorHex: '#f87171', colorToken: 'rose' },
    ],
    baselineEdges: [
      { from: 'cp-base', to: 'markup-shift', label: 'scales up' },
      { from: 'markup-shift', to: 'pct-change', label: 'feeds new base' },
      { from: 'pct-change', to: 'pct-points', label: 'contrasts with' },
    ],
    baselineSteps: [
      { id: 's1', order: 1, title: 'Anchor CP₀ at 100%', detail: 'Treat Cost Price as 1.00 so ratios work for any rupee value.', formula: 'B₀ = 1.00', conceptId: 'cp-base' },
      { id: 's2', order: 2, title: 'Apply +40% Markup', detail: 'The tagged price expands the base from 1.00 to 1.40.', formula: 'B₁ = 1.00 × 1.40 = 1.40', conceptId: 'markup-shift' },
      { id: 's3', order: 3, title: 'Apply 25% & 10% Discounts', detail: 'Both discounts shrink the inflated running base sequentially.', formula: 'B₂ = 1.40 × 0.75; B₃ = B₂ × 0.90', conceptId: 'pct-change' },
      { id: 's4', order: 4, title: 'Compare With Additive Guess', detail: 'A naïve sum misses that discounts bite into a bigger base.', formula: 'Δnet = B₃ − 1', conceptId: 'pct-points' },
    ],
    baselineParameters: [
      { key: 'markupPct', label: 'Markup %', min: 0, max: 80, step: 5, value: 40, unit: '%' },
      { key: 'discountPct', label: 'Discount %', min: 0, max: 60, step: 5, value: 25, unit: '%' },
    ],
    baselineHints: [
      'When the price is marked up first, which price does the festival discount act on?',
      'Write each percentage step as a multiplier (like 1 + r/100 and 1 − d/100) instead of adding percentages.',
      'Multiply the first two factors first, then apply the third factor to that intermediate number before comparing against 1.00.',
    ],
    baselineExplainer: [
      'Think of percentage changes like zooming a camera lens: zooming in 40% then zooming out 25% shrinks a wider frame.',
      'The naive trap adds +40 − 25 − 10 directly, forgetting each discount slices off a piece of the inflated price.',
      'Central branch illustrates the symmetric version: +20% then −20% always drops below the start because 20% of 120 is larger than 20% of 100.',
    ],
    baselineSlides: [
      { title: '1. Why +20% then −20% Loses Money', bullets: ['Markup enlarges the base', 'Discount cuts the larger base', 'Cross-term is always negative'], narration: 'Any equal markup and discount pair produces a net loss equal to m squared over 100.' },
      { title: '2. Multiply Factors, Never Add Rates', bullets: ['Convert each step to a factor', 'Chain left to right on running base', 'Compare final factor to 1.00'], narration: 'Replace mental percentage addition with a chain of multipliers.' },
      { title: '3. North vs Central Comparison', bullets: ['North has 3 sequential stages', 'Central has 2 symmetric stages', 'Both finish below Cost Price'], narration: 'Trace each branch stage by stage on the scrubber to watch the base shift.' },
    ],
  },
  {
    id: 'di-mixture-alligation',
    kind: 'DI',
    topic: 'Sequential Milk-Water Replacement & Weighted Alligation',
    subject: 'Quantitative DI',
    traceDomain: 'mixture_replacement',
    traceParams: { volume: 80, drawn: 16, cycles: 3 },
    sourceText:
      'A container holds 80 litres of pure milk. 16 litres are drawn out and replaced with water. This operation is repeated two MORE times (3 operations total).',
    question:
      'What exact volume of milk remains in the container after 3 total replacement operations?',
    options: [
      { id: 'a', label: '32.00 L' },
      { id: 'b', label: '40.96 L' },
      { id: 'c', label: '51.20 L' },
      { id: 'd', label: '38.40 L' },
    ],
    correctOptionId: 'b',
    trapOptionId: 'a',
    expectedAnswerContains: '40.96',
    baselineConcepts: [
      { id: 'vessel-vol', label: 'Fixed Vessel Volume', summary: 'Total volume stays 80 L after every refill cycle.', formula: 'V = M + W = 80 L', symbol: 'V', colorHex: '#3b82f6', colorToken: 'blue' },
      { id: 'retention-ratio', label: 'Retention Fraction', summary: 'Each cycle retains (1 − x/V) of whatever milk remains.', formula: 'r = 1 − x/V', symbol: 'r', colorHex: '#14b8a6', colorToken: 'teal' },
      { id: 'replacement-decay', label: 'Exponential Milk Decay', summary: 'Repeated draws multiply concentration by r each cycle.', formula: 'Mₙ = V × rⁿ', symbol: 'Mₙ', colorHex: '#f59e0b', colorToken: 'amber' },
      { id: 'alligation-linear', label: 'Linear Removal Trap', summary: 'Subtracting x pure milk per cycle ignores water already inside.', formula: 'V − n·x (wrong)', symbol: 'L', colorHex: '#f87171', colorToken: 'rose' },
    ],
    baselineEdges: [
      { from: 'vessel-vol', to: 'retention-ratio', label: 'sets fraction' },
      { from: 'retention-ratio', to: 'replacement-decay', label: 'compounds over n' },
      { from: 'replacement-decay', to: 'alligation-linear', label: 'avoids trap' },
    ],
    baselineSteps: [
      { id: 's1', order: 1, title: 'Compute Draw Fraction', detail: 'Drawing 16 L out of 80 L removes one-fifth of the mixture.', formula: 'x/V = 16/80 = 1/5', conceptId: 'vessel-vol' },
      { id: 's2', order: 2, title: 'Find Retention Ratio', detail: 'Four-fifths of the current milk stays after every refill.', formula: 'r = 1 − 1/5 = 4/5', conceptId: 'retention-ratio' },
      { id: 's3', order: 3, title: 'Apply Cycle by Cycle', detail: 'After cycle 1 water enters the mix, so cycle 2 removes less milk.', formula: 'Mᵢ = Mᵢ₋₁ × r', conceptId: 'replacement-decay' },
      { id: 's4', order: 4, title: 'Check Linear Trap', detail: 'Repeated subtraction hits zero too fast because it ignores dilution.', formula: 'V − 3x < V·r³', conceptId: 'alligation-linear' },
    ],
    baselineParameters: [
      { key: 'drawn', label: 'Drawn / cycle', min: 8, max: 40, step: 4, value: 16, unit: 'L' },
      { key: 'cycles', label: 'Cycles', min: 1, max: 5, step: 1, value: 3, unit: '' },
    ],
    baselineHints: [
      'After the first refill, is the liquid scooped out in cycle 2 still pure milk?',
      'What fraction of the mixture stays inside the container every time you draw out 16 L from 80 L?',
      'Multiply the remaining milk by that same retention fraction once for each of the 3 total operations.',
    ],
    baselineExplainer: [
      'Once water is stirred into the tank, every scoop removes a blend of milk and water — never pure milk again.',
      'That is why milk volume decays exponentially like compound interest in reverse, flattening out instead of hitting zero.',
      'Watch the vessel diagram on the Timeline tab: the milk bar shrinks by 20% of its CURRENT height each step, while water fills the gap.',
    ],
    baselineSlides: [
      { title: '1. Dilution Changes Every Scoop', bullets: ['Cycle 1 removes pure milk', 'Cycle 2 removes diluted blend', 'Total volume stays fixed at V'], narration: 'Each draw-and-refill takes the exact same fraction of whatever milk is left right now.' },
      { title: '2. Retention Ratio Formula', bullets: ['Keep fraction r = 1 − x/V', 'Apply r once per total cycle', 'Note "two more times" means n = 3'], narration: 'Watch the wording: once plus two more times equals three total operations.' },
      { title: '3. Linear vs Exponential Gap', bullets: ['Linear assumes no dilution', 'Exponential respects mixed draws', 'Water fills V − Mₙ'], narration: 'Use the scrubber to see water displace milk smoothly across all cycles.' },
    ],
  },
  {
    id: 'pz-circular-facing',
    kind: 'PUZZLE',
    topic: '8-Person Circular Seating with Alternating Facing (In/Out)',
    subject: 'Logical Reasoning',
    traceDomain: 'circular_seating',
    traceParams: { seats: 8 },
    sourceText:
      'Eight people (A, B, C, D, E, F, G, H) sit around a circular table. A faces the CENTER. B sits 2nd to the RIGHT of A and faces AWAY from the center. C sits 3rd to the LEFT of B. D sits opposite A. E is an immediate neighbor of A and faces OUT. F sits 2nd to the LEFT of D; D faces IN. G is NOT adjacent to B. H occupies the last seat.',
    question:
      'Counting seats clockwise from A (seat 1), which seat does C occupy? (Seat 1 = A, clockwise: 2..8; facing IN: right = CCW, left = CW.)',
    options: [
      { id: 'a', label: 'Seat 2' },
      { id: 'b', label: 'Seat 4' },
      { id: 'c', label: 'Seat 6' },
      { id: 'd', label: 'Seat 8' },
    ],
    correctOptionId: 'b',
    trapOptionId: 'c',
    expectedAnswerContains: 'Seat 4',
    baselineConcepts: [
      { id: 'circular-facing-in', label: 'Facing IN Polarity', summary: 'Looking at center: Right = CCW (−1), Left = CW (+1).', formula: 'IN: R=−1, L=+1', symbol: 'IN', colorHex: '#3b82f6', colorToken: 'blue' },
      { id: 'circular-facing-out', label: 'Facing OUT Polarity', summary: 'Looking away: Right = CW (+1), Left = CCW (−1).', formula: 'OUT: R=+1, L=−1', symbol: 'OUT', colorHex: '#f59e0b', colorToken: 'amber' },
      { id: 'mod-wrap', label: 'Modular Ring Wrap', summary: 'Counting wraps around 1..8 without linear edges.', formula: '((s−1+δ) mod 8)+1', symbol: 'mod', colorHex: '#14b8a6', colorToken: 'teal' },
      { id: 'polarity-flip', label: 'Direction Flip Trap', summary: 'Reusing A’s IN polarity for B’s OUT move lands on the opposite side.', formula: 'L(OUT) = −L(IN)', symbol: '↺', colorHex: '#f87171', colorToken: 'rose' },
    ],
    baselineEdges: [
      { from: 'circular-facing-in', to: 'mod-wrap', label: 'anchors A' },
      { from: 'mod-wrap', to: 'circular-facing-out', label: 'reaches B' },
      { from: 'circular-facing-out', to: 'polarity-flip', label: 'inverts hands' },
    ],
    baselineSteps: [
      { id: 's1', order: 1, title: 'Anchor A at Seat 1 (IN)', detail: 'A looks inward, so A’s right hand points counter-clockwise.', formula: 'A=1 (IN)', conceptId: 'circular-facing-in' },
      { id: 's2', order: 2, title: 'Step 2 Right from A to B', detail: 'Move −2 around the ring from 1 to reach 7; B faces OUT.', formula: '1 − 2 ≡ 7 (mod 8)', conceptId: 'mod-wrap' },
      { id: 's3', order: 3, title: 'Flip Polarity for B (OUT)', detail: 'Because B looks outward, B’s left hand points counter-clockwise (−1).', formula: 'B=7 (OUT), L=−1', conceptId: 'circular-facing-out' },
      { id: 's4', order: 4, title: 'Step 3 Left from B to C', detail: 'Continue −3 counter-clockwise from B to locate C.', formula: 'wrap(7 − 3)', conceptId: 'polarity-flip' },
    ],
    baselineParameters: [
      { key: 'seats', label: 'Total Seats', min: 6, max: 10, step: 2, value: 8, unit: '' },
    ],
    baselineHints: [
      'Before moving from A to B, imagine sitting in A’s chair looking at the middle of the table: which way is your right hand?',
      'When you switch to B’s chair, B looks AWAY from the table — so left and right reverse relative to the clock.',
      'From B’s seat, step counter-clockwise three chairs around the 8-seat circle to check where you land.',
    ],
    baselineExplainer: [
      'The single biggest error on circular puzzles is forgetting to rotate your shoulders when the next person flips from IN to OUT.',
      'Use the clock rule: facing IN puts LEFT clockwise; facing OUT puts RIGHT clockwise.',
      'On the Timeline tab, step through each person to watch the facing arrow flip around the circular table.',
    ],
    baselineSlides: [
      { title: '1. Clock Rule for Facing IN', bullets: ['Imagine facing the center', 'Right = CCW (−1)', 'Left = CW (+1)'], narration: 'Always lock your compass at Seat 1 before placing the second person.' },
      { title: '2. Flip Hands When Facing OUT', bullets: ['Spin 180° away from center', 'Right = CW (+1)', 'Left = CCW (−1)'], narration: 'Flipping IN to OUT mirrors left and right instantly.' },
      { title: '3. Wrap Around the Ring', bullets: ['No wall past seat 8', 'Subtract past 1 wraps to 8', 'Verify opposite pairs differ by 4'], narration: 'Modulo arithmetic guarantees every jump stays inside seats 1 through 8.' },
    ],
  },
  {
    id: 'pz-floor-vacant',
    kind: 'PUZZLE',
    topic: '7-Floor Scheduling with Vacant-Slot Off-by-One Trap',
    subject: 'Logical Reasoning',
    traceDomain: 'floor_constraint',
    traceParams: { totalFloors: 7 },
    sourceText:
      'A building has 7 numbered floors (1 = bottom, 7 = top). 6 people (P, Q, R, S, T, U) live on distinct floors and 1 floor is VACANT. P lives on floor 6. Exactly 2 floors lie between P and Q. R lives immediately above Q. The vacant floor is odd-numbered BELOW floor 4 and NOT occupied by Q or R. S lives immediately above the vacant floor. T lives above U.',
    question:
      'Which floor is VACANT, and who lives on floor 7?',
    options: [
      { id: 'a', label: 'Vacant: 1, Floor 7: T' },
      { id: 'b', label: 'Vacant: 1, Floor 7: U' },
      { id: 'c', label: 'Vacant: 5, Floor 7: T' },
      { id: 'd', label: 'Vacant: 2, Floor 7: S' },
    ],
    correctOptionId: 'a',
    trapOptionId: 'c',
    expectedAnswerContains: 'Vacant: 1',
    baselineConcepts: [
      { id: 'floor-between-inclusive', label: 'Floors Between (Slot Gap)', summary: 'Counts vacant and occupied floors alike: |f₁−f₂|−1.', formula: 'gap_slots = |f₁−f₂|−1', symbol: 'G', colorHex: '#3b82f6', colorToken: 'blue' },
      { id: 'people-between-exclusive', label: 'People Between (Skip Vacant)', summary: 'Counts only humans between two floors, ignoring empty slots.', formula: 'gap_ppl = G − vac', symbol: 'H', colorHex: '#f59e0b', colorToken: 'amber' },
      { id: 'vacant-filter', label: 'Odd-Below-4 Filter', summary: 'Intersects candidate odd slots below 4 with occupied exclusions.', formula: 'vac ∈ {1,3} \\ {Q}', symbol: '∅', colorHex: '#14b8a6', colorToken: 'teal' },
      { id: 'order-lock', label: 'Relative Order Lock', summary: 'Final two people share remaining slots by T > U.', formula: 'T > U', symbol: '>', colorHex: '#f87171', colorToken: 'rose' },
    ],
    baselineEdges: [
      { from: 'floor-between-inclusive', to: 'vacant-filter', label: 'fixes Q' },
      { from: 'vacant-filter', to: 'people-between-exclusive', label: 'isolates empty slot' },
      { from: 'vacant-filter', to: 'order-lock', label: 'leaves top pair' },
    ],
    baselineSteps: [
      { id: 's1', order: 1, title: 'Anchor P = Floor 6', detail: 'Pin the known floor inside the 7-story stack.', formula: 'P = 6', conceptId: 'floor-between-inclusive' },
      { id: 's2', order: 2, title: 'Place Q Using Slot Gap', detail: 'Two floors strictly between 6 and Q leaves floors 4 and 5 in the gap.', formula: '|6 − Q| − 1 = 2', conceptId: 'floor-between-inclusive' },
      { id: 's3', order: 3, title: 'Eliminate Occupied Odd Floors', detail: 'Candidate odd floors below 4 are {1, 3}; exclude Q’s floor.', formula: 'cand = {1,3} \\ {Q}', conceptId: 'vacant-filter' },
      { id: 's4', order: 4, title: 'Lock S and Top Pair T > U', detail: 'Place S right above the empty slot, then order T above U on remaining floors.', formula: 'S = vac+1; T > U', conceptId: 'order-lock' },
    ],
    baselineParameters: [
      { key: 'totalFloors', label: 'Building Floors', min: 6, max: 9, step: 1, value: 7, unit: '' },
    ],
    baselineHints: [
      'Notice the clue says "2 FLOORS between P and Q" — does that count empty floors inside the gap too?',
      'List every odd-numbered floor strictly below floor 4, then cross out the one already taken by Q.',
      'Once you seat S immediately above the vacant floor, only two floors remain for T and U — order T above U.',
    ],
    baselineExplainer: [
      'Vacant-floor puzzles test whether you read "floors between" (physical slots) vs "people between" (humans only).',
      'Draw the vertical stack first and treat the vacant floor as a visible empty brick — never skip it when counting.',
      'Use the Timeline tab to watch each constraint eliminate candidate slots until the whole 7-floor tower locks.',
    ],
    baselineSlides: [
      { title: '1. Physical Floors vs People', bullets: ['"Floors between" counts empty slots', '"People between" skips empty slots', 'Always label every brick 1..7'], narration: 'Drawing the vacant slot as a real brick prevents off-by-one slips.' },
      { title: '2. Intersect Domain Constraints', bullets: ['Odd below 4 gives {1, 3}', 'Exclude Q immediately', 'Only one vacant candidate survives'], narration: 'Cross-out elimination resolves the empty floor before placing S.' },
      { title: '3. Finish With Relative Order', bullets: ['S snaps directly above vacant', 'Only two empty slots remain', 'Place T on the higher slot'], narration: 'Check every original clue against the completed building tower.' },
    ],
  },
];

async function callHydrogenWithRetry(
  client: GoogleGenAI,
  prompt: string,
  schema?: Record<string, unknown>,
  images?: Array<{ mime_type: 'image/png'; data: string }>,
  maxAttempts = 3
): Promise<{ ok: boolean; text: string; error?: string; latencyMs: number; attempts: number }> {
  const input: Array<{ type: 'text'; text: string } | { type: 'image'; mime_type: 'image/png'; data: string }> = [
    { type: 'text', text: prompt },
  ];
  if (images) {
    for (const img of images) input.push({ type: 'image', mime_type: 'image/png', data: img.data });
  }
  const t0 = Date.now();
  let lastErr = '';
  for (let i = 0; i < maxAttempts; i += 1) {
    try {
      const req: Record<string, unknown> = {
        model: MODEL,
        store: false,
        input,
        generation_config: { thinking_level: 'low' },
      };
      if (schema) {
        req.response_format = {
          type: 'text',
          mime_type: 'application/json',
          schema,
        };
      }
      const res = await client.interactions.create(req as Parameters<typeof client.interactions.create>[0]);
      const text = typeof (res as { output_text?: unknown }).output_text === 'string'
        ? String((res as { output_text: string }).output_text)
        : '';
      return { ok: true, text, latencyMs: Date.now() - t0, attempts: i + 1 };
    } catch (err: unknown) {
      lastErr = err instanceof Error ? err.message : String(err);
      const is503 = /\b503\b|service_unavailable|high demand/i.test(lastErr);
      if (is503 && i + 1 < maxAttempts) {
        const waitMs = 15000 * (i + 1);
        console.log(`  [${MODEL}] 503 high demand (attempt ${i + 1}/${maxAttempts}), retrying in ${waitMs / 1000}s...`);
        await new Promise(r => setTimeout(r, waitMs));
        continue;
      }
      break;
    }
  }
  return { ok: false, text: '', error: lastErr, latencyMs: Date.now() - t0, attempts: maxAttempts };
}

function buildArtifactFromSet(
  set: BenchSet,
  h4Data: {
    explainerSegments?: string[];
    hints?: string[];
    slides?: Array<{ title: string; bullets: string[]; narration: string }>;
  } | null
): StudyArtifactSpec {
  const store = createStudyArtifactStore();
  const trace = computeStepTrace({
    domain: set.traceDomain,
    parameters: set.traceParams,
    title: `${set.topic} · Execution Trace`,
    conceptIds: set.baselineConcepts.map(c => c.id),
  });
  const created = store.createArtifact({
    id: `h4-${set.id}`,
    title: set.topic,
    topic: set.topic,
    subject: set.subject,
    summary: set.sourceText,
    concepts: set.baselineConcepts.map(c => ({
      id: c.id,
      label: c.label,
      summary: c.summary,
      formula: c.formula,
      symbol: c.symbol,
      colorHex: c.colorHex,
      colorToken: c.colorToken,
      provenance: {
        sourceChunkId: `${set.id}-src-1`,
        excerpt: set.sourceText.slice(0, 140),
        formula: c.formula,
        dataSlice: JSON.stringify(set.traceParams),
        assumptions: ['All constraints read literally from stem.'],
      },
    })),
    edges: set.baselineEdges,
    steps: set.baselineSteps.map(s => ({
      ...s,
      provenance: {
        sourceChunkId: `${set.id}-src-1`,
        excerpt: s.detail,
        formula: s.formula,
        dataSlice: JSON.stringify(set.traceParams),
        assumptions: ['Step derived deterministically.'],
      },
    })),
    parameters: set.baselineParameters,
    questions: [
      {
        id: 'q1',
        prompt: set.question,
        conceptId: set.baselineConcepts[2]?.id || set.baselineConcepts[0].id,
        options: set.options,
        correctOptionId: set.correctOptionId,
        hints: (h4Data?.hints && h4Data.hints.length >= 2) ? h4Data.hints : set.baselineHints,
        explanation: `Correct option: ${set.options.find(o => o.id === set.correctOptionId)?.label}.`,
      },
    ],
    explainerSegments: (h4Data?.explainerSegments && h4Data.explainerSegments.length >= 2)
      ? h4Data.explainerSegments.map((text, idx) => ({
          id: `exp-${idx + 1}`,
          title: `Intuition ${idx + 1}`,
          body: text,
          conceptId: set.baselineConcepts[idx % set.baselineConcepts.length].id,
          analogy: text,
        }))
      : set.baselineExplainer.map((text, idx) => ({
          id: `exp-${idx + 1}`,
          title: `Intuition ${idx + 1}`,
          body: text,
          conceptId: set.baselineConcepts[idx % set.baselineConcepts.length].id,
          analogy: text,
        })),
    slides: (h4Data?.slides && h4Data.slides.length >= 2)
      ? h4Data.slides.map((sl, idx) => ({
          id: `sl-${idx + 1}`,
          title: sl.title,
          bullets: sl.bullets,
          narration: sl.narration,
          conceptId: set.baselineConcepts[idx % set.baselineConcepts.length].id,
        }))
      : set.baselineSlides.map((sl, idx) => ({
          id: `sl-${idx + 1}`,
          title: sl.title,
          bullets: sl.bullets,
          narration: sl.narration,
          conceptId: set.baselineConcepts[idx % set.baselineConcepts.length].id,
        })),
    symbolLedger: set.baselineConcepts.map(c => ({
      symbol: c.symbol,
      meaning: c.label,
      colorToken: c.colorToken,
      colorHex: c.colorHex,
      units: c.id.includes('pct') ? '%' : c.id.includes('vol') ? 'L' : '',
    })),
    trace,
  });
  return created.artifact;
}

async function captureAllViews(artifact: StudyArtifactSpec, id: string): Promise<{
  screenshots: Record<string, string>;
  domChecks: Record<string, unknown>;
  consoleErrors: string[];
}> {
  const html = renderStudyArtifactHtml(artifact, { bridgeNonce: 'h4-visual-nonce' });
  const screenshots: Record<string, string> = {};
  const domChecks: Record<string, unknown> = {};
  const consoleErrors: string[] = [];

  const lease = await acquireWarmBrowserContext({ timeoutMs: 12000, allowLoopbackForTest: true });
  const cdp = lease.cdp as {
    send: (m: string, p?: Record<string, unknown>, s?: string) => Promise<Record<string, unknown>>;
    eventListeners?: Set<(evt: { method?: string; params?: Record<string, unknown>; sessionId?: string }) => void>;
  };
  const sessionId = String(lease.sessionId || '');
  const listener = (evt: { method?: string; params?: Record<string, unknown>; sessionId?: string }) => {
    if (evt.sessionId && evt.sessionId !== sessionId) return;
    if (evt.method === 'Runtime.exceptionThrown') {
      const det = evt.params?.exceptionDetails as { text?: string } | undefined;
      consoleErrors.push(String(det?.text || 'exception'));
    } else if (evt.method === 'Runtime.consoleAPICalled' && evt.params?.type === 'error') {
      consoleErrors.push('console.error');
    }
  };
  try {
    cdp.eventListeners?.add(listener);
    await cdp.send('Page.enable', {}, sessionId);
    await cdp.send('Runtime.enable', {}, sessionId);
    await cdp.send('Emulation.setDeviceMetricsOverride', { width: 1024, height: 820, deviceScaleFactor: 1, mobile: false }, sessionId);
    const ft = await cdp.send('Page.getFrameTree', {}, sessionId);
    const frameId = String(((ft?.frameTree as { frame?: { id?: string } })?.frame?.id) || '');
    await cdp.send('Page.setDocumentContent', { frameId, html }, sessionId);
    await cdp.send('Runtime.evaluate', {
      expression: 'new Promise(r => requestAnimationFrame(() => requestAnimationFrame(() => setTimeout(r, 120))))',
      awaitPromise: true,
    }, sessionId);

    const snap = async (stage: string, script?: string) => {
      if (script) {
        await cdp.send('Runtime.evaluate', { expression: script, returnByValue: true, awaitPromise: true }, sessionId);
        await new Promise(r => setTimeout(r, 90));
      }
      const probeRes = await cdp.send('Runtime.evaluate', {
        expression: `(() => ({
          scrollWidth: document.documentElement.scrollWidth,
          innerWidth: window.innerWidth,
          overflowPx: Math.max(0, document.documentElement.scrollWidth - window.innerWidth),
          activeTab: (document.querySelector('.view-tab.active') && document.querySelector('.view-tab.active').getAttribute('data-view')) || '',
          hasDomainVisual: Boolean(document.querySelector('#traceVisualStage svg, .domain-visual-svg')),
          traceBarsCount: document.querySelectorAll('#traceBars .trace-bar-row').length,
          svgNodeCount: document.querySelectorAll('#conceptGraphSvg g.kg-node').length,
          ledgerCount: document.querySelectorAll('#symbolLedgerGrid .ledger-item').length,
          hintVisible: Boolean(document.getElementById('hintBox') && document.getElementById('hintBox').style.display !== 'none'),
          feedbackVisible: Boolean(document.getElementById('feedbackBox') && document.getElementById('feedbackBox').style.display !== 'none'),
        }))()`,
        returnByValue: true,
      }, sessionId);
      domChecks[stage] = (probeRes?.result as { value?: unknown })?.value;
      const shot = await cdp.send('Page.captureScreenshot', { format: 'png' }, sessionId);
      const b64 = String(shot?.data || '');
      const outPath = path.join(OUT_DIR, `h4-${id}-${stage}.png`);
      fs.writeFileSync(outPath, Buffer.from(b64, 'base64'));
      screenshots[stage] = outPath;
    };

    await snap('map');
    await snap('timeline', `(() => {
      const tab = document.getElementById('viewTabTimeline'); if (tab) tab.click();
      const next = document.getElementById('tlNextBtn'); if (next) { next.click(); next.click(); }
    })()`);
    await snap('explainer', `(() => { const tab = document.getElementById('viewTabExplainer'); if (tab) tab.click(); })()`);
    await snap('slides', `(() => {
      const tab = document.getElementById('viewTabSlides'); if (tab) tab.click();
      const nb = document.getElementById('toggleNarrationBtn'); if (nb) nb.click();
    })()`);
    await snap('quiz', `(() => {
      const tab = document.getElementById('viewTabQuiz'); if (tab) tab.click();
      const hb = document.getElementById('requestHintBtn'); if (hb) hb.click();
      const opts = document.querySelectorAll('#qOptions .opt-btn');
      if (opts.length > 1) opts[1].click();
    })()`);
  } finally {
    cdp.eventListeners?.delete(listener);
    await lease.release().catch(() => {});
  }
  return { screenshots, domChecks, consoleErrors };
}

async function main() {
  const apiKey = process.env.GEMINI_API_KEY || '';
  const client = apiKey
    ? new GoogleGenAI({ apiKey, httpOptions: { headers: { 'User-Agent': 'aistudio-build' } } })
    : null;

  console.log(`=== Interactive Explanation Benchmark (${MODEL}) ===`);
  let h4Available = false;
  let probeInfo: Record<string, unknown> = { ok: false, error: 'GEMINI_API_KEY missing' };
  if (client) {
    const probe = await callHydrogenWithRetry(client, 'Reply with exact word: READY', undefined, undefined, 1);
    h4Available = probe.ok;
    probeInfo = probe;
    console.log(`Hydrogen probe: ${probe.ok ? 'AVAILABLE' : 'UNAVAILABLE'} (${probe.latencyMs}ms) ${probe.error || probe.text.trim()}`);
  }

  const results: Array<Record<string, unknown>> = [];
  for (const set of SETS) {
    console.log(`\n--- Set: ${set.id} (${set.kind}) ---`);
    let h4Authored: {
      explainerSegments?: string[];
      hints?: string[];
      slides?: Array<{ title: string; bullets: string[]; narration: string }>;
    } | null = null;
    let authorStatus: Record<string, unknown> = { source: 'deterministic_baseline' };

    if (client && h4Available) {
      const prompt = `You are designing a visually interactive study artifact to EXPLAIN (not merely solve) this tough ${set.kind} problem to a student.
Topic: ${set.topic}
Problem: ${set.sourceText}
Question: ${set.question}
Options: ${set.options.map(o => `${o.id}) ${o.label}`).join(' | ')}

Return JSON with:
- explainerSegments: 3 crisp intuitive paragraphs (with vivid domain-appropriate analogies; DO NOT state the final answer or option letter).
- hints: 3 progressive Socratic hints escalating from intuition -> structure -> final check (STRICTLY DO NOT reveal the final numeric/seat/floor answer or option letter).
- slides: 3 summary slides, each with title, bullets (3 short lines), and narration (1-2 spoken sentences).`;
      const schema = {
        type: 'object',
        properties: {
          explainerSegments: { type: 'array', items: { type: 'string' } },
          hints: { type: 'array', items: { type: 'string' } },
          slides: {
            type: 'array',
            items: {
              type: 'object',
              properties: {
                title: { type: 'string' },
                bullets: { type: 'array', items: { type: 'string' } },
                narration: { type: 'string' },
              },
              required: ['title', 'bullets', 'narration'],
            },
          },
        },
        required: ['explainerSegments', 'hints', 'slides'],
      };
      const authored = await callHydrogenWithRetry(client, prompt, schema, undefined, 2);
      if (authored.ok) {
        try {
          h4Authored = JSON.parse(authored.text);
          authorStatus = { source: MODEL, latencyMs: authored.latencyMs, attempts: authored.attempts };
        } catch (err) {
          authorStatus = { source: 'deterministic_baseline', parseError: String(err) };
        }
      } else {
        authorStatus = { source: 'deterministic_baseline', h4Error: authored.error };
      }
    } else if (client && !h4Available) {
      authorStatus = { source: 'deterministic_baseline', h4Error: probeInfo.error };
    }

    const artifact = buildArtifactFromSet(set, h4Authored);
    const wrapped = buildDoubleIsolatedIframeSrcdoc(renderStudyArtifactHtml(artifact, { bridgeNonce: 'n' }), {
      bridgeNonce: 'n',
      title: artifact.title,
    });
    const cspOk = /connect-src\s+(?:'|&#39;|&#x27;)none(?:'|&#39;|&#x27;)/.test(wrapped) && /sandbox="(?:allow-scripts)"/.test(wrapped);
    const sync = resolveSynchronizedSelection(artifact, { conceptId: artifact.concepts[1].id });

    // Audit hint leaks across all hints
    const q0 = artifact.questions[0];
    const hintLeakResults = (q0?.hints || []).map(h => {
      const scrubbed = scrubAnswerLeak(h, q0);
      return { original: h, scrubbed, leaked: scrubbed !== h };
    });
    const hintLeakCount = hintLeakResults.filter(r => r.leaked).length;

    // Malleable analogy check for domain fit (ensure no finance leaks on spatial puzzles)
    const sportsAnalogy = buildMalleableAnalogy('sports', set.topic, artifact.concepts[0].label, 0);
    const financeLeakOnPuzzle =
      set.kind === 'PUZZLE' && /\$|drawdown|profit|discount|markup|portfolio/i.test(sportsAnalogy);

    // Real Chromium multi-view screenshot capture
    const cap = await captureAllViews(artifact, set.id);

    // Optional live Hydrogen visual explanation judge over rendered screenshots
    let vlmJudge: Record<string, unknown> = { used: false, reason: h4Available ? 'not_run' : probeInfo.error };
    if (client && h4Available) {
      const imgBlocks = ['map', 'timeline', 'quiz'].map(k => ({
        mime_type: 'image/png' as const,
        data: fs.readFileSync(cap.screenshots[k]).toString('base64'),
      }));
      const judgePrompt = `You are a pedagogy & visual-UI critic reviewing 3 screenshots (Concept Map, Execution Trace Timeline, Scaffolded Quiz) of an interactive study artifact explaining:
"${set.topic}" (${set.kind}).
Evaluate EXPLANATION QUALITY (not solving accuracy). Score 1-10 for each dimension:
- intuitionClarity: How clearly does the UI build intuition rather than showing a wall of text?
- visualRepresentationRichness: Does the Timeline/Map show domain-specific visuals (e.g., circle for seating, building stack for floors, vessel for mixture, multiplier curve for %)? Or only generic bars/boxes?
- symbolLedgerConsistency: Are symbols & colors consistent across views?
- interactiveScaffolding: Does the UI support step scrubbing and non-leaking Socratic hints?
- topDefect: The single highest-impact visual explanation weakness you see in the screenshots.`;
      const judgeSchema = {
        type: 'object',
        properties: {
          intuitionClarity: { type: 'number' },
          visualRepresentationRichness: { type: 'number' },
          symbolLedgerConsistency: { type: 'number' },
          interactiveScaffolding: { type: 'number' },
          topDefect: { type: 'string' },
          summary: { type: 'string' },
        },
        required: ['intuitionClarity', 'visualRepresentationRichness', 'symbolLedgerConsistency', 'interactiveScaffolding', 'topDefect', 'summary'],
      };
      const judged = await callHydrogenWithRetry(client, judgePrompt, judgeSchema, imgBlocks, 2);
      if (judged.ok) {
        try {
          vlmJudge = { used: true, model: MODEL, latencyMs: judged.latencyMs, ...JSON.parse(judged.text) };
        } catch (err) {
          vlmJudge = { used: false, parseError: String(err) };
        }
      } else {
        vlmJudge = { used: false, error: judged.error };
      }
    }

    // Closed-loop RaV runner verification
    const storeForRav = createStudyArtifactStore();
    storeForRav.createArtifact({
      id: artifact.id,
      title: artifact.title,
      topic: artifact.topic,
      subject: artifact.subject,
      summary: artifact.summary,
      concepts: artifact.concepts,
      edges: artifact.edges,
      steps: artifact.steps,
      parameters: artifact.parameters,
      questions: artifact.questions,
      symbolLedger: artifact.symbolLedger,
      trace: artifact.trace,
    });
    const rav = await runClosedLoopStudyRavVerification({
      workspaceId: 'bench-h4',
      artifactId: artifact.id,
      registryBridge: {
        getStudyArtifact: (idOrUri: string) => storeForRav.getArtifact(idOrUri),
        applyStudyRavRevision: (idOrUri: string, input) => storeForRav.applyRavRevision(idOrUri, input),
        recordStudyRavResult: (idOrUri: string, summary) => storeForRav.recordRavResult(idOrUri, summary),
        verifyStudyArtifactStatic: (idOrUri: string, options) => storeForRav.verifyArtifactStatic(idOrUri, options),
        getStudyArtifactEvents: () => [],
      },
      getServerAiClient: client && h4Available ? async () => client : null,
      getGeminiApiKeys: apiKey && h4Available ? () => [apiKey] : () => [],
      useVlm: h4Available,
      vlmModel: MODEL,
      forceRav: true,
      maxRevisions: 2,
    });

    console.log(
      `  author=${authorStatus.source} | csp=${cspOk} | consoleErr=${cap.consoleErrors.length} | hintLeaks=${hintLeakCount} | finLeakOnPuzzle=${financeLeakOnPuzzle} | ravScore=${rav.overallScore} | domainSvg=${(cap.domChecks.timeline as { hasDomainVisual?: boolean })?.hasDomainVisual}`
    );
    results.push({
      id: set.id,
      kind: set.kind,
      topic: set.topic,
      traceDomain: set.traceDomain,
      authorStatus,
      cspOk,
      syncOk: Boolean(sync.selectedNodeId),
      hintLeakCount,
      financeLeakOnPuzzle,
      malleableAnalogySample: sportsAnalogy.slice(0, 140),
      domChecks: cap.domChecks,
      consoleErrors: cap.consoleErrors,
      screenshots: cap.screenshots,
      rav: {
        passed: rav.passed,
        overallScore: rav.overallScore,
        vlmUsed: rav.vlmUsed,
        vlmSummary: rav.vlmSummary,
        revisionCount: rav.revisionCount,
        domSummary: rav.domSummary,
      },
      vlmJudge,
    });
  }

  const report = {
    timestamp: new Date().toISOString(),
    model: MODEL,
    h4Available,
    probeInfo,
    results,
  };
  fs.writeFileSync(REPORT_PATH, JSON.stringify(report, null, 2));
  console.log(`\nReport written to ${REPORT_PATH}`);
  process.exit(0);
}

main().catch(err => {
  console.error('Benchmark failed:', err);
  process.exit(1);
});
