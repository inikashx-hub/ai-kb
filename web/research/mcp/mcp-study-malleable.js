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
export const STUDY_DEPTH_LEVELS = [
    'intuition',
    'balanced',
    'rigorous',
];
export const STUDY_ABSTRACTION_LEVELS = [
    'analogy',
    'balanced',
    'formal',
];
export const STUDY_SCAFFOLD_LEVELS = [
    'worked_example',
    'hint_only',
    'cold_recall',
];
export const STUDY_ANALOGY_DOMAINS = [
    'everyday',
    'finance',
    'cooking',
    'sports',
    'music',
    'software',
];
export const DEFAULT_STUDY_MALLEABLE_CONTROLS = {
    depth: 'balanced',
    abstraction: 'analogy',
    scaffoldLevel: 'hint_only',
    analogyDomain: 'everyday',
};
const STUDY_DEPTH_LABELS = {
    intuition: 'Intuition',
    balanced: 'Balanced',
    rigorous: 'Rigorous',
};
const STUDY_ABSTRACTION_LABELS = {
    analogy: 'Analogy',
    balanced: 'Balanced',
    formal: 'Formal',
};
const STUDY_SCAFFOLD_LABELS = {
    worked_example: 'Worked Example',
    hint_only: 'Hint-Only',
    cold_recall: 'Cold Recall',
};
const STUDY_ANALOGY_DOMAIN_LABELS = {
    everyday: 'Everyday',
    finance: 'Finance',
    cooking: 'Cooking',
    sports: 'Sports',
    music: 'Music',
    software: 'Software',
};
function cleanText(val, maxLen) {
    return String(val ?? '')
        .replace(/[\u0000-\u001f]+/g, ' ')
        .replace(/\s+/g, ' ')
        .trim()
        .slice(0, maxLen);
}
export function cloneMalleableControls(controls) {
    return sanitizeMalleableControls(controls, DEFAULT_STUDY_MALLEABLE_CONTROLS);
}
export function sanitizeMalleableControls(raw, fallback = DEFAULT_STUDY_MALLEABLE_CONTROLS) {
    const baseDepth = fallback.depth && STUDY_DEPTH_LEVELS.includes(fallback.depth)
        ? fallback.depth
        : DEFAULT_STUDY_MALLEABLE_CONTROLS.depth;
    const baseAbs = fallback.abstraction && STUDY_ABSTRACTION_LEVELS.includes(fallback.abstraction)
        ? fallback.abstraction
        : DEFAULT_STUDY_MALLEABLE_CONTROLS.abstraction;
    const baseScaffold = fallback.scaffoldLevel && STUDY_SCAFFOLD_LEVELS.includes(fallback.scaffoldLevel)
        ? fallback.scaffoldLevel
        : DEFAULT_STUDY_MALLEABLE_CONTROLS.scaffoldLevel;
    const baseDomain = fallback.analogyDomain && STUDY_ANALOGY_DOMAINS.includes(fallback.analogyDomain)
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
    const rec = raw;
    const rawDepth = String(rec.depth ?? '').trim().toLowerCase();
    const rawAbs = String(rec.abstraction ?? '').trim().toLowerCase();
    const rawScaffold = String(rec.scaffoldLevel ?? rec.scaffold ?? '')
        .trim()
        .toLowerCase()
        .replace(/[\s-]+/g, '_');
    const rawDomain = String(rec.analogyDomain ?? rec.domain ?? '')
        .trim()
        .toLowerCase();
    return {
        depth: STUDY_DEPTH_LEVELS.includes(rawDepth) ? rawDepth : baseDepth,
        abstraction: STUDY_ABSTRACTION_LEVELS.includes(rawAbs) ? rawAbs : baseAbs,
        scaffoldLevel: STUDY_SCAFFOLD_LEVELS.includes(rawScaffold) ? rawScaffold : baseScaffold,
        analogyDomain: STUDY_ANALOGY_DOMAINS.includes(rawDomain) ? rawDomain : baseDomain,
    };
}
export function validateMalleableControls(raw) {
    if (!raw || typeof raw !== 'object' || Array.isArray(raw)) {
        return { ok: false, errors: ['malleableControls must be an object.'] };
    }
    const rec = raw;
    const errors = [];
    if (rec.depth !== undefined) {
        const normDepth = String(rec.depth).trim().toLowerCase();
        if (!STUDY_DEPTH_LEVELS.includes(normDepth)) {
            errors.push(`malleableControls.depth "${String(rec.depth)}" is invalid. Allowed: ${STUDY_DEPTH_LEVELS.join(', ')}.`);
        }
    }
    if (rec.abstraction !== undefined) {
        const normAbs = String(rec.abstraction).trim().toLowerCase();
        if (!STUDY_ABSTRACTION_LEVELS.includes(normAbs)) {
            errors.push(`malleableControls.abstraction "${String(rec.abstraction)}" is invalid. Allowed: ${STUDY_ABSTRACTION_LEVELS.join(', ')}.`);
        }
    }
    const rawScaffoldField = rec.scaffoldLevel !== undefined ? rec.scaffoldLevel : rec.scaffold;
    if (rawScaffoldField !== undefined) {
        const normScaffold = String(rawScaffoldField).trim().toLowerCase().replace(/[\s-]+/g, '_');
        if (!STUDY_SCAFFOLD_LEVELS.includes(normScaffold)) {
            errors.push(`malleableControls.scaffoldLevel "${String(rawScaffoldField)}" is invalid. Allowed: ${STUDY_SCAFFOLD_LEVELS.join(', ')}.`);
        }
    }
    const rawDomainField = rec.analogyDomain !== undefined ? rec.analogyDomain : rec.domain;
    if (rawDomainField !== undefined) {
        const normDomain = String(rawDomainField).trim().toLowerCase();
        if (!STUDY_ANALOGY_DOMAINS.includes(normDomain)) {
            errors.push(`malleableControls.analogyDomain "${String(rawDomainField)}" is invalid. Allowed: ${STUDY_ANALOGY_DOMAINS.join(', ')}.`);
        }
    }
    return { ok: errors.length === 0, errors };
}
export function diffMalleableControls(prev, next) {
    const diffs = [];
    const keys = [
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
export function formatMalleableSummary(controls) {
    return [
        STUDY_DEPTH_LABELS[controls.depth],
        STUDY_ABSTRACTION_LABELS[controls.abstraction],
        STUDY_SCAFFOLD_LABELS[controls.scaffoldLevel],
        `${STUDY_ANALOGY_DOMAIN_LABELS[controls.analogyDomain]} analogies`,
    ].join(' · ');
}
const DOMAIN_ANALOGY_TEMPLATES = {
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
const SPATIAL_LOGIC_ANALOGY_TEMPLATES = {
    everyday: [
        'Think of "{label}" as placing labeled pins on a clock face — flipping which way a viewer faces immediately swaps left and right.',
        'Like numbering lockers on a hallway wall, "{label}" keeps empty slots distinct from occupied slots so offsets never drift.',
        'Anchor one fixed reference mark first; "{label}" then lets every relative clue lock directly into its neighbor.',
        'Verify the completed layout backward against every single clue — "{label}" catches mirrored flips and off-by-one gaps.',
    ],
    finance: [
        'Treat "{label}" like mapping counterparties around a boardroom table — perspective flips clockwise priority depending on seat orientation.',
        'Like assigning sequential ledger slots where one slot is frozen blank, "{label}" distinguishes slot positions from active entries.',
        'Lock the anchor entity first like a benchmark bond; "{label}" propagates every relative spread from that fixed seat.',
        'Reconcile every constraint like a balanced trial ledger — "{label}" exposes contradictory placements immediately.',
    ],
    cooking: [
        'Picture "{label}" like setting plates around a dinner table — a diner facing outward reaches opposite sides compared to one facing inward.',
        'Like spacing trays on oven racks with one empty shelf left open for airflow, "{label}" counts physical rack slots separately from dishes.',
        'Set the centerpiece dish first; "{label}" positions every side dish strictly by relative left/right or above/below clues.',
        'Double-check the plated table against the host card — "{label}" ensures no guest or rack constraint conflicts.',
    ],
    sports: [
        'Think of "{label}" like positioning players on a circular huddle or court — facing away from center reverses left-flank and right-flank calls.',
        'Like seeding tournament brackets with a bye slot, "{label}" keeps vacant bye rounds separate from active player counts.',
        'Assign the captain anchor first; "{label}" resolves every relative matchup clue outward from that fixed mark.',
        'Replay the full formation from the scoreboard referee sheet — "{label}" flags any mirrored wing or skipped position.',
    ],
    music: [
        'Picture "{label}" like arranging chairs in a semicircle orchestra — facing the conductor versus facing the hall swaps stage-left and stage-right.',
        'Like counting measure rests on a staff, "{label}" treats a silent rest slot as a real position that shifts the next note.',
        'Fix the concertmaster seat first; "{label}" aligns every relative interval and seating offset around that anchor.',
        'Sight-read the score backward against the seating chart — "{label}" reveals any inverted cue or skipped beat.',
    ],
    software: [
        'Think of "{label}" as indexing a circular ring buffer — toggling orientation reverses next (+1) and prev (−1) modulo N.',
        'Like storing explicit null tombstones in an array, "{label}" separates raw index distance from count of non-null elements.',
        'Pin the root node before running constraint propagation; "{label}" narrows valid candidate domains deterministically.',
        'Run an invariant assertion pass over every clue — "{label}" catches orientation inversions and off-by-one indexing bugs.',
    ],
};
function isSpatialOrLogicPuzzleTopic(topic, conceptLabel) {
    const combined = `${topic} ${conceptLabel}`.toLowerCase();
    if (/\b(?:seating|circular\s+table|floor\s+puzzle|vacant\s+floor|linear\s+arrangement|puzzle|box\s+stack|scheduling\s+puzzle|blood\s+relation|syllogism|arrangement)\b/.test(combined)) {
        return true;
    }
    const isPctOrRate = /percent|%|discount|markup|compound|interest|margin|cagr|ratio|mixture|alligation|revenue|profit|loss|npa/.test(combined);
    if (isPctOrRate)
        return false;
    return /seat|circular|floor|vacant|schedul|facing|clockwise|linear|box|stack|grid|ranking|order|calendar/.test(combined);
}
export function buildMalleableAnalogy(domain, topic, conceptLabel, index) {
    const safeDomain = STUDY_ANALOGY_DOMAINS.includes(domain) ? domain : 'everyday';
    const cleanLabel = cleanText(conceptLabel || topic, 64) || 'this concept';
    const bank = isSpatialOrLogicPuzzleTopic(topic, conceptLabel)
        ? SPATIAL_LOGIC_ANALOGY_TEMPLATES[safeDomain]
        : DOMAIN_ANALOGY_TEMPLATES[safeDomain];
    const tpl = bank[Math.abs(index) % bank.length];
    return tpl.replace(/\{label\}/g, cleanLabel);
}
const FRAMING_MARKER = ' || ';
const FRAMING_SUFFIX_RE = / \|\| (?:Intuition view:|Intuition \+ Formal notation|Formal derivation|Rigorous focus|Quick intuition:|Formal notation|Worked example|Cold recall check:|Hint-only \(rigorous\):|Formal step invariant:|Formal cue:|(?:Everyday|Finance|Cooking|Sports|Music|Software) cue:|Rigorous cue:|Pause and recall |Walk through one concrete )/i;
function stripFramingSuffix(text) {
    const m = FRAMING_SUFFIX_RE.exec(text);
    if (m && m.index >= 0) {
        return text.slice(0, m.index).trim();
    }
    return text.trim();
}
function fitWithFramingSuffix(core, suffix, maxLen) {
    const cleanCore = cleanText(core, maxLen);
    const cleanSuffix = cleanText(suffix, maxLen);
    if (!cleanSuffix)
        return cleanCore;
    const overhead = FRAMING_MARKER.length + cleanSuffix.length;
    if (overhead >= maxLen) {
        return cleanSuffix.slice(0, maxLen);
    }
    const maxCoreLen = Math.max(24, maxLen - overhead);
    const clippedCore = cleanCore.length > maxCoreLen
        ? `${cleanCore.slice(0, Math.max(1, maxCoreLen - 1)).trimEnd()}…`
        : cleanCore;
    return `${clippedCore}${FRAMING_MARKER}${cleanSuffix}`;
}
export function adaptExplainerBody(rawBody, controls, formula) {
    const core = stripFramingSuffix(rawBody);
    const fNote = formula ? ` (${cleanText(formula, 80)})` : '';
    const domainAdj = STUDY_ANALOGY_DOMAIN_LABELS[controls.analogyDomain].toLowerCase();
    if (controls.depth === 'intuition' && controls.abstraction === 'analogy') {
        return fitWithFramingSuffix(core, `Intuition view: focus on the direction and active reference base in the ${domainAdj} analogy before symbols.`, 480);
    }
    if (controls.depth === 'intuition' && controls.abstraction === 'formal') {
        return fitWithFramingSuffix(core, `Intuition + Formal notation${fNote}: anchor what each symbolic multiplier represents physically before deriving digits.`, 480);
    }
    if (controls.depth === 'rigorous' && controls.abstraction === 'formal') {
        return fitWithFramingSuffix(core, `Formal derivation${fNote}: verify factor composition, domain invariants, and second-order cross-terms explicitly.`, 480);
    }
    if (controls.depth === 'rigorous') {
        return fitWithFramingSuffix(core, `Rigorous focus${fNote}: trace exact numeric sensitivity and boundary conditions across steps.`, 480);
    }
    if (controls.depth === 'intuition') {
        return fitWithFramingSuffix(core, 'Quick intuition: picture why sequential scaling behaves differently from simple addition.', 480);
    }
    if (controls.abstraction === 'formal') {
        return fitWithFramingSuffix(core, `Formal notation${fNote}: keep symbolic multipliers and reference indices explicit.`, 480);
    }
    return cleanText(core, 480);
}
export function adaptStepDetail(rawDetail, controls, formula) {
    const core = stripFramingSuffix(rawDetail);
    const fText = formula ? cleanText(formula, 64) : 'the governing relation';
    if (controls.scaffoldLevel === 'worked_example') {
        const toneNote = controls.depth === 'rigorous' ? ' (rigorous check)' : '';
        return fitWithFramingSuffix(core, `Worked example${toneNote}: substitute concrete baseline values into ${fText} and inspect intermediate output.`, 320);
    }
    if (controls.scaffoldLevel === 'cold_recall') {
        const formalCue = controls.abstraction === 'formal' ? ` using ${fText}` : '';
        return fitWithFramingSuffix(core, `Cold recall check: predict this step's output${formalCue} before checking the trace.`, 320);
    }
    if (controls.depth === 'rigorous') {
        return fitWithFramingSuffix(core, `Hint-only (rigorous): justify why ${fText} holds under parameter shifts.`, 320);
    }
    if (controls.abstraction === 'formal') {
        return fitWithFramingSuffix(core, `Formal step invariant: write ${fText} explicitly before substituting values.`, 320);
    }
    return cleanText(core, 320);
}
function adaptSlideNarration(rawNarration, controls, conceptLabel) {
    const core = stripFramingSuffix(rawNarration);
    const domainLabel = STUDY_ANALOGY_DOMAIN_LABELS[controls.analogyDomain];
    const cues = [];
    if (controls.abstraction === 'formal') {
        cues.push(`Formal cue: read each symbol aloud and verify which base quantity "${conceptLabel}" scales.`);
    }
    if (controls.depth === 'intuition') {
        cues.push(`${domainLabel} cue: tie "${conceptLabel}" back to the intuitive pattern before arithmetic.`);
    }
    else if (controls.depth === 'rigorous') {
        cues.push(`Rigorous cue: verify boundary behavior and cross-terms for "${conceptLabel}".`);
    }
    if (controls.scaffoldLevel === 'cold_recall') {
        cues.push(`Pause and recall the key takeaway for "${conceptLabel}" before advancing.`);
    }
    else if (controls.scaffoldLevel === 'worked_example') {
        cues.push(`Walk through one concrete numerical substitution for "${conceptLabel}".`);
    }
    if (!cues.length) {
        return cleanText(core, 480);
    }
    return fitWithFramingSuffix(core, cues.join(' '), 480);
}
export function buildMalleablePatchOps(input) {
    const { topic, concepts, controls } = input;
    const conceptById = new Map();
    for (const c of concepts)
        conceptById.set(c.id, c);
    const ops = [
        { op: 'replace', path: '/malleableControls', value: cloneMalleableControls(controls) },
    ];
    if (Array.isArray(input.explainerSegments) && input.explainerSegments.length > 0) {
        const nextSegs = input.explainerSegments.map((seg, idx) => {
            const concept = conceptById.get(seg.conceptId) || concepts[Math.min(idx, concepts.length - 1)];
            const label = concept?.label || seg.heading;
            const analogy = controls.abstraction === 'formal'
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
                narrationScript: adaptSlideNarration(sl.narrationScript, controls, concept?.label || sl.title),
            };
        });
        ops.push({ op: 'replace', path: '/slides', value: nextSlides });
    }
    return ops;
}
//# sourceMappingURL=mcp-study-malleable.js.map