// Pure Rapid Calc mental arithmetic engine, SBI PO presets, session evaluator, and persistence helpers.
// Zero dependencies: runs identically in browser ES modules and Node.js unit tests.
export const CALC_STORE_KEY = 'ai_kb_rapid_calc_v1';
export const CALC_PRESETS = [
    {
        id: 'prelims-warmup',
        label: 'Prelims Warmup',
        subtitle: '2-digit + / − left-to-right speed chain',
        kind: 'chain',
        settings: {
            mode: 'chain',
            operations: ['+', '-'],
            numbersPerQuestion: 6,
            digitsPerNumber: 2,
            maxMultiplier: 12,
            allowNegative: false,
            flashSpeedMs: 1000,
            questionsPerSession: 10,
            timeLimitSec: 0,
        },
    },
    {
        id: 'flash-anzan',
        label: 'Flash Anzan 12',
        subtitle: 'Sequential 12-step flash chain (no BODMAS)',
        kind: 'chain',
        settings: {
            mode: 'flash',
            operations: ['+', '-'],
            numbersPerQuestion: 12,
            digitsPerNumber: 2,
            maxMultiplier: 12,
            allowNegative: false,
            flashSpeedMs: 1000,
            questionsPerSession: 15,
            timeLimitSec: 0,
        },
    },
    {
        id: 'di-percent',
        label: 'DI % & Ratio',
        subtitle: 'Fraction-to-% shortcuts, changes & ratio splits',
        kind: 'di-percent',
        settings: {
            mode: 'chain',
            operations: ['+', '-', '*', '/'],
            numbersPerQuestion: 6,
            digitsPerNumber: 2,
            maxMultiplier: 15,
            allowNegative: false,
            flashSpeedMs: 1000,
            questionsPerSession: 12,
            timeLimitSec: 15,
        },
    },
    {
        id: 'powers-sprint',
        label: 'Squares & Cubes',
        subtitle: '11²–30², 2³–15³ & exact roots for Simplification',
        kind: 'powers-sprint',
        settings: {
            mode: 'chain',
            operations: ['*', '/'],
            numbersPerQuestion: 4,
            digitsPerNumber: 2,
            maxMultiplier: 19,
            allowNegative: false,
            flashSpeedMs: 1000,
            questionsPerSession: 15,
            timeLimitSec: 10,
        },
    },
    {
        id: 'custom',
        label: 'Custom',
        subtitle: 'Manual left-to-right chain tuning',
        kind: 'chain',
        settings: null,
    },
];
export const DEFAULT_CALC_SETTINGS = {
    presetId: 'flash-anzan',
    mode: 'flash',
    operations: ['+', '-'],
    numbersPerQuestion: 12,
    digitsPerNumber: 2,
    maxMultiplier: 12,
    allowNegative: false,
    flashSpeedMs: 1000,
    questionsPerSession: 15,
    timeLimitSec: 0,
    theme: 'slate',
    accent: 'blue',
    numberFont: 'mono',
    numberSize: 5,
    soundEffects: true,
    onScreenKeypad: true,
};
export const OP_GLYPHS = {
    '+': '+',
    '-': '−',
    '*': '×',
    '/': '÷',
};
const VALID_OPS = ['+', '-', '*', '/'];
export function createSeededRng(seed = 123456789) {
    let s = (Number(seed) >>> 0) || 1;
    return () => {
        s = (1664525 * s + 1013904223) >>> 0;
        return s / 4294967296;
    };
}
function randInt(rng, min, max) {
    const lo = Math.ceil(Math.min(min, max));
    const hi = Math.floor(Math.max(min, max));
    return lo + Math.floor(rng() * (hi - lo + 1));
}
function pickOne(rng, arr) {
    return arr[Math.floor(rng() * arr.length)];
}
function finiteNumOr(v, fallback) {
    if (v === null || v === undefined || v === '')
        return fallback;
    const n = Number(v);
    return Number.isFinite(n) ? n : fallback;
}
export function clampCalcSettings(raw = {}) {
    const base = { ...DEFAULT_CALC_SETTINGS, ...(raw && typeof raw === 'object' ? raw : {}) };
    const ops = Array.isArray(base.operations)
        ? Array.from(new Set(base.operations.filter((op) => VALID_OPS.includes(op))))
        : [];
    if (!ops.length)
        ops.push('+');
    const presetKnown = CALC_PRESETS.some(p => p.id === base.presetId);
    return {
        presetId: presetKnown ? String(base.presetId) : 'custom',
        mode: base.mode === 'chain' ? 'chain' : 'flash',
        operations: ops,
        numbersPerQuestion: Math.min(24, Math.max(2, Math.round(finiteNumOr(base.numbersPerQuestion, 12)))),
        digitsPerNumber: Math.min(4, Math.max(1, Math.round(finiteNumOr(base.digitsPerNumber, 2)))),
        maxMultiplier: Math.min(30, Math.max(2, Math.round(finiteNumOr(base.maxMultiplier, 12)))),
        allowNegative: Boolean(base.allowNegative),
        flashSpeedMs: Math.min(3000, Math.max(250, Math.round(finiteNumOr(base.flashSpeedMs, 1000) / 50) * 50)),
        questionsPerSession: Math.min(50, Math.max(1, Math.round(finiteNumOr(base.questionsPerSession, 15)))),
        timeLimitSec: Math.min(120, Math.max(0, Math.round(finiteNumOr(base.timeLimitSec, 0)))),
        theme: ['slate', 'oled', 'paper'].includes(base.theme) ? base.theme : 'slate',
        accent: ['blue', 'emerald', 'amber', 'violet'].includes(base.accent) ? base.accent : 'blue',
        numberFont: base.numberFont === 'sans' ? 'sans' : 'mono',
        numberSize: Math.min(8, Math.max(1, Math.round(finiteNumOr(base.numberSize, 5)))),
        soundEffects: Boolean(base.soundEffects),
        onScreenKeypad: Boolean(base.onScreenKeypad),
    };
}
export function applyCalcPreset(currentSettings, presetId) {
    const clean = clampCalcSettings(currentSettings);
    const preset = CALC_PRESETS.find(p => p.id === presetId);
    if (!preset || !preset.settings) {
        return { ...clean, presetId: 'custom' };
    }
    return clampCalcSettings({
        ...clean,
        ...preset.settings,
        operations: [...preset.settings.operations],
        presetId: preset.id,
    });
}
export function getPresetMeta(presetId) {
    return CALC_PRESETS.find(p => p.id === presetId) || CALC_PRESETS[CALC_PRESETS.length - 1];
}
function digitBounds(digits) {
    if (digits <= 1)
        return { min: 1, max: 9 };
    const min = Math.pow(10, digits - 1);
    const max = Math.pow(10, digits) - 1;
    return { min, max };
}
function findCleanDivisors(value, maxDiv) {
    const abs = Math.abs(value);
    if (abs < 2)
        return [];
    const cap = Math.min(maxDiv, abs);
    const divs = [];
    for (let d = 2; d <= cap; d++) {
        if (abs % d === 0)
            divs.push(d);
    }
    return divs;
}
export function generateChainQuestion(rawSettings = {}, rng = Math.random) {
    const cfg = clampCalcSettings(rawSettings);
    const { min, max } = digitBounds(cfg.digitsPerNumber);
    const divOnly = cfg.operations.length === 1 && cfg.operations[0] === '/';
    let start = randInt(rng, min, max);
    const prebuiltDivs = [];
    if (divOnly) {
        const maxDivStart = Math.floor(Number.MAX_SAFE_INTEGER / 10);
        let product = randInt(rng, 2, Math.min(9, Math.max(2, cfg.maxMultiplier)));
        for (let k = 1; k < cfg.numbersPerQuestion; k++) {
            const d = randInt(rng, 2, Math.min(5, Math.max(2, cfg.maxMultiplier)));
            if (product * d > maxDivStart)
                break;
            product *= d;
            prebuiltDivs.push(d);
        }
        start = product;
    }
    let acc = start;
    const steps = [
        {
            index: 0,
            op: null,
            value: start,
            prevTotal: 0,
            runningTotal: start,
            token: String(start),
        },
    ];
    const opsUsed = [];
    for (let i = 1; i < cfg.numbersPerQuestion; i++) {
        let candidates = [...cfg.operations];
        const divs = candidates.includes('/') ? findCleanDivisors(acc, cfg.maxMultiplier) : [];
        if (candidates.includes('/') && divs.length === 0 && candidates.length > 1) {
            candidates = candidates.filter(op => op !== '/');
        }
        if (!cfg.allowNegative && acc <= 0 && candidates.includes('-') && candidates.length > 1) {
            candidates = candidates.filter(op => op !== '-');
        }
        if (acc === 0 && candidates.includes('*') && candidates.length > 1) {
            candidates = candidates.filter(op => op !== '*');
        }
        if (candidates.includes('*') && Math.abs(acc) > Math.floor(Number.MAX_SAFE_INTEGER / 2)) {
            if (candidates.length > 1) {
                candidates = candidates.filter(op => op !== '*');
            }
            else {
                break;
            }
        }
        const op = pickOne(rng, candidates);
        let operand = 1;
        let nextAcc = acc;
        if (op === '+') {
            operand = randInt(rng, min, max);
            if (!Number.isSafeInteger(acc + operand))
                break;
            nextAcc = acc + operand;
        }
        else if (op === '-') {
            if (cfg.allowNegative) {
                operand = randInt(rng, min, max);
            }
            else if (acc >= min) {
                operand = randInt(rng, min, Math.min(max, acc));
            }
            else if (acc >= 1) {
                operand = randInt(rng, 1, acc);
            }
            else {
                operand = 0;
            }
            if (!Number.isSafeInteger(acc - operand))
                break;
            nextAcc = acc - operand;
        }
        else if (op === '*') {
            const safeMaxMult = acc === 0
                ? cfg.maxMultiplier
                : Math.min(cfg.maxMultiplier, Math.floor(Number.MAX_SAFE_INTEGER / Math.abs(acc)));
            if (safeMaxMult < 2) {
                break;
            }
            operand = randInt(rng, 2, safeMaxMult);
            nextAcc = acc * operand;
            if (!Number.isSafeInteger(nextAcc))
                break;
        }
        else if (op === '/') {
            const planned = prebuiltDivs.shift();
            const validDivs = findCleanDivisors(acc, cfg.maxMultiplier);
            if (planned && planned >= 2 && acc % planned === 0) {
                operand = planned;
            }
            else if (validDivs.length) {
                operand = pickOne(rng, validDivs);
            }
            else {
                break;
            }
            nextAcc = Math.trunc(acc / operand);
        }
        opsUsed.push(op);
        steps.push({
            index: i,
            op,
            value: operand,
            prevTotal: acc,
            runningTotal: nextAcc,
            token: `${OP_GLYPHS[op]} ${operand}`,
        });
        acc = nextAcc;
    }
    const expression = steps
        .map((s, idx) => (idx === 0 ? String(s.value) : `${OP_GLYPHS[s.op]} ${s.value}`))
        .join(' ');
    return {
        kind: 'chain',
        mode: cfg.mode,
        prompt: expression,
        shortPrompt: expression,
        answer: acc,
        steps,
        opsUsed: Array.from(new Set(opsUsed)),
        shortcutTip: 'Strict left-to-right running total (no BODMAS).',
    };
}
const DI_FRACTION_CASES = [
    { pctLabel: '12.5%', num: 1, den: 8, tip: '12.5% = 1/8' },
    { pctLabel: '25%', num: 1, den: 4, tip: '25% = 1/4' },
    { pctLabel: '37.5%', num: 3, den: 8, tip: '37.5% = 3/8' },
    { pctLabel: '62.5%', num: 5, den: 8, tip: '62.5% = 5/8' },
    { pctLabel: '75%', num: 3, den: 4, tip: '75% = 3/4' },
    { pctLabel: '15%', num: 3, den: 20, tip: '15% = 10% + half of 10%' },
    { pctLabel: '35%', num: 7, den: 20, tip: '35% = 7/20' },
    { pctLabel: '45%', num: 9, den: 20, tip: '45% = 50% − 5%' },
    { pctLabel: '20%', num: 1, den: 5, tip: '20% = 1/5' },
    { pctLabel: '40%', num: 2, den: 5, tip: '40% = 2/5' },
    { pctLabel: '60%', num: 3, den: 5, tip: '60% = 3/5' },
    { pctLabel: '80%', num: 4, den: 5, tip: '80% = 4/5' },
    { pctLabel: '125%', num: 5, den: 4, tip: '125% = 1 + 1/4' },
];
export function generateDiPercentQuestion(rng = Math.random) {
    const family = randInt(rng, 0, 3);
    if (family === 0) {
        const fr = pickOne(rng, DI_FRACTION_CASES);
        const mult = randInt(rng, 4, 48);
        const base = fr.den * mult;
        const answer = fr.num * mult;
        return {
            kind: 'di-percent',
            mode: 'chain',
            prompt: `${fr.pctLabel} of ${base}`,
            shortPrompt: `${fr.pctLabel} × ${base}`,
            answer,
            opsUsed: ['*', '/'],
            steps: [
                { token: `${fr.pctLabel} = ${fr.num}/${fr.den}`, runningTotal: answer },
                { token: `(${base} ÷ ${fr.den}) × ${fr.num} = ${mult} × ${fr.num}`, runningTotal: answer },
            ],
            shortcutTip: fr.tip,
        };
    }
    if (family === 1) {
        const fr = pickOne(rng, DI_FRACTION_CASES.filter(c => c.num < c.den));
        const mult = randInt(rng, 6, 40);
        const base = fr.den * mult;
        const delta = fr.num * mult;
        const isInc = rng() >= 0.45;
        const answer = isInc ? base + delta : base - delta;
        const verb = isInc ? 'increased by' : 'decreased by';
        return {
            kind: 'di-percent',
            mode: 'chain',
            prompt: `${base} ${verb} ${fr.pctLabel}`,
            shortPrompt: `${base} ${isInc ? '+' : '−'} ${fr.pctLabel}`,
            answer,
            opsUsed: (isInc ? ['+', '/'] : ['-', '/']),
            steps: [
                { token: `${fr.tip} → Δ = ${delta}`, runningTotal: delta },
                { token: `${base} ${isInc ? '+' : '−'} ${delta}`, runningTotal: answer },
            ],
            shortcutTip: `${fr.tip}; apply ${isInc ? '× (' + (fr.den + fr.num) + '/' + fr.den + ')' : '× (' + (fr.den - fr.num) + '/' + fr.den + ')'}`,
        };
    }
    if (family === 2) {
        const pctChoices = [10, 12, 15, 20, 25, 30, 35, 40, 45, 50, 60, 75, 80, 120];
        const pct = pickOne(rng, pctChoices);
        const whole = randInt(rng, 3, 25) * 20;
        const part = (pct * whole) / 100;
        return {
            kind: 'di-percent',
            mode: 'chain',
            prompt: `${part} is what % of ${whole}?`,
            shortPrompt: `${part} / ${whole} (%)`,
            answer: pct,
            opsUsed: ['/', '*'],
            steps: [{ token: `(${part} ÷ ${whole}) × 100`, runningTotal: pct }],
            shortcutTip: `1% of ${whole} = ${(whole / 100).toFixed(2).replace(/\.00$/, '')}`,
        };
    }
    const a = randInt(rng, 2, 9);
    const b = randInt(rng, 2, 9);
    const unit = randInt(rng, 12, 65);
    const total = (a + b) * unit;
    const askFirst = rng() >= 0.5;
    const answer = (askFirst ? a : b) * unit;
    return {
        kind: 'di-percent',
        mode: 'chain',
        prompt: `Split ${total} in ratio ${a} : ${b} → ${askFirst ? '1st' : '2nd'} part?`,
        shortPrompt: `${total} @ ${a}:${b} (${askFirst ? a : b})`,
        answer,
        opsUsed: ['/', '*'],
        steps: [
            { token: `1 unit = ${total} ÷ ${a + b} = ${unit}`, runningTotal: unit },
            { token: `${askFirst ? a : b} × ${unit}`, runningTotal: answer },
        ],
        shortcutTip: `Sum of parts = ${a + b}; find 1 unit first.`,
    };
}
export function generatePowersSprintQuestion(rng = Math.random) {
    const kind = randInt(rng, 0, 3);
    if (kind === 0) {
        const n = randInt(rng, 11, 30);
        const ans = n * n;
        return {
            kind: 'powers-sprint',
            mode: 'chain',
            prompt: `${n}²`,
            shortPrompt: `${n}²`,
            answer: ans,
            opsUsed: ['*'],
            steps: [{ token: `${n} × ${n}`, runningTotal: ans }],
            shortcutTip: 'Memorize 11²–30² for instant Simplification & Q1/Q2 checks.',
        };
    }
    if (kind === 1) {
        const n = randInt(rng, 2, 15);
        const ans = n * n * n;
        return {
            kind: 'powers-sprint',
            mode: 'chain',
            prompt: `${n}³`,
            shortPrompt: `${n}³`,
            answer: ans,
            opsUsed: ['*'],
            steps: [
                { token: `${n} × ${n} = ${n * n}`, runningTotal: n * n },
                { token: `${n * n} × ${n}`, runningTotal: ans },
            ],
            shortcutTip: 'Memorize 2³–15³ for Number Series & CI.',
        };
    }
    if (kind === 2) {
        const n = randInt(rng, 11, 32);
        const sq = n * n;
        return {
            kind: 'powers-sprint',
            mode: 'chain',
            prompt: `√${sq}`,
            shortPrompt: `√${sq}`,
            answer: n,
            opsUsed: ['/'],
            steps: [{ token: `${n} × ${n} = ${sq}`, runningTotal: n }],
            shortcutTip: `Unit digit ${sq % 10} narrows candidates fast.`,
        };
    }
    const b = randInt(rng, 5, 19);
    const diff = randInt(rng, 2, 8);
    const a = b + diff;
    const ans = a * a - b * b;
    return {
        kind: 'powers-sprint',
        mode: 'chain',
        prompt: `${a}² − ${b}²`,
        shortPrompt: `${a}² − ${b}²`,
        answer: ans,
        opsUsed: ['+', '-', '*'],
        steps: [{ token: `(${a} + ${b}) × (${a} − ${b}) = ${a + b} × ${a - b}`, runningTotal: ans }],
        shortcutTip: 'Use a² − b² = (a + b)(a − b) instead of squaring both.',
    };
}
export function generateCalcQuestion(rawSettings = {}, rng = Math.random) {
    const cfg = clampCalcSettings(rawSettings);
    const preset = getPresetMeta(cfg.presetId);
    if (preset.kind === 'di-percent') {
        return generateDiPercentQuestion(rng);
    }
    if (preset.kind === 'powers-sprint') {
        return generatePowersSprintQuestion(rng);
    }
    return generateChainQuestion(cfg, rng);
}
export function evaluateCalcAnswer(rawInput, expectedAnswer) {
    const trimmed = String(rawInput ?? '').trim().replace(/[−–]/g, '-');
    const validIntPattern = /^(?:[+-]?\d+|[+-]?\d{1,3}(?:,\d{3})+|[+-]?\d{1,2}(?:,\d{2})*,\d{3})(?:\.0+)?$/;
    if (!trimmed || !validIntPattern.test(trimmed)) {
        return { isValid: false, parsed: null, isCorrect: false };
    }
    const intPart = trimmed.replace(/\.0+$/, '').replace(/,/g, '');
    const parsed = Number.parseInt(intPart, 10);
    if (!Number.isSafeInteger(parsed)) {
        return { isValid: false, parsed: null, isCorrect: false };
    }
    return {
        isValid: true,
        parsed,
        isCorrect: parsed === Number(expectedAnswer),
    };
}
export function summarizeCalcSession(results = [], meta = {}) {
    const validResults = (Array.isArray(results) ? results : []).filter((r) => Boolean(r && typeof r === 'object'));
    let correct = 0;
    let totalSec = 0;
    let currentStreak = 0;
    let bestStreak = 0;
    const opStats = {};
    for (const r of validResults) {
        const rawSec = Number(r.elapsedSec);
        const sec = Number.isFinite(rawSec) ? Math.max(0, rawSec) : 0;
        totalSec += sec;
        if (r.isCorrect) {
            correct++;
            currentStreak++;
            if (currentStreak > bestStreak)
                bestStreak = currentStreak;
        }
        else {
            currentStreak = 0;
        }
        const ops = Array.isArray(r.opsUsed) && r.opsUsed.length ? r.opsUsed : ['+'];
        for (const op of ops) {
            if (!opStats[op])
                opStats[op] = { op, attempts: 0, correct: 0 };
            opStats[op].attempts++;
            if (r.isCorrect)
                opStats[op].correct++;
        }
    }
    const total = validResults.length;
    const accuracyPct = total > 0 ? Math.round((correct / total) * 100) : 0;
    const avgSec = total > 0 ? Number((totalSec / total).toFixed(1)) : 0;
    let weakestOp = null;
    for (const stat of Object.values(opStats)) {
        stat.pct = stat.attempts > 0 ? Math.round((stat.correct / stat.attempts) * 100) : 100;
        if (stat.correct < stat.attempts) {
            if (!weakestOp || stat.pct < (weakestOp.pct ?? 100)) {
                weakestOp = stat;
            }
        }
    }
    return {
        id: meta.id || `calc-${Date.now()}`,
        date: meta.date || new Date().toISOString().slice(0, 10),
        presetId: meta.presetId || 'custom',
        presetLabel: meta.presetLabel || getPresetMeta(meta.presetId).label,
        mode: meta.mode === 'chain' ? 'chain' : 'flash',
        total,
        correct,
        accuracyPct,
        bestStreak,
        totalSec: Number(totalSec.toFixed(1)),
        avgSec,
        opStats,
        weakestOp: weakestOp ? weakestOp.op : null,
        results: validResults,
    };
}
export function normalizeCalcStore(raw) {
    const base = raw && typeof raw === 'object' ? raw : {};
    return {
        settings: clampCalcSettings(base.settings || DEFAULT_CALC_SETTINGS),
        stats: {
            sessions: Math.max(0, Math.round(finiteNumOr(base.stats?.sessions, 0))),
            bestStreak: Math.max(0, Math.round(finiteNumOr(base.stats?.bestStreak, 0))),
            bestAccuracy: Math.min(100, Math.max(0, finiteNumOr(base.stats?.bestAccuracy, 0))),
        },
        recentSessions: Array.isArray(base.recentSessions) ? base.recentSessions.slice(0, 15) : [],
    };
}
export function updateCalcStoreAfterSession(prevStore, sessionSummary) {
    const store = normalizeCalcStore(prevStore);
    const safeTotal = Math.round(finiteNumOr(sessionSummary?.total, 0));
    if (!sessionSummary || safeTotal <= 0)
        return store;
    const safeCorrect = Math.min(safeTotal, Math.max(0, Math.round(finiteNumOr(sessionSummary.correct, 0))));
    const safeBestStreak = Math.max(0, Math.round(finiteNumOr(sessionSummary.bestStreak, 0)));
    const safeAccuracyPct = Math.min(100, Math.max(0, Math.round(finiteNumOr(sessionSummary.accuracyPct, 0))));
    const safeAvgSec = Math.max(0, Number(finiteNumOr(sessionSummary.avgSec, 0).toFixed(1)));
    const compactEntry = {
        id: sessionSummary.id,
        date: sessionSummary.date,
        presetId: sessionSummary.presetId,
        presetLabel: sessionSummary.presetLabel,
        mode: sessionSummary.mode,
        correct: safeCorrect,
        total: safeTotal,
        accuracyPct: safeAccuracyPct,
        bestStreak: safeBestStreak,
        avgSec: safeAvgSec,
        weakestOp: sessionSummary.weakestOp || null,
    };
    return {
        settings: store.settings,
        stats: {
            sessions: store.stats.sessions + 1,
            bestStreak: Math.max(store.stats.bestStreak, safeBestStreak),
            bestAccuracy: Math.max(store.stats.bestAccuracy, safeAccuracyPct),
        },
        recentSessions: [compactEntry, ...store.recentSessions].slice(0, 15),
    };
}
export function formatCalcTrackLog(summary) {
    const clean = (v, fb) => String(v || fb).replace(/[\[\]|\r\n]+/g, ' ').replace(/\s+/g, ' ').trim();
    const s = summary || {};
    const missedCount = Math.max(0, Number(s.total || 0) - Number(s.correct || 0));
    const weakGlyph = s.weakestOp ? OP_GLYPHS[s.weakestOp] || s.weakestOp : 'Speed';
    const errStr = missedCount > 0
        ? `${s.correct}/${s.total} (${s.accuracyPct}%) in ${s.avgSec}s/Q · Missed ${missedCount} (${weakGlyph} bottleneck)`
        : `${s.correct}/${s.total} (100%) in ${s.avgSec}s/Q · Streak ${s.bestStreak}`;
    const actionStr = missedCount > 0
        ? `Drill ${clean(s.presetLabel, 'Rapid Calc')} focusing on ${weakGlyph} transitions`
        : `Step up speed/digits in ${clean(s.presetLabel, 'Rapid Calc')}`;
    return `[TRACK | Subject: Maths | Topic: Rapid Calc (${clean(s.presetLabel, 'Custom')}) | Platform: Studio Rapid Calc | Error: ${clean(errStr, 'Session logged')} | Action: ${clean(actionStr, 'Repeat sprint')}]`;
}
//# sourceMappingURL=calc-core.js.map