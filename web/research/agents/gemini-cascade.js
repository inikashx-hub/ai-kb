import { predictQbatBudget } from "../data/qbat.js";
// ============================================================================
// Consolidated from src/research/agents/pilot-bandit-router.ts
// ============================================================================
/**
 * Pure-ESM PILOT + ParetoBandit Quota-Paced Contextual Bandit Model Router.
 */
export const PILOT_ROUTER_VERSION = 1;
export const PILOT_CONTEXT_DIM = 8;
export const DEFAULT_PILOT_ARMS = [
    {
        model: 'gemini-4-hydrogen',
        tier: 'frontier',
        unitCost: 1.0,
        priorQuality: 0.94,
        latencyPriorMs: 6500,
        supportsXHigh: true,
        isFallback: false,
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
function clamp(v, min, max, fallback = min) {
    const n = Number(v);
    if (!Number.isFinite(n))
        return fallback;
    return Math.max(min, Math.min(max, n));
}
function makeIdentityMatrix(dim, scale = 1.0) {
    const m = new Array(dim * dim).fill(0);
    for (let i = 0; i < dim; i++) {
        m[i * dim + i] = scale;
    }
    return m;
}
function dot(a, b) {
    let s = 0;
    for (let i = 0; i < a.length; i++)
        s += a[i] * b[i];
    return s;
}
function matVec(mat, vec, dim) {
    const out = new Array(dim).fill(0);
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
export function shermanMorrisonRankOneUpdate(invMatrix, vec, forgettingGamma = 1.0, regLambda = 1.0) {
    const dim = vec.length;
    const gamma = clamp(forgettingGamma, 0.5, 1.0, 1.0);
    const invBase = new Array(dim * dim);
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
    }
    else {
        for (let i = 0; i < dim * dim; i++)
            invBase[i] = invMatrix[i];
    }
    const invX = matVec(invBase, vec, dim);
    const denom = 1 + Math.max(0, dot(vec, invX));
    const out = new Array(dim * dim);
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
export function solveLinearSystem(A, b) {
    const n = b.length;
    const aug = new Array(n);
    for (let r = 0; r < n; r++) {
        const row = new Array(n + 1);
        const off = r * n;
        for (let c = 0; c < n; c++)
            row[c] = Number(A[off + c] || 0);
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
        const diag = Math.abs(aug[col][col]) < 1e-9 ? (aug[col][col] >= 0 ? 1e-9 : -1e-9) : aug[col][col];
        for (let c = col; c <= n; c++)
            aug[col][c] /= diag;
        for (let r = 0; r < n; r++) {
            if (r === col)
                continue;
            const factor = aug[r][col];
            if (factor === 0)
                continue;
            for (let c = col; c <= n; c++) {
                aug[r][c] -= factor * aug[col][c];
            }
        }
    }
    return aug.map(row => row[n]);
}
export function normalizeModelTierInfo(model, catalog = DEFAULT_PILOT_ARMS) {
    const clean = String(model || '').trim().toLowerCase();
    const list = Array.isArray(catalog) && catalog.length ? catalog : DEFAULT_PILOT_ARMS;
    const found = list.find(a => String(a.model || '').toLowerCase() === clean);
    if (found)
        return { ...found };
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
/**
 * Combine workspace rolling quotaSummary and tracker/quota_today.json counts
 * into a single normalized [0, 1] quota pressure snapshot.
 */
export function computeQuotaPressureSnapshot({ quotaSummary = null, quotaToday = null, policy = DEFAULT_PILOT_CONFIG, } = {}) {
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
    const exhaustedModels = new Set();
    const rpm429Counts = {};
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
                if (c > 0)
                    rpm429Counts[String(m).trim()] = c;
            }
        }
        if (exhaustedModels.has('gemini-4-hydrogen')) {
            todayPressure = Math.max(todayPressure, 0.92);
        }
    }
    const peakTotal = Math.max(rollingPressure, todayPressure);
    const pressure = clamp(Math.max(peakTotal, autonomousPressure * 0.95), 0, 1, 0);
    if (tier === 'nominal') {
        if (pressure >= cfg.criticalQuotaThreshold || !allowAutonomous)
            tier = 'exhausted';
        else if (pressure >= 0.85)
            tier = 'throttled';
        else if (pressure >= cfg.proactiveQuotaThreshold)
            tier = 'conserving';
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
export function estimateLexicalQueryHardness(taskQuery = '', { promptChars = 0, toolCount = 0 } = {}) {
    const q = String(taskQuery || '').trim();
    const low = q.toLowerCase();
    if (!q) {
        return { hardnessScore: 0.35, ambiguityRatio: 1.0, source: 'lexical_empty' };
    }
    let score = 0.22;
    const wordCount = q.split(/\s+/).filter(Boolean).length;
    if (wordCount >= 18)
        score += 0.14;
    if (wordCount >= 40)
        score += 0.12;
    if (promptChars >= 12000)
        score += 0.1;
    if (/(compare|contrast|trade[-\s]?off|synthesize|reconcile|contradict|prove|derive|diagnose|debug|architect|across all|multi-hop|root cause|why did)/i.test(low)) {
        score += 0.28;
    }
    if (/(analyze|explain in detail|step by step|design|implement|refactor|security|theorem|lemma|differential)/i.test(low)) {
        score += 0.18;
    }
    if (/^(what is|define|list|summarize|format|convert|translate|who is|when was)\b/i.test(low) && wordCount < 14) {
        score -= 0.14;
    }
    if (toolCount > 6)
        score += 0.06;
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
export function extractRoutingContextVector({ qbatFeatures = null, taskQuery = '', round = 0, isFinalSynthesis = false, hasToolResults = false, promptChars = 0, toolCount = 0, threadRole = 'worker', quotaSummary = null, quotaToday = null, quotaPressureSnapshot = null, } = {}) {
    const quotaSnap = quotaPressureSnapshot && typeof quotaPressureSnapshot.pressure === 'number'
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
    }
    else {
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
    for (let i = 0; i < raw.length; i++)
        normSq += raw[i] * raw[i];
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
/**
 * Create a persistent PILOT + ParetoBandit contextual bandit model router.
 */
export function createPilotBanditRouter({ initialState = null, persistFn = null, nowFn = () => Date.now(), config = {}, armCatalog = DEFAULT_PILOT_ARMS, } = {}) {
    const cfg = { ...DEFAULT_PILOT_CONFIG, ...(config || {}) };
    const dim = PILOT_CONTEXT_DIM;
    const regLambda = Math.max(0.05, Number(cfg.lambda) || 1.0);
    const gamma = clamp(cfg.gamma, 0.5, 1.0, 0.94);
    let lambdaDual = 0;
    let ewmaBurnRatio = 0.5;
    let totalDecisions = 0;
    let proactiveDowngrades = 0;
    let lastDecision = null;
    const arms = new Map();
    const createEmptyArmState = (model) => {
        const meta = normalizeModelTierInfo(model, armCatalog);
        return {
            model: meta.model,
            tier: meta.tier,
            unitCost: meta.unitCost,
            priorQuality: meta.priorQuality,
            latencyPriorMs: meta.latencyPriorMs,
            A: makeIdentityMatrix(dim, regLambda),
            AInv: makeIdentityMatrix(dim, 1 / regLambda),
            b: new Array(dim).fill(0),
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
    const getOrCreateArm = (model) => {
        const clean = String(model || '').trim();
        if (!clean)
            return null;
        if (!arms.has(clean)) {
            arms.set(clean, createEmptyArmState(clean));
        }
        return arms.get(clean);
    };
    const serialize = () => {
        const serializedArms = {};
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
            }
            catch { }
        }
    };
    const loadState = (raw) => {
        if (!raw || typeof raw !== 'object')
            return;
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
                if (!savedArm || typeof savedArm !== 'object')
                    continue;
                const target = getOrCreateArm(m);
                if (!target)
                    continue;
                if (Array.isArray(savedArm.A) && savedArm.A.length === dim * dim) {
                    target.A = savedArm.A.map((v) => (Number.isFinite(Number(v)) ? Number(v) : 0));
                }
                if (Array.isArray(savedArm.AInv) && savedArm.AInv.length === dim * dim) {
                    target.AInv = savedArm.AInv.map((v) => (Number.isFinite(Number(v)) ? Number(v) : 0));
                }
                if (Array.isArray(savedArm.b) && savedArm.b.length === dim) {
                    target.b = savedArm.b.map((v) => (Number.isFinite(Number(v)) ? Number(v) : 0));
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
    if (initialState)
        loadState(initialState);
    const scoreArm = (arm, ctx, effectiveDual, quotaSnap, now, cscrScoreObj = null, stepRoleInfo = null) => {
        const x = ctx.vector;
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
        }
        else if (arm.tier === 'flash' && !ctx.isFinalSynthesis && ctx.hardnessScore <= 0.65) {
            taskAffinity += 0.06;
            if (stepRoleInfo?.recommendedTier === 'flash')
                taskAffinity += 0.22;
        }
        else if (arm.tier === 'flash_lite' && ctx.isMidLoopToolRound && ctx.hardnessScore <= cfg.easyQueryThreshold) {
            taskAffinity += 0.1;
            if (stepRoleInfo?.recommendedTier === 'flash_lite')
                taskAffinity += 0.28;
        }
        else if (stepRoleInfo?.recommendedTier === 'flash_lite' && arm.tier === 'flash_lite') {
            taskAffinity += 0.28;
        }
        const cscrAffinity = cscrScoreObj ? clamp(Number(cscrScoreObj.cscrScore || 0) * 0.42, -0.35, 0.6, 0) : 0;
        const qualityUcb = clamp(blendedMean + ucbBonus + taskAffinity + cscrAffinity, 0, 1.65, blendedMean);
        const age429Ms = arm.last429AtMs > 0 ? Math.max(0, now - arm.last429AtMs) : Infinity;
        const decayed429 = Number.isFinite(age429Ms) ? arm.recent429Score * Math.exp(-age429Ms / 300_000) : 0;
        const today429Count = Number(quotaSnap.rpm429Counts?.[arm.model] || 0);
        const reliabilityPenalty = clamp(arm.ewmaErrorRate * cfg.errorPenaltyWeight + decayed429 * 0.22 + Math.min(0.4, today429Count * 0.08), 0, 1.2, 0);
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
    const selectModelCascade = ({ primaryModel = 'gemini-4-hydrogen', fallbackModels = [], skippedModels = null, routingContext = null, qbatFeatures = null, taskQuery = '', round = 0, isFinalSynthesis = false, hasToolResults = false, promptChars = 0, toolCount = 0, threadRole = 'worker', quotaSummary = null, quotaToday = null, stepRoleInfo = null, cscrDecision = null, } = {}) => {
        const now = nowFn();
        const skipSet = skippedModels instanceof Set
            ? skippedModels
            : new Set(Array.isArray(skippedModels) ? skippedModels : []);
        const ctx = routingContext && Array.isArray(routingContext.vector) && routingContext.vector.length === dim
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
        const quotaSnap = ctx.quotaSnapshot || computeQuotaPressureSnapshot({ quotaSummary, quotaToday });
        const exhaustedSet = new Set(quotaSnap.exhaustedModels || []);
        const candidateList = [];
        const seen = new Set();
        for (const rawM of [primaryModel, ...(Array.isArray(fallbackModels) ? fallbackModels : [])]) {
            const m = String(rawM || '').trim();
            if (!m || seen.has(m))
                continue;
            seen.add(m);
            candidateList.push(m);
        }
        const activeCandidates = candidateList.filter(m => !skipSet.has(m) && !exhaustedSet.has(m));
        const eligibleModels = activeCandidates.length ? activeCandidates : candidateList.filter(m => !skipSet.has(m));
        const finalPool = eligibleModels.length ? eligibleModels : candidateList;
        const qP = quotaSnap.pressure;
        const instantaneousDual = qP >= cfg.criticalQuotaThreshold
            ? 1.45
            : qP >= 0.85
                ? 0.95
                : qP >= cfg.proactiveQuotaThreshold
                    ? 0.45 + (qP - cfg.proactiveQuotaThreshold) * 1.4
                    : qP * 0.18;
        const effectiveDual = clamp(Math.max(lambdaDual, instantaneousDual), 0, cfg.maxDual, 0);
        const knapsackBudget = Number(clamp(1.0 - 0.85 * qP, 0.14, 1.0, 1.0).toFixed(3));
        const cscrMap = new Map();
        if (Array.isArray(cscrDecision?.modelScores)) {
            for (const item of cscrDecision.modelScores) {
                if (item?.model)
                    cscrMap.set(item.model, item);
            }
        }
        const scored = finalPool.map(m => {
            const arm = getOrCreateArm(m);
            return scoreArm(arm, ctx, effectiveDual, quotaSnap, now, cscrMap.get(m) || null, stepRoleInfo);
        });
        const primaryInfo = normalizeModelTierInfo(primaryModel, armCatalog);
        const primaryHealthy = finalPool.includes(primaryModel) &&
            !exhaustedSet.has(primaryModel) &&
            !skipSet.has(primaryModel);
        const primaryArm = arms.get(primaryModel);
        const primaryDegraded = primaryArm &&
            ((primaryArm.ewmaErrorRate >= 0.45 && primaryArm.pulls >= 2) ||
                (primaryArm.recent429Score >= 1.2 && now - primaryArm.last429AtMs < 180_000));
        const protectForHardness = ctx.hardnessScore >= cfg.hardQueryThreshold || Boolean(qbatFeatures?.sigmaNearZero);
        const protectForSynthesis = Boolean(ctx.isFinalSynthesis);
        const roleRequiresFrontier = Boolean(stepRoleInfo &&
            (stepRoleInfo.forceEscalate || stepRoleInfo.recommendedTier === 'frontier'));
        const roleProactiveSubtaskDelegation = Boolean(stepRoleInfo?.allowDowngrade &&
            (stepRoleInfo.recommendedTier === 'flash_lite' || stepRoleInfo.recommendedTier === 'flash'));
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
                        ? `router_r1_${stepRoleInfo.stepRole}`
                        : 'reserve_frontier_high_hardness';
        }
        else if (roleProactiveSubtaskDelegation && cscrDecision?.selectedModel && !primaryDegraded) {
            const cscrTop = cscrDecision.selectedModel;
            const topScoreItem = ordered[0];
            if (topScoreItem?.model === primaryModel && cscrTop !== primaryModel && finalPool.includes(cscrTop)) {
                ordered = [
                    ...scored.filter(s => s.model === cscrTop),
                    ...scored.filter(s => s.model !== cscrTop).sort((a, b) => b.scalarizedScore - a.scalarizedScore),
                ];
            }
            decisionReason = `router_r1_cscr_${stepRoleInfo.stepRole}`;
        }
        else if (primaryHealthy && !primaryDegraded && !quotaSnap.isTight && qP < 0.35 && effectiveDual < 0.35) {
            ordered = [
                ...scored.filter(s => s.model === primaryModel),
                ...scored.filter(s => s.model !== primaryModel).sort((a, b) => b.scalarizedScore - a.scalarizedScore),
            ];
            decisionReason = 'nominal_quota_primary';
        }
        else if (primaryDegraded && ordered[0]?.model !== primaryModel) {
            decisionReason = 'pareto_nonstationary_shift';
        }
        else if (ordered[0]?.model !== primaryModel) {
            decisionReason = quotaSnap.isTight ? 'pilot_quota_paced_conserve' : 'pilot_bandit_efficiency';
        }
        const orderedModels = [];
        for (const item of ordered)
            orderedModels.push(item.model);
        for (const m of candidateList) {
            if (!orderedModels.includes(m))
                orderedModels.push(m);
        }
        const selectedModel = orderedModels[0] || primaryModel;
        const switchedFromPrimary = Boolean(selectedModel && primaryInfo.model && selectedModel !== primaryModel);
        totalDecisions += 1;
        if (switchedFromPrimary)
            proactiveDowngrades += 1;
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
    const recordOutcome = ({ model, ok = true, status = 200, err = null, latencyMs = 0, round = 0, isFinalSynthesis = false, hasToolResults = false, promptChars = 0, taskQuery = '', qbatFeatures = null, routingContext = null, contextVector = null, quotaSummary = null, quotaToday = null, unitCost = null, qualityScore = null, } = {}) => {
        const arm = getOrCreateArm(model);
        if (!arm)
            return null;
        const now = nowFn();
        const ctx = routingContext && Array.isArray(routingContext.vector) && routingContext.vector.length === dim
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
        const x = ctx.vector;
        const statusCode = Number(status || err?.status || err?.statusCode || (ok ? 200 : 500));
        const is429OrOverload = !ok && (statusCode === 429 || statusCode === 503 || statusCode === 504 || /429|resource_exhausted|quota|overload|timeout/i.test(String(err?.message || '')));
        const latMs = Math.max(50, Number(latencyMs) || arm.ewmaLatencyMs || arm.latencyPriorMs);
        const latTerm = clamp(1 - latMs / Math.max(1000, cfg.latencyScaleMs), 0.1, 1.0, 0.7);
        let reward;
        if (typeof qualityScore === 'number' && Number.isFinite(qualityScore)) {
            reward = clamp(qualityScore, 0, 1, ok ? 0.8 : 0);
        }
        else if (!ok) {
            reward = 0;
        }
        else {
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
        if (ok)
            arm.successes += 1;
        arm.ewmaReward = clamp((1 - ewmaAlpha) * arm.ewmaReward + ewmaAlpha * reward, 0, 1, arm.ewmaReward);
        arm.ewmaErrorRate = clamp((1 - ewmaAlpha) * arm.ewmaErrorRate + ewmaAlpha * (ok ? 0 : 1), 0, 1, 0);
        arm.ewmaLatencyMs = Math.max(100, (1 - ewmaAlpha) * arm.ewmaLatencyMs + ewmaAlpha * latMs);
        arm.lastUsedAtMs = now;
        if (is429OrOverload) {
            arm.recent429Score = clamp(arm.recent429Score * 0.7 + 1.0, 0, 5, 1.0);
            arm.last429AtMs = now;
        }
        else if (ok) {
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
        const armSummary = {};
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
// Consolidated from src/research/agents/router-r1-cscr.ts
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
});
export const DEFAULT_MODEL_CONTRASTIVE_PROTOTYPES = {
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
function clampCscr(v, min, max, fallback = min) {
    const n = Number(v);
    if (!Number.isFinite(n))
        return fallback;
    return Math.max(min, Math.min(max, n));
}
export function l2Normalize(vec) {
    let sumSq = 0;
    for (let i = 0; i < vec.length; i++) {
        const val = Number(vec[i]) || 0;
        sumSq += val * val;
    }
    const norm = Math.sqrt(sumSq);
    if (norm <= 1e-9) {
        const out = new Array(vec.length).fill(0);
        if (out.length > 0)
            out[0] = 1;
        return out;
    }
    return vec.map(v => Number(((Number(v) || 0) / norm).toFixed(6)));
}
export function cosineSimilarity(a, b) {
    const len = Math.min(a.length, b.length);
    let d = 0;
    for (let i = 0; i < len; i++)
        d += (Number(a[i]) || 0) * (Number(b[i]) || 0);
    return clampCscr(d, -1, 1, 0);
}
/**
 * Extract recent tool response diagnostics from conversation turns.
 */
export function inspectLastTurnToolSignals(activeContents = []) {
    const turns = Array.isArray(activeContents) ? activeContents : [];
    let lastToolResponses = [];
    let recentErrorRounds = 0;
    let totalToolCalls = 0;
    for (let idx = turns.length - 1; idx >= 0; idx--) {
        const turn = turns[idx];
        const parts = Array.isArray(turn?.parts) ? turn.parts : [];
        const fnResps = parts.filter((p) => Boolean(p?.functionResponse));
        const fnCalls = parts.filter((p) => Boolean(p?.functionCall));
        totalToolCalls += fnCalls.length;
        if (fnResps.length > 0) {
            if (idx === turns.length - 1) {
                lastToolResponses = fnResps;
            }
            const hadError = fnResps.some((p) => {
                const resObj = p?.functionResponse?.response?.result ?? p?.functionResponse?.response;
                return Boolean(resObj &&
                    (resObj.error ||
                        resObj.ok === false ||
                        (typeof resObj.exitCode === 'number' && resObj.exitCode !== 0)));
            });
            if (hadError && idx >= Math.max(0, turns.length - 4)) {
                recentErrorRounds += 1;
            }
        }
    }
    let hasSchemaOrValidationErr = false;
    let hasCodeExecOrPatch = false;
    let hasDeepLogicOrSecurityErr = false;
    const lastToolNames = [];
    let lastToolOutputChars = 0;
    let lastTurnHadError = false;
    for (const part of lastToolResponses) {
        const fr = part?.functionResponse || {};
        const toolName = String(fr.name || '').trim();
        if (toolName)
            lastToolNames.push(toolName);
        const resObj = fr.response?.result ?? fr.response ?? {};
        let serializedLen = 0;
        try {
            serializedLen = JSON.stringify(resObj).length;
        }
        catch {
            serializedLen = 200;
        }
        lastToolOutputChars += serializedLen;
        const errText = String(resObj?.error || resObj?.stderr || '').toLowerCase();
        const isErr = Boolean(resObj?.error ||
            resObj?.ok === false ||
            (typeof resObj?.exitCode === 'number' && resObj.exitCode !== 0));
        if (isErr)
            lastTurnHadError = true;
        if (isErr &&
            /(schema|invalid argument|invalid args|required parameter|missing field|json|parse error|syntaxerror|typeerror|unexpected token|must be|validation|unknown field|progent|invalid path)/i.test(errText)) {
            hasSchemaOrValidationErr = true;
        }
        else if (isErr) {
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
export function classifyRoundStepRole({ round = 0, activeContents = [], traceSteps = [], taskQuery = '', qbatFeatures = null, isFinalSynthesis = false, toolDeclarations = [], threadRole = 'worker', } = {}) {
    const cleanRound = Math.max(0, Math.round(Number(round || 0)));
    const cleanRole = String(threadRole || 'worker').toLowerCase();
    const qLower = String(taskQuery || '').toLowerCase();
    const diag = inspectLastTurnToolSignals(activeContents);
    const recentTraceErrs = Array.isArray(traceSteps)
        ? traceSteps.slice(-4).filter((t) => t?.status === 'error').length
        : 0;
    const totalRecentErrs = Math.max(diag.recentErrorRounds, recentTraceErrs >= 2 ? 2 : 0);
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
    const isCodingIntent = diag.hasCodeExecOrPatch ||
        /\b(implement|refactor|write code|patch|debug|fix bug|function|typescript|python|sql|endpoint|compile|unit test)\b/i.test(qLower);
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
        const isHardQbat = Boolean(qbatFeatures?.valid && (qbatFeatures.sigmaNearZero || Number(qbatFeatures.ambiguityRatio || 0) >= 8));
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
    const isComplexPlan = cleanRole === 'coordinator' ||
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
export function encodeStepPromptContrastive({ stepRole = STEP_ROLES.GENERAL_REASONING, round = 0, taskQuery = '', qbatFeatures = null, isFinalSynthesis = false, promptChars = 0, toolCount = 0, quotaPressure = 0, diagnostics = null, } = {}) {
    const qLower = String(taskQuery || '').toLowerCase();
    const vec = new Array(CSCR_DIM).fill(0);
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
    vec[11] = clampCscr(Math.max(Number(quotaPressure || 0), stepRole === STEP_ROLES.TOOL_OUTPUT_PARSING || stepRole === STEP_ROLES.SCHEMA_REPAIR ? 0.78 : 0.15), 0, 1, 0.2);
    return l2Normalize(vec);
}
/**
 * Create a persistent CSCR Cost-Aware Contrastive Router.
 */
export function createCscrRouter({ initialState = null, persistFn = null, nowFn = () => Date.now(), config = {}, armCatalog = DEFAULT_PILOT_ARMS, } = {}) {
    const cfg = { ...DEFAULT_CSCR_CONFIG, ...(config || {}) };
    const prototypes = new Map();
    const experiences = [];
    let totalRoutes = 0;
    const roleDistribution = {};
    const resetPrototypes = () => {
        prototypes.clear();
        for (const arm of armCatalog) {
            const rawProto = DEFAULT_MODEL_CONTRASTIVE_PROTOTYPES[arm.model] ||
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
            }
            catch { }
        }
    };
    const loadState = (raw) => {
        if (!raw || typeof raw !== 'object')
            return;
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
                    prototypes.set(m, l2Normalize(vec));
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
    if (initialState)
        loadState(initialState);
    const getOrInitPrototype = (model) => {
        if (!prototypes.has(model)) {
            const info = normalizeModelTierInfo(model, armCatalog);
            const base = DEFAULT_MODEL_CONTRASTIVE_PROTOTYPES[info.model] ||
                (info.tier === 'flash_lite'
                    ? DEFAULT_MODEL_CONTRASTIVE_PROTOTYPES['gemini-3.5-flash-lite']
                    : info.tier === 'flash'
                        ? DEFAULT_MODEL_CONTRASTIVE_PROTOTYPES['gemini-3.8-flash']
                        : DEFAULT_MODEL_CONTRASTIVE_PROTOTYPES['gemini-4-hydrogen']);
            prototypes.set(model, l2Normalize(base));
        }
        return prototypes.get(model);
    };
    /**
     * Microsecond Cost-Aware Contrastive k-NN Routing.
     */
    const routeStep = ({ primaryModel = 'gemini-4-hydrogen', fallbackModels = [], skippedModels = null, stepRoleInfo = null, round = 0, activeContents = [], taskQuery = '', qbatFeatures = null, isFinalSynthesis = false, promptChars = 0, toolCount = 0, quotaPressure = 0, threadRole = 'worker', toolDeclarations = [], } = {}) => {
        const t0 = nowFn();
        const roleMeta = stepRoleInfo ||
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
        const skipSet = skippedModels instanceof Set
            ? skippedModels
            : new Set(Array.isArray(skippedModels) ? skippedModels : []);
        const candidates = [];
        const seen = new Set();
        for (const raw of [primaryModel, ...(Array.isArray(fallbackModels) ? fallbackModels : [])]) {
            const m = String(raw || '').trim();
            if (!m || seen.has(m) || skipSet.has(m))
                continue;
            seen.add(m);
            candidates.push(m);
        }
        if (!candidates.length && primaryModel)
            candidates.push(primaryModel);
        const k = Math.max(1, Math.min(16, cfg.kNeighbors));
        const neighborList = experiences
            .map(ex => ({
            ...ex,
            sim: cosineSimilarity(zPrompt, ex.z),
        }))
            .sort((a, b) => b.sim - a.sim)
            .slice(0, k);
        const effCostWeight = cfg.costPenaltyWeight *
            (1 + Number(quotaPressure || 0) * 1.15 + (roleMeta.allowDowngrade ? 0.35 : -0.5));
        const scored = candidates.map(model => {
            const info = normalizeModelTierInfo(model, armCatalog);
            const proto = getOrInitPrototype(model);
            const protoSim = cosineSimilarity(zPrompt, proto);
            let knnWeightSum = 0;
            let knnRewardSum = 0;
            for (const n of neighborList) {
                if (n.model !== model || n.sim <= 0.25)
                    continue;
                const w = Math.exp(n.sim / Math.max(0.05, cfg.contrastiveTemp));
                knnWeightSum += w;
                knnRewardSum += w * (n.ok ? n.reward : -0.6);
            }
            const knnTerm = knnWeightSum > 0 ? clampCscr(knnRewardSum / knnWeightSum, -0.6, 1.0, 0) : 0;
            let roleBonus = 0;
            if (roleMeta.recommendedTier === info.tier) {
                roleBonus = 0.26;
            }
            else if (roleMeta.recommendedTier === 'flash_lite' && info.tier === 'flash') {
                roleBonus = 0.12;
            }
            else if (roleMeta.forceEscalate && info.tier === 'frontier') {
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
        const margin = scored.length >= 2 ? Number((scored[0].cscrScore - scored[1].cscrScore).toFixed(4)) : 1.0;
        totalRoutes += 1;
        roleDistribution[roleMeta.stepRole] = (roleDistribution[roleMeta.stepRole] || 0) + 1;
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
    const recordContrastiveOutcome = ({ model, zPrompt = null, stepRole = STEP_ROLES.GENERAL_REASONING, ok = true, latencyMs = 0, qualityScore = null, } = {}) => {
        const cleanModel = String(model || '').trim();
        if (!cleanModel)
            return null;
        const proto = getOrInitPrototype(cleanModel);
        const z = Array.isArray(zPrompt) && zPrompt.length === CSCR_DIM
            ? l2Normalize(zPrompt)
            : encodeStepPromptContrastive({ stepRole });
        const latScore = clampCscr(1 - Math.max(0, Number(latencyMs || 0)) / 14000, 0.1, 1.0, 0.7);
        const reward = typeof qualityScore === 'number' && Number.isFinite(qualityScore)
            ? clampCscr(qualityScore, 0, 1, ok ? 0.8 : 0)
            : ok
                ? clampCscr(0.65 + 0.35 * latScore, 0.3, 1.0, 0.8)
                : 0.0;
        const stepEta = ok ? cfg.protoLearningRate * reward : -cfg.protoLearningRate * 0.8;
        const updated = new Array(CSCR_DIM);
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
        for (const k of Object.keys(roleDistribution))
            delete roleDistribution[k];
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
/**
 * Pure-ESM Gemini Key Cascade, Error Classifier, Persisted Cooldown Tracker,
 * and PILOT/ParetoBandit Proactive Quota-Paced Cascade Planner.
 */
export const DEFAULT_PRIMARY_TEXT_MODEL = 'gemini-4-hydrogen';
export const DEFAULT_FALLBACK_TEXT_MODELS = [
    'gemini-3.8-flash',
    'gemini-3.6-flash',
    'gemini-3.5-flash-lite',
    'gemini-3.1-flash-lite',
];
export const FREE_TEXT_MODELS = [
    DEFAULT_PRIMARY_TEXT_MODEL,
    ...DEFAULT_FALLBACK_TEXT_MODELS,
];
const XHIGH_CAPABLE_MODELS = new Set(['gemini-4-hydrogen']);
export function isFreeTierGeminiModel(model) {
    const clean = String(model || '').trim().toLowerCase();
    return FREE_TEXT_MODELS.includes(clean);
}
function splitKeyValues(raw) {
    return String(raw || '')
        .split(/[\r\n,;]+/)
        .map(part => part.trim().replace(/^['"]+|['"]+$/g, '').trim())
        .filter(Boolean);
}
export function isVertexExpressKey(apiKey) {
    return String(apiKey || '').trim().startsWith('AQ.');
}
export function resolveThinkingLevelForModel(requestedLevel, model) {
    const upper = String(requestedLevel || 'HIGH').trim().toUpperCase();
    const normalized = ['MINIMAL', 'LOW', 'MEDIUM', 'HIGH', 'XHIGH'].includes(upper)
        ? upper
        : 'HIGH';
    const targetModel = String(model || '').trim();
    if (normalized === 'XHIGH' && !XHIGH_CAPABLE_MODELS.has(targetModel)) {
        return 'HIGH';
    }
    if (normalized === 'MINIMAL' && XHIGH_CAPABLE_MODELS.has(targetModel)) {
        return 'LOW';
    }
    return normalized;
}
export function collectGeminiApiKeys(env = {}) {
    const src = env || {};
    const ordered = [];
    for (const baseName of ['GEMINI_API_KEY', 'GEMINI_API_KEYS']) {
        if (src[baseName]) {
            ordered.push(...splitKeyValues(src[baseName]));
        }
    }
    const numbered = [];
    for (const [k, v] of Object.entries(src)) {
        const match = /^GEMINI_API_KEY_(\d+)$/.exec(k);
        if (match && v) {
            numbered.push([Number(match[1]), v]);
        }
    }
    numbered.sort((a, b) => a[0] - b[0]);
    for (const [, v] of numbered) {
        ordered.push(...splitKeyValues(v));
    }
    const deduped = [];
    const seen = new Set();
    for (const key of ordered) {
        if (!seen.has(key)) {
            seen.add(key);
            deduped.push(key);
        }
    }
    return deduped;
}
export function unwrapGeminiError(err) {
    let code = Number(err?.status ?? err?.statusCode ?? err?.code ?? 0) || 0;
    let statusText = String(err?.statusText || '').trim();
    let message = String(err?.message || (typeof err === 'string' ? err : '') || '').trim();
    const errName = String(err?.name || '').trim();
    for (let depth = 0; depth < 4 && message; depth++) {
        const trimmed = message.trim();
        const braceIdx = trimmed.indexOf('{');
        if (!trimmed.startsWith('{') && braceIdx === -1)
            break;
        const candidate = trimmed.startsWith('{') ? trimmed : trimmed.slice(braceIdx);
        try {
            const parsed = JSON.parse(candidate);
            const inner = parsed?.error && typeof parsed.error === 'object' ? parsed.error : parsed;
            if (inner && typeof inner === 'object') {
                if (!code && Number(inner.code))
                    code = Number(inner.code);
                if (!statusText && typeof inner.status === 'string')
                    statusText = inner.status.trim();
                if (typeof inner.message === 'string' && inner.message.trim() && inner.message.trim() !== message) {
                    message = inner.message.trim();
                    continue;
                }
            }
        }
        catch {
            break;
        }
        break;
    }
    if (!code) {
        const m = message.match(/\b(400|401|403|404|429|500|502|503|504)\b/);
        if (m)
            code = Number(m[1]);
    }
    if (!message && errName) {
        message = errName;
    }
    return { code, statusText, message, errName };
}
export function formatGeminiError(err, fallback = 'Gemini request failed') {
    const { code, message } = unwrapGeminiError(err);
    if (!message)
        return fallback;
    if (code) {
        return /^Gemini\s*\(\d+\):/i.test(message) ? message : `Gemini (${code}): ${message}`;
    }
    return message;
}
export function isModelUnavailableError(err) {
    if (!err)
        return false;
    const { code, statusText, message } = unwrapGeminiError(err);
    if (code === 404 || statusText.toUpperCase() === 'NOT_FOUND')
        return true;
    const combined = `${statusText} ${message}`.toLowerCase();
    return /(is not found|not found for api version|model not found|not supported for generatecontent|no longer available|deprecated)/.test(combined);
}
export function isTransientModelError(err) {
    if (!err)
        return false;
    const { code, statusText, message, errName } = unwrapGeminiError(err);
    if ([429, 500, 502, 503, 504].includes(code))
        return true;
    if (errName === 'TimeoutError' || errName === 'AbortError')
        return true;
    const combined = `${errName} ${statusText} ${message}`.toLowerCase();
    return /(unavailable|high demand|spikes in demand|overloaded|temporarily|try again|resource_exhausted|quota|rate limit|too many requests|service unavailable|deadline exceeded|etimedout|econnreset|timed out|timeout|aborted)/.test(combined);
}
export function isModelWideOverloadError(err) {
    if (!err)
        return false;
    const { code, statusText, message, errName } = unwrapGeminiError(err);
    if (code === 503 || code === 504 || errName === 'TimeoutError' || errName === 'AbortError') {
        return true;
    }
    const combined = `${errName} ${statusText} ${message}`.toLowerCase();
    return /(unavailable|high demand|spikes in demand|overloaded|timed out|timeout|service unavailable|deadline exceeded)/.test(combined);
}
export function isKeyAuthOrDisabledError(err) {
    if (!err)
        return false;
    const { code, statusText, message } = unwrapGeminiError(err);
    if (code === 401 || code === 403)
        return true;
    const combined = `${statusText} ${message}`.toLowerCase();
    if (code === 400 &&
        /(api key|api_key|api-key|key not valid|api_key_invalid)/.test(combined)) {
        return true;
    }
    return /(permission_denied|unauthenticated|api key not valid|api_key_invalid|expired|service_disabled|has not been used in project|is disabled)/.test(combined);
}
export function shouldRotateGeminiKey(err) {
    if (!err)
        return false;
    const { code, statusText, message } = unwrapGeminiError(err);
    if ([401, 403, 429, 500, 502, 503, 504].includes(code))
        return true;
    const combined = `${statusText} ${message}`.toLowerCase();
    if (code === 400 &&
        /(api key|api_key|api-key|key not valid|api_key_invalid)/.test(combined)) {
        return true;
    }
    return /(resource_exhausted|quota|rate limit|429|503|unavailable|high demand|overloaded|permission_denied|unauthenticated|api key not valid|api_key_invalid|expired)/.test(combined);
}
export function buildTextModelAttemptSequence({ keys = [], workerOffset = 0, preferredKeyIndex = 0, primaryModel = DEFAULT_PRIMARY_TEXT_MODEL, fallbackModels, fallbackModel, skippedModels, cooldownPairs, disabledKeys, } = {}) {
    const list = Array.isArray(keys) ? keys.filter(Boolean) : [];
    const n = list.length;
    if (!n)
        return [];
    const skipSet = new Set(skippedModels instanceof Set
        ? Array.from(skippedModels)
        : Array.isArray(skippedModels)
            ? skippedModels
            : []);
    const cooldownSet = new Set(cooldownPairs instanceof Set
        ? Array.from(cooldownPairs)
        : Array.isArray(cooldownPairs)
            ? cooldownPairs
            : []);
    const disabledSet = new Set(disabledKeys instanceof Set
        ? Array.from(disabledKeys)
        : Array.isArray(disabledKeys)
            ? disabledKeys
            : []);
    const stepOffset = Number.isInteger(workerOffset) && workerOffset > 0 ? workerOffset : 0;
    const prefIdx = Number.isInteger(preferredKeyIndex) && preferredKeyIndex >= 0 ? preferredKeyIndex : 0;
    const start = (((prefIdx + stepOffset) % n) + n) % n;
    const ordered = [];
    for (let i = 0; i < n; i++) {
        const idx = (start + i) % n;
        ordered.push({ idx, apiKey: list[idx] });
    }
    const orderKeysForModel = (candidates, modelName) => {
        if ((!cooldownSet.size && !disabledSet.size) || candidates.length <= 1)
            return candidates;
        const healthy = [];
        const cooling = [];
        const disabled = [];
        for (const c of candidates) {
            if (disabledSet.has(c.idx)) {
                disabled.push(c);
            }
            else if (cooldownSet.has(`${modelName}:${c.idx}`)) {
                cooling.push(c);
            }
            else {
                healthy.push(c);
            }
        }
        const active = healthy.concat(cooling);
        return active.length > 0 ? active : disabled;
    };
    const attempts = [];
    const primaryOrdered = orderKeysForModel(ordered, primaryModel);
    for (let i = 0; i < primaryOrdered.length; i++) {
        attempts.push({
            model: primaryModel,
            isFallbackModel: false,
            isFallback: false,
            idx: primaryOrdered[i].idx,
            apiKey: primaryOrdered[i].apiKey,
            delayMs: i === 0 ? 0 : 40,
        });
    }
    if (n === 1) {
        attempts.push({
            model: primaryModel,
            isFallbackModel: false,
            isFallback: false,
            idx: primaryOrdered[0].idx,
            apiKey: primaryOrdered[0].apiKey,
            delayMs: 350,
        });
    }
    let resolvedFallbacks;
    if (Array.isArray(fallbackModels)) {
        resolvedFallbacks = fallbackModels;
    }
    else if (typeof fallbackModel === 'string' && fallbackModel.trim()) {
        resolvedFallbacks = [fallbackModel.trim()];
    }
    else {
        resolvedFallbacks = DEFAULT_FALLBACK_TEXT_MODELS;
    }
    const seenModels = new Set([primaryModel]);
    for (const rawModel of resolvedFallbacks) {
        const model = String(rawModel || '').trim();
        if (!model || seenModels.has(model) || skipSet.has(model))
            continue;
        seenModels.add(model);
        const modelKeys = orderKeysForModel(ordered, model);
        for (let i = 0; i < modelKeys.length; i++) {
            attempts.push({
                model,
                isFallbackModel: true,
                isFallback: true,
                idx: modelKeys[i].idx,
                apiKey: modelKeys[i].apiKey,
                delayMs: i === 0 ? 120 : 180,
            });
        }
    }
    return attempts;
}
export function findNextCascadeIndex(attempts, currentPos, err, failedKeyIndices = null) {
    if (!Array.isArray(attempts) || currentPos < 0 || currentPos >= attempts.length) {
        return -1;
    }
    const step = attempts[currentPos];
    const unavailable = isModelUnavailableError(err);
    const overload = isModelWideOverloadError(err);
    const transient = isTransientModelError(err);
    const rotatable = shouldRotateGeminiKey(err);
    const authDisabled = isKeyAuthOrDisabledError(err);
    const failedSet = failedKeyIndices instanceof Set
        ? failedKeyIndices
        : Array.isArray(failedKeyIndices)
            ? new Set(failedKeyIndices)
            : null;
    if (!unavailable && !transient && !rotatable) {
        return -1;
    }
    const isKeyAllowed = (candidate) => !failedSet || !failedSet.has(candidate.idx);
    if (unavailable) {
        if (isVertexExpressKey(step.apiKey)) {
            const sameModelNonVertex = attempts.findIndex((a, idx) => idx > currentPos &&
                a.model === step.model &&
                !isVertexExpressKey(a.apiKey) &&
                isKeyAllowed(a));
            if (sameModelNonVertex !== -1)
                return sameModelNonVertex;
        }
        return attempts.findIndex((a, idx) => idx > currentPos && a.model !== step.model && isKeyAllowed(a));
    }
    if (overload) {
        if (!step.isFallbackModel) {
            const sameModelNextKey = attempts.findIndex((a, idx) => idx > currentPos && a.model === step.model && isKeyAllowed(a));
            if (sameModelNextKey !== -1)
                return sameModelNextKey;
        }
        return attempts.findIndex((a, idx) => idx > currentPos && a.model !== step.model && isKeyAllowed(a));
    }
    if (authDisabled && failedSet) {
        return attempts.findIndex((a, idx) => idx > currentPos && isKeyAllowed(a));
    }
    if (!transient) {
        return attempts.findIndex((a, idx) => idx > currentPos && a.model === step.model && isKeyAllowed(a));
    }
    return attempts.findIndex((a, idx) => idx > currentPos && isKeyAllowed(a));
}
/**
 * Stateful cooldown tracker designed to persist via SQLite `runtime_kv_state`
 * across Cloudflare Durable Object alarms/wake-ups and Express restarts.
 */
export function createCooldownTracker({ initialState = null, persistFn = null, nowFn = () => Date.now(), unavailableModelTtlMs = 10 * 60 * 1000, overloadCooldownTtlMs = 90 * 1000, keyQuotaCooldownTtlMs = 2 * 60 * 1000, disabledKeyCooldownTtlMs = 60 * 60 * 1000, } = {}) {
    let preferredKeyIndex = 0;
    let poolSignature = '';
    const unavailableModels = new Map();
    const overloadedFallbackModels = new Map();
    const pairCooldowns = new Map();
    const disabledKeyCooldowns = new Map();
    const pruneMap = (map, now) => {
        let changed = false;
        for (const [k, exp] of map.entries()) {
            if (!(Number(exp) > now)) {
                map.delete(k);
                changed = true;
            }
        }
        return changed;
    };
    const serialize = () => {
        const now = nowFn();
        pruneMap(unavailableModels, now);
        pruneMap(overloadedFallbackModels, now);
        pruneMap(pairCooldowns, now);
        pruneMap(disabledKeyCooldowns, now);
        return {
            preferredKeyIndex,
            poolSignature,
            unavailableModels: Object.fromEntries(unavailableModels.entries()),
            overloadedFallbackModels: Object.fromEntries(overloadedFallbackModels.entries()),
            pairCooldowns: Object.fromEntries(pairCooldowns.entries()),
            disabledKeyCooldowns: Object.fromEntries(disabledKeyCooldowns.entries()),
            updatedAtMs: now,
        };
    };
    const persist = () => {
        if (typeof persistFn === 'function') {
            try {
                persistFn(serialize());
            }
            catch { }
        }
    };
    const loadState = (state) => {
        if (!state || typeof state !== 'object')
            return;
        const now = nowFn();
        if (Number.isInteger(state.preferredKeyIndex) && state.preferredKeyIndex >= 0) {
            preferredKeyIndex = state.preferredKeyIndex;
        }
        if (typeof state.poolSignature === 'string') {
            poolSignature = state.poolSignature;
        }
        const hydrateMap = (target, rawObj, keyNumeric) => {
            target.clear();
            if (!rawObj || typeof rawObj !== 'object')
                return;
            for (const [k, v] of Object.entries(rawObj)) {
                const exp = Number(v || 0);
                if (exp > now) {
                    target.set((keyNumeric ? Number(k) : k), exp);
                }
            }
        };
        hydrateMap(unavailableModels, state.unavailableModels, false);
        hydrateMap(overloadedFallbackModels, state.overloadedFallbackModels, false);
        hydrateMap(pairCooldowns, state.pairCooldowns, false);
        hydrateMap(disabledKeyCooldowns, state.disabledKeyCooldowns, true);
    };
    if (initialState)
        loadState(initialState);
    const syncKeys = (keys = []) => {
        const sig = Array.isArray(keys) ? keys.join('\n') : '';
        if (sig !== poolSignature) {
            disabledKeyCooldowns.clear();
            pairCooldowns.clear();
            overloadedFallbackModels.clear();
            unavailableModels.clear();
            poolSignature = sig;
            if (Array.isArray(keys) && keys.length > 0 && preferredKeyIndex >= keys.length) {
                preferredKeyIndex = 0;
            }
            persist();
        }
    };
    const getSkippedModels = () => {
        const now = nowFn();
        const skipped = new Set();
        let changed = pruneMap(unavailableModels, now);
        changed = pruneMap(overloadedFallbackModels, now) || changed;
        for (const k of unavailableModels.keys())
            skipped.add(k);
        for (const k of overloadedFallbackModels.keys())
            skipped.add(k);
        if (changed)
            persist();
        return skipped;
    };
    const getCooldownPairs = () => {
        const now = nowFn();
        const changed = pruneMap(pairCooldowns, now);
        if (changed)
            persist();
        return new Set(pairCooldowns.keys());
    };
    const getDisabledKeySet = (keys = null) => {
        if (Array.isArray(keys))
            syncKeys(keys);
        const now = nowFn();
        const changed = pruneMap(disabledKeyCooldowns, now);
        if (changed)
            persist();
        return new Set(disabledKeyCooldowns.keys());
    };
    const markKeyDisabled = (idx) => {
        if (!Number.isInteger(idx) || idx < 0)
            return;
        disabledKeyCooldowns.set(idx, nowFn() + disabledKeyCooldownTtlMs);
        persist();
    };
    const clearKeyDisabled = (idx) => {
        if (!Number.isInteger(idx) || idx < 0)
            return;
        if (disabledKeyCooldowns.delete(idx)) {
            persist();
        }
    };
    const markPairCooldown = (model, idx) => {
        if (!model || !Number.isInteger(idx) || idx < 0)
            return;
        pairCooldowns.set(`${model}:${idx}`, nowFn() + keyQuotaCooldownTtlMs);
        persist();
    };
    const markModelUnavailable = (model) => {
        if (!model || model === DEFAULT_PRIMARY_TEXT_MODEL || model === 'gemini-3.1-flash-lite')
            return;
        unavailableModels.set(model, nowFn() + unavailableModelTtlMs);
        persist();
    };
    const markFallbackOverloaded = (model) => {
        if (!model || model === DEFAULT_PRIMARY_TEXT_MODEL || model === 'gemini-3.1-flash-lite')
            return;
        overloadedFallbackModels.set(model, nowFn() + overloadCooldownTtlMs);
        persist();
    };
    const markSuccess = (idx) => {
        let changed = false;
        if (Number.isInteger(idx) && idx >= 0) {
            if (disabledKeyCooldowns.delete(idx))
                changed = true;
            if (preferredKeyIndex !== idx) {
                preferredKeyIndex = idx;
                changed = true;
            }
        }
        if (changed)
            persist();
    };
    const setPreferredKeyIndex = (idx) => {
        if (!Number.isInteger(idx) || idx < 0)
            return;
        if (preferredKeyIndex !== idx) {
            preferredKeyIndex = idx;
            persist();
        }
    };
    const recordFailure = (step, err, remainingAttempts = [], requestDisabledKeys = null) => {
        if (!step)
            return;
        if (isModelUnavailableError(err)) {
            const hasNonVertexSameModel = remainingAttempts.some(a => a.model === step.model &&
                !isVertexExpressKey(a.apiKey) &&
                !(requestDisabledKeys && requestDisabledKeys.has(a.idx)));
            if (!isVertexExpressKey(step.apiKey) || !hasNonVertexSameModel) {
                markModelUnavailable(step.model);
            }
        }
        else if (isKeyAuthOrDisabledError(err)) {
            markKeyDisabled(step.idx);
            if (requestDisabledKeys)
                requestDisabledKeys.add(step.idx);
        }
        else if (step.isFallbackModel && isModelWideOverloadError(err)) {
            markFallbackOverloaded(step.model);
        }
        else if (!isModelWideOverloadError(err) && shouldRotateGeminiKey(err)) {
            markPairCooldown(step.model, step.idx);
        }
    };
    return {
        syncKeys,
        loadState,
        toJSON: serialize,
        getPreferredKeyIndex: () => preferredKeyIndex,
        setPreferredKeyIndex,
        getSkippedModels,
        getCooldownPairs,
        getDisabledKeySet,
        markKeyDisabled,
        clearKeyDisabled,
        markPairCooldown,
        markModelUnavailable,
        markFallbackOverloaded,
        markSuccess,
        recordFailure,
    };
}
/**
 * Proactive PILOT + ParetoBandit Cascade Planner.
 */
export function planProactiveModelCascade({ keys = [], workerOffset = 0, preferredKeyIndex = 0, primaryModel = DEFAULT_PRIMARY_TEXT_MODEL, fallbackModels, fallbackModel, skippedModels, cooldownPairs, disabledKeys, banditRouter = null, cscrRouter = null, enableStepRoleRouting = false, routingContext = null, qbatFeatures = null, taskQuery = '', round = 0, isFinalSynthesis = false, hasToolResults = false, promptChars = 0, toolCount = 0, threadRole = 'worker', quotaSummary = null, quotaToday = null, activeContents = [], traceSteps = [], toolDeclarations = [], } = {}) {
    let resolvedFallbacks;
    if (Array.isArray(fallbackModels)) {
        resolvedFallbacks = fallbackModels;
    }
    else if (typeof fallbackModel === 'string' && fallbackModel.trim()) {
        resolvedFallbacks = [fallbackModel.trim()];
    }
    else {
        resolvedFallbacks = DEFAULT_FALLBACK_TEXT_MODELS;
    }
    let selectedPrimary = primaryModel;
    let orderedFallbacks = resolvedFallbacks;
    let routingDecision = null;
    let stepRoleInfo = null;
    let cscrDecision = null;
    const useStepRole = Boolean(enableStepRoleRouting ||
        (cscrRouter && typeof cscrRouter.routeStep === 'function'));
    if (useStepRole) {
        stepRoleInfo = classifyRoundStepRole({
            round,
            activeContents,
            traceSteps,
            taskQuery,
            qbatFeatures,
            isFinalSynthesis,
            toolDeclarations,
            threadRole,
        });
        const quotaSnap = routingContext?.quotaSnapshot ||
            computeQuotaPressureSnapshot({ quotaSummary, quotaToday });
        const cscrInst = cscrRouter && typeof cscrRouter.routeStep === 'function'
            ? cscrRouter
            : createCscrRouter();
        cscrDecision = cscrInst.routeStep({
            primaryModel,
            fallbackModels: resolvedFallbacks,
            skippedModels,
            stepRoleInfo,
            round,
            activeContents,
            taskQuery,
            qbatFeatures,
            isFinalSynthesis,
            promptChars,
            toolCount: toolCount || (Array.isArray(toolDeclarations) ? toolDeclarations.length : 0),
            quotaPressure: quotaSnap.pressure,
            threadRole,
            toolDeclarations,
        });
    }
    if (banditRouter && typeof banditRouter.selectModelCascade === 'function') {
        routingDecision = banditRouter.selectModelCascade({
            primaryModel,
            fallbackModels: resolvedFallbacks,
            skippedModels,
            routingContext,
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
            stepRoleInfo,
            cscrDecision,
        });
        if (Array.isArray(routingDecision?.orderedModels) && routingDecision.orderedModels.length > 0) {
            selectedPrimary = routingDecision.orderedModels[0];
            orderedFallbacks = routingDecision.orderedModels.slice(1);
        }
    }
    else if (cscrDecision && Array.isArray(cscrDecision.orderedModels) && cscrDecision.orderedModels.length > 0) {
        const preferFrontier = Boolean(stepRoleInfo?.forceEscalate || stepRoleInfo?.recommendedTier === 'frontier');
        if (preferFrontier && cscrDecision.orderedModels.includes(primaryModel)) {
            selectedPrimary = primaryModel;
            orderedFallbacks = cscrDecision.orderedModels.filter((m) => m !== primaryModel);
        }
        else if (stepRoleInfo?.allowDowngrade) {
            selectedPrimary = cscrDecision.orderedModels[0];
            orderedFallbacks = cscrDecision.orderedModels.slice(1);
        }
        const orderedModels = [selectedPrimary, ...orderedFallbacks];
        const switchedFromPrimary = selectedPrimary !== primaryModel;
        routingDecision = {
            selectedModel: selectedPrimary,
            orderedModels,
            switchedFromPrimary,
            decisionReason: preferFrontier
                ? (stepRoleInfo?.forceEscalate ? 'router_r1_error_escalation' : `router_r1_${stepRoleInfo.stepRole}`)
                : `router_r1_cscr_${stepRoleInfo?.stepRole || 'adaptive'}`,
            hardnessScore: routingContext?.hardnessScore ?? 0.4,
            quotaPressure: routingContext?.quotaPressure ?? 0,
            effectiveDual: 0,
            stepRole: stepRoleInfo?.stepRole || null,
            cscrMargin: cscrDecision.margin,
        };
    }
    const attempts = buildTextModelAttemptSequence({
        keys,
        workerOffset,
        preferredKeyIndex,
        primaryModel: selectedPrimary,
        fallbackModels: orderedFallbacks,
        skippedModels,
        cooldownPairs,
        disabledKeys,
    });
    if ((routingDecision?.switchedFromPrimary || selectedPrimary !== primaryModel) && attempts.length > 0) {
        for (const a of attempts) {
            a.proactiveRouted = a.model === selectedPrimary;
            a.requestedPrimaryModel = primaryModel;
        }
    }
    return {
        selectedModel: selectedPrimary,
        requestedPrimaryModel: primaryModel,
        orderedModels: routingDecision?.orderedModels || [primaryModel, ...resolvedFallbacks],
        attempts,
        routingDecision,
        stepRole: stepRoleInfo?.stepRole || null,
        stepRoleInfo,
        cscrDecision,
    };
}
//# sourceMappingURL=gemini-cascade.js.map