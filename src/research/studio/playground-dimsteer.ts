// Restored from compiled artifact: dist/research/studio/playground-dimsteer.js
/**
 * DimSteer UX Adaptation — Diff-Backed Authoring Axis Sliders & PEEM Prompt Compiler.
 * Combines continuous authoring sliders (Conciseness, Citation Strictness, Trap Depth, Formality),
 * deterministic lexical Branch A vs. B diffing + per-axis output calibration, and one-click
 * PEEM-backed prompt compilation without needing open-weight activations.
 *
 * Pure zero-dependency module: zero node:* imports, browser- and server-safe.
 */
export type DimSteerAxisId = 'conciseness' | 'citationStrictness' | 'trapDepth' | 'formality';
export interface DimSteerAxisValues {
    conciseness: number;
    citationStrictness: number;
    trapDepth: number;
    formality: number;
}
export interface DimSteerAxisSpec {
    id: DimSteerAxisId;
    label: string;
    leftPole: string;
    centerLabel: string;
    rightPole: string;
    description: string;
}
export interface WordDiffSegment {
    kind: 'same' | 'del' | 'add';
    text: string;
}
export interface AxisComparisonMetric {
    id: DimSteerAxisId;
    label: string;
    aScore: number;
    bScore: number;
    delta: number;
    target: number;
}
export interface BranchDiffSummary {
    segments: WordDiffSegment[];
    identical: boolean;
    hasBoth: boolean;
    wordsA: number;
    wordsB: number;
    deltaWords: number;
    tokensA: number;
    tokensB: number;
    deltaTokens: number;
    groundedA: number;
    groundedB: number;
    deltaGroundedPct: number;
    peemA: number;
    peemB: number;
    deltaPeem: number;
    axisDiffs: AxisComparisonMetric[];
    changedTokens: number;
}
export interface CompiledDimSteerPromptResult {
    originalPrompt: string;
    compiledPrompt: string;
    changed: boolean;
    peemReport: PeemReport;
    targetedPeemAxes: string[];
    activeDirectives: string[];
    promptDiff: WordDiffSegment[];
}
/**
 * Deterministic axis measurement from text (no model activations required).
 */
/**
 * Computes compact token-level LCS diff between two texts, coalescing adjacent same/del/add spans.
 */
/**
 * Deterministically compiles the active prompt + DimSteer slider targets + PEEM 9-axis rubric
 * into an updated structured prompt in one click, along with a word-level prompt diff.
 */

/**
 * DimSteer UX Adaptation — Diff-Backed Authoring Axis Sliders & PEEM Prompt Compiler.
 * Combines continuous authoring sliders (Conciseness, Citation Strictness, Trap Depth, Formality),
 * deterministic lexical Branch A vs. B diffing + per-axis output calibration, and one-click
 * PEEM-backed prompt compilation without needing open-weight activations.
 *
 * Pure zero-dependency module: zero node:* imports, browser- and server-safe.
 */
import { auditCiteGuardSentences, estimateTokens, evaluatePeemHeuristic } from './playground-core.js';
import type { CiteGuardReport, EvidenceChunk, PeemReport } from './playground-core.js';
export const DEFAULT_DIMSTEER_AXES: DimSteerAxisValues = {
    conciseness: 50,
    citationStrictness: 50,
    trapDepth: 50,
    formality: 50,
};
export const DIMSTEER_AXIS_SPECS: DimSteerAxisSpec[] = [
    {
        id: 'conciseness',
        label: 'Conciseness',
        leftPole: 'Exhaustive',
        centerLabel: 'Balanced',
        rightPole: 'Ultra-Crisp',
        description: 'Steers output verbosity from thorough step-by-step walkthroughs to compact scannable triggers.',
    },
    {
        id: 'citationStrictness',
        label: 'Citation Strictness',
        leftPole: 'Flexible',
        centerLabel: 'Standard',
        rightPole: 'Strict [source_id]',
        description: 'Controls sentence-level [source_id] citation frequency and explicit abstention on unsupported claims.',
    },
    {
        id: 'trapDepth',
        label: 'Trap Depth',
        leftPole: 'Overview',
        centerLabel: 'Moderate',
        rightPole: 'Deep Trap Drill',
        description: 'Adjusts emphasis on boundary edge cases, distractor lures, and failure conditions.',
    },
    {
        id: 'formality',
        label: 'Formality',
        leftPole: 'Conversational',
        centerLabel: 'Neutral',
        rightPole: 'Exam-Formal',
        description: 'Shifts register from approachable tutor voice to crisp, academic examination prose.',
    },
];
const TRAP_LEXICON = [
    'trap',
    'edge',
    'exception',
    'warning',
    'caveat',
    'mistake',
    'distractor',
    'pitfall',
    'insufficient',
    'contrast',
    'versus',
    'unlike',
    'rather',
    'never',
    'always',
    'unless',
    'boundary',
    'constraint',
    'zero',
    'negative',
];
const INFORMAL_CUES = [
    "don't",
    "can't",
    "won't",
    "isn't",
    "aren't",
    "it's",
    "that's",
    "you'll",
    "we'll",
    'lets',
    "let's",
    'kinda',
    'pretty',
    'basically',
    'just',
    'hey',
    'okay',
    'cool',
    'quick',
    'stuff',
];
const FORMAL_CUES = [
    'therefore',
    'consequently',
    'moreover',
    'furthermore',
    'nevertheless',
    'specifically',
    'complement',
    'comparative',
    'expression',
    'criterion',
    'criteria',
    'rigorous',
    'sufficient',
    'insufficient',
    'conclude',
    'distinguish',
    'explicitly',
    'omitted',
    'whereas',
    'respectively',
];
const COMPACT_BLOCK_START = '[DimSteer Calibration]';
const COMPACT_BLOCK_END = '[/DimSteer Calibration]';
let cachedLexiconSets: { trap: Set<string>; informal: Set<string>; formal: Set<string> } | null = null;
function getLexiconSets(): { trap: Set<string>; informal: Set<string>; formal: Set<string> } {
    if (!cachedLexiconSets) {
        cachedLexiconSets = {
            trap: new Set(TRAP_LEXICON),
            informal: new Set(INFORMAL_CUES),
            formal: new Set(FORMAL_CUES),
        };
    }
    return cachedLexiconSets;
}
function clampAxisValue(raw: unknown, fallback = 50): number {
    const num = Number(raw);
    if (!Number.isFinite(num))
        return fallback;
    return Math.max(0, Math.min(100, Math.round(num)));
}
export function normalizeDimSteerAxes(raw: Partial<DimSteerAxisValues> | Record<string, unknown> | null | undefined): DimSteerAxisValues {
    const rec: Record<string, unknown> = raw && typeof raw === 'object' && !Array.isArray(raw) ? raw as Record<string, unknown> : {};
    return {
        conciseness: clampAxisValue(rec.conciseness, DEFAULT_DIMSTEER_AXES.conciseness),
        citationStrictness: clampAxisValue(rec.citationStrictness, DEFAULT_DIMSTEER_AXES.citationStrictness),
        trapDepth: clampAxisValue(rec.trapDepth, DEFAULT_DIMSTEER_AXES.trapDepth),
        formality: clampAxisValue(rec.formality, DEFAULT_DIMSTEER_AXES.formality),
    };
}
export function describeAxisState(axisId: DimSteerAxisId, value: number): string {
    const v = clampAxisValue(value);
    const spec = DIMSTEER_AXIS_SPECS.find((s) => s.id === axisId);
    if (!spec)
        return String(v);
    if (v <= 24)
        return `Strong ${spec.leftPole}`;
    if (v <= 42)
        return `Lean ${spec.leftPole}`;
    if (v < 58)
        return spec.centerLabel;
    if (v < 76)
        return `Lean ${spec.rightPole}`;
    return `Strong ${spec.rightPole}`;
}
export function countActiveAxisSteers(axes: Partial<DimSteerAxisValues> | Record<string, unknown> | null | undefined): number {
    const norm = normalizeDimSteerAxes(axes);
    let count = 0;
    for (const key of ['conciseness', 'citationStrictness', 'trapDepth', 'formality'] as const) {
        if (Math.abs(norm[key] - 50) >= 8)
            count += 1;
    }
    return count;
}
function splitWordsWithWhitespace(text: string): string[] {
    const trimmed = String(text || '').trim();
    if (!trimmed)
        return [];
    return trimmed.split(/\s+/).filter(Boolean);
}
/**
 * Deterministic axis measurement from text (no model activations required).
 */
export function measureOutputAxes(outputText: string, chunks: EvidenceChunk[], precomputedCiteReport?: CiteGuardReport): DimSteerAxisValues {
    const text = String(outputText || '').trim();
    if (!text) {
        return { conciseness: 0, citationStrictness: 0, trapDepth: 0, formality: 0 };
    }
    const words = splitWordsWithWhitespace(text);
    const wordCount = Math.max(1, words.length);
    const sentences = text.split(/(?<=[.!?])\s+/).filter((s) => s.trim().length > 0);
    const avgSentenceWords = wordCount / Math.max(1, sentences.length);
    // 1. Conciseness: rewards tight word count & brisk sentences (45 words -> ~88, 220 words -> ~28).
    const lengthScore = Math.max(10, Math.min(98, 108 - wordCount * 0.34));
    const sentencePenalty = Math.max(0, (avgSentenceWords - 18) * 1.4);
    const conciseness = clampAxisValue(lengthScore - sentencePenalty);
    // 2. Citation Strictness: blends CiteGuard grounded percentage and explicit [source_id] marker density.
    const citeReport = precomputedCiteReport ?? auditCiteGuardSentences(text, chunks);
    const explicitCitations = (text.match(/\[[A-Za-z0-9._-]{2,64}\]/g) || []).length;
    const citeDensity = Math.min(100, (explicitCitations / Math.max(1, sentences.length)) * 85);
    const hasAbstainClause = /\b(?:not found|omitted|unsupported|unverified|no evidence)\b/i.test(text) ? 10 : 0;
    const citationStrictness = clampAxisValue(citeReport.groundedPct * 0.55 + citeDensity * 0.38 + hasAbstainClause);
    // 3. Trap Depth & 4. Formality: single pass with O(1) Set lookups.
    const { trap, formal, informal } = getLexiconSets();
    let trapHits = 0;
    let formalHits = 0;
    let informalHits = 0;
    for (let i = 0; i < words.length; i += 1) {
        const w = words[i].toLowerCase().replace(/[^a-z0-9'-]/g, '');
        if (trap.has(w))
            trapHits += 1;
        if (formal.has(w))
            formalHits += 1;
        if (informal.has(w))
            informalHits += 1;
    }
    const hasNumericExample = /\b(?:\d+|zero|first|second|third|fourth|1\.|2\.|3\.)\b/i.test(text) ? 14 : 0;
    const trapRatioScore = Math.min(86, (trapHits / Math.max(1, sentences.length)) * 46);
    const trapDepth = clampAxisValue(14 + trapRatioScore + hasNumericExample);
    const exclamationPenalty = (text.match(/!/g) || []).length * 10;
    const formality = clampAxisValue(55 + formalHits * 11 - informalHits * 14 - exclamationPenalty);
    return { conciseness, citationStrictness, trapDepth, formality };
}
/**
 * Computes compact token-level LCS diff between two texts, coalescing adjacent same/del/add spans.
 */
export function diffWords(leftText: string, rightText: string, maxTokens = 160): WordDiffSegment[] {
    const left = splitWordsWithWhitespace(leftText).slice(0, maxTokens);
    const right = splitWordsWithWhitespace(rightText).slice(0, maxTokens);
    if (left.length === 0 && right.length === 0)
        return [];
    if (left.length === 0)
        return [{ kind: 'add', text: right.join(' ') }];
    if (right.length === 0)
        return [{ kind: 'del', text: left.join(' ') }];
    const m = left.length;
    const n = right.length;
    const dp: Uint16Array[] = [];
    for (let i = 0; i <= m; i += 1) {
        dp.push(new Uint16Array(n + 1));
    }
    for (let i = m - 1; i >= 0; i -= 1) {
        const row = dp[i];
        const nextRow = dp[i + 1];
        for (let j = n - 1; j >= 0; j -= 1) {
            if (left[i] === right[j]) {
                row[j] = nextRow[j + 1] + 1;
            }
            else {
                row[j] = nextRow[j] >= row[j + 1] ? nextRow[j] : row[j + 1];
            }
        }
    }
    const raw: WordDiffSegment[] = [];
    let i = 0;
    let j = 0;
    while (i < m && j < n) {
        if (left[i] === right[j]) {
            raw.push({ kind: 'same', text: left[i] });
            i += 1;
            j += 1;
        }
        else if (dp[i + 1][j] >= dp[i][j + 1]) {
            raw.push({ kind: 'del', text: left[i] });
            i += 1;
        }
        else {
            raw.push({ kind: 'add', text: right[j] });
            j += 1;
        }
    }
    while (i < m) {
        raw.push({ kind: 'del', text: left[i] });
        i += 1;
    }
    while (j < n) {
        raw.push({ kind: 'add', text: right[j] });
        j += 1;
    }
    const coalesced: WordDiffSegment[] = [];
    for (const seg of raw) {
        const prev = coalesced[coalesced.length - 1];
        if (prev && prev.kind === seg.kind) {
            prev.text = `${prev.text} ${seg.text}`;
        }
        else {
            coalesced.push({ kind: seg.kind, text: seg.text });
        }
    }
    return coalesced;
}
export function diffPlaygroundBranches(params: {
    prompt: string;
    branchAText: string;
    branchBText: string;
    chunks: EvidenceChunk[];
    systemInstruction?: string;
    axes?: Partial<DimSteerAxisValues>;
}): BranchDiffSummary {
    const aText = String(params.branchAText || '').trim();
    const bText = String(params.branchBText || '').trim();
    const identical = aText === bText;
    const normAxes = normalizeDimSteerAxes(params.axes);
    const wordsA = splitWordsWithWhitespace(aText).length;
    const wordsB = identical ? wordsA : splitWordsWithWhitespace(bText).length;
    const tokensA = estimateTokens(aText);
    const tokensB = identical ? tokensA : estimateTokens(bText);
    const citeA = auditCiteGuardSentences(aText, params.chunks);
    const citeB = identical ? citeA : auditCiteGuardSentences(bText, params.chunks);
    const peemA = evaluatePeemHeuristic(params.prompt, aText, params.chunks, params.systemInstruction, citeA);
    const peemB = identical
        ? peemA
        : evaluatePeemHeuristic(params.prompt, bText, params.chunks, params.systemInstruction, citeB);
    const measuredA = measureOutputAxes(aText, params.chunks, citeA);
    const measuredB = identical ? measuredA : measureOutputAxes(bText, params.chunks, citeB);
    const axisDiffs = DIMSTEER_AXIS_SPECS.map((spec) => ({
        id: spec.id,
        label: spec.label,
        aScore: measuredA[spec.id],
        bScore: measuredB[spec.id],
        delta: measuredB[spec.id] - measuredA[spec.id],
        target: normAxes[spec.id],
    }));
    const segments = diffWords(aText, bText);
    const changedTokens = segments
        .filter((s) => s.kind !== 'same')
        .reduce((acc, s) => acc + splitWordsWithWhitespace(s.text).length, 0);
    return {
        segments,
        identical,
        hasBoth: Boolean(aText && bText),
        wordsA,
        wordsB,
        deltaWords: wordsB - wordsA,
        tokensA,
        tokensB,
        deltaTokens: tokensB - tokensA,
        groundedA: citeA.groundedPct,
        groundedB: citeB.groundedPct,
        deltaGroundedPct: citeB.groundedPct - citeA.groundedPct,
        peemA: peemA.overallScore,
        peemB: peemB.overallScore,
        deltaPeem: Number((peemB.overallScore - peemA.overallScore).toFixed(2)),
        axisDiffs,
        changedTokens,
    };
}
export function stripDimSteerBlock(prompt: string): string {
    const src = String(prompt || '');
    const startIdx = src.indexOf(COMPACT_BLOCK_START);
    if (startIdx === -1)
        return src.trim();
    const endIdx = src.indexOf(COMPACT_BLOCK_END, startIdx);
    if (endIdx === -1)
        return src.slice(0, startIdx).trim();
    const before = src.slice(0, startIdx).trim();
    const after = src.slice(endIdx + COMPACT_BLOCK_END.length).trim();
    return [before, after].filter(Boolean).join('\n\n').trim();
}
export function buildDimSteerDirectives(axes: Partial<DimSteerAxisValues> | undefined, report?: PeemReport): string[] {
    const norm = normalizeDimSteerAxes(axes);
    const directives: string[] = [];
    if (norm.conciseness >= 65) {
        directives.push(`Conciseness (${norm.conciseness}/100): Limit output to crisp bullet triggers (<= 90 words, zero filler).`);
    }
    else if (norm.conciseness <= 35) {
        directives.push(`Conciseness (${norm.conciseness}/100): Provide full worked reasoning, step-by-step rationale, and concrete counter-examples.`);
    }
    if (norm.citationStrictness >= 65) {
        directives.push(`Citation Strictness (${norm.citationStrictness}/100): Attach [source_id] to every factual claim; explicitly omit or mark any unsupported point.`);
    }
    else if (norm.citationStrictness <= 35) {
        directives.push(`Citation Strictness (${norm.citationStrictness}/100): Prioritize fluid synthesis and summarize key takeaways with section-level references.`);
    }
    if (norm.trapDepth >= 65) {
        directives.push(`Trap Depth (${norm.trapDepth}/100): Foreground hidden exam traps, boundary values (such as zero/null edge cases), and common distractor errors.`);
    }
    else if (norm.trapDepth <= 35) {
        directives.push(`Trap Depth (${norm.trapDepth}/100): Keep explanations at a clean conceptual overview level without edge-case detours.`);
    }
    if (norm.formality >= 65) {
        directives.push(`Formality (${norm.formality}/100): Use formal academic/examination prose with zero contractions.`);
    }
    else if (norm.formality <= 35) {
        directives.push(`Formality (${norm.formality}/100): Use a direct, conversational coaching tone that stays easy to scan.`);
    }
    // Incorporate PEEM weakest axis guidance if no custom axis constraint already addresses it.
    if (report) {
        const weakNames = report.weakestAxes.filter((w) => w.score < 4.5).map((w) => w.axis);
        if (weakNames.includes('Clarity & Structure') && directives.every((d) => !d.startsWith('Conciseness'))) {
            directives.push('PEEM Clarity: Organize items as a numbered list with explicit output format constraints.');
        }
        if (weakNames.includes('Accuracy') && norm.citationStrictness < 65) {
            directives.push('PEEM Accuracy: Anchor each assertion strictly to the attached evidence IDs using [source_id].');
        }
        if (weakNames.includes('Relevance')) {
            directives.push('PEEM Relevance: Echo the key terms from the prompt directly in each numbered takeaway.');
        }
    }
    if (directives.length === 0) {
        directives.push('Balanced PEEM Calibration: Deliver structured, neutral, evidence-grounded takeaways citing [source_id].');
    }
    return directives;
}
export function buildDimSteerRewriteGuidance(axes: Partial<DimSteerAxisValues> | undefined): string {
    const norm = normalizeDimSteerAxes(axes);
    const directives = buildDimSteerDirectives(norm);
    return [
        'Target DimSteer authoring axes (0-100 scale):',
        `- Conciseness: ${norm.conciseness}/100 (${describeAxisState('conciseness', norm.conciseness)})`,
        `- Citation Strictness: ${norm.citationStrictness}/100 (${describeAxisState('citationStrictness', norm.citationStrictness)})`,
        `- Trap Depth: ${norm.trapDepth}/100 (${describeAxisState('trapDepth', norm.trapDepth)})`,
        `- Formality: ${norm.formality}/100 (${describeAxisState('formality', norm.formality)})`,
        'Compile these constraints naturally into the rewritten prompt:',
        ...directives.map((d) => `- ${d}`),
    ].join('\n');
}
/**
 * Deterministically compiles the active prompt + DimSteer slider targets + PEEM 9-axis rubric
 * into an updated structured prompt in one click, along with a word-level prompt diff.
 */
export function compileDimSteerPeemPrompt(params: {
    prompt: string;
    responseText: string;
    evidence: EvidenceChunk[];
    systemInstruction?: string;
    axes?: Partial<DimSteerAxisValues>;
}): CompiledDimSteerPromptResult {
    const originalPrompt = String(params.prompt || '').trim();
    const basePrompt = stripDimSteerBlock(originalPrompt);
    const report = evaluatePeemHeuristic(basePrompt || originalPrompt, params.responseText, params.evidence, params.systemInstruction);
    const directives = buildDimSteerDirectives(params.axes, report);
    const compiledBlock = [
        COMPACT_BLOCK_START,
        ...directives.map((d) => `- ${d}`),
        COMPACT_BLOCK_END,
    ].join('\n');
    const compiledPrompt = basePrompt ? `${basePrompt}\n\n${compiledBlock}` : compiledBlock;
    return {
        originalPrompt,
        compiledPrompt,
        changed: compiledPrompt !== originalPrompt,
        peemReport: report,
        targetedPeemAxes: report.weakestAxes.map((w) => w.axis),
        activeDirectives: directives,
        promptDiff: diffWords(originalPrompt, compiledPrompt),
    };
}
