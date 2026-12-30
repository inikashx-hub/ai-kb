/**
 * Pure-ESM Router-R1 (arXiv:2506.09033) & CSCR Cost-Aware Contrastive Routing (arXiv:2508.12491).
 */
import { DEFAULT_PILOT_ARMS, normalizeModelTierInfo, } from './pilot-bandit-router.js';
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
    'gemini-helium': [
        0.9, 0.91, 0.48, 0.42, 0.9, 0.56, 0.9, 0.88, 0.84, 0.68, 0.9, 0.34,
    ],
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
function clamp(v, min, max, fallback = min) {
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
    return clamp(d, -1, 1, 0);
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
    vec[7] = stepRole === STEP_ROLES.ERROR_RECOVERY ? 0.95 : clamp((diagnostics?.recentErrorRounds || 0) * 0.4, 0, 0.9, 0);
    vec[8] = clamp(Math.log1p(Math.max(0, Number(promptChars || 0)) / 3000) / Math.log1p(24), 0, 1, 0.15);
    vec[9] = clamp(Number(toolCount || 0) / 14, 0, 1, 0.15);
    const qbatHard = qbatFeatures?.valid
        ? (qbatFeatures.sigmaNearZero ? 0.95 : clamp(Number(qbatFeatures.ambiguityRatio || 0) / 5.5, 0, 1, 0.4))
        : /\b(compare|contrast|synthesize|contradict|root cause|trade-off)\b/i.test(qLower)
            ? 0.82
            : 0.3;
    vec[10] = qbatHard;
    vec[11] = clamp(Math.max(Number(quotaPressure || 0), stepRole === STEP_ROLES.TOOL_OUTPUT_PARSING || stepRole === STEP_ROLES.SCHEMA_REPAIR ? 0.78 : 0.15), 0, 1, 0.2);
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
                        : DEFAULT_MODEL_CONTRASTIVE_PROTOTYPES['gemini-helium']);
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
                const nv = Number(v);
                roleDistribution[k] = Number.isFinite(nv) ? Math.max(0, Math.trunc(nv)) : 0;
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
                        reward: clamp(ex.reward, 0, 1, 0.5),
                        ok: Boolean(ex.ok),
                        atMs: Number.isFinite(Number(ex.atMs)) ? Math.max(0, Number(ex.atMs)) : 0,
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
                        : DEFAULT_MODEL_CONTRASTIVE_PROTOTYPES['gemini-helium']);
            prototypes.set(model, l2Normalize(base));
        }
        return prototypes.get(model);
    };
    /**
     * Microsecond Cost-Aware Contrastive k-NN Routing.
     */
    const routeStep = ({ primaryModel = 'gemini-helium', fallbackModels = [], skippedModels = null, stepRoleInfo = null, round = 0, activeContents = [], taskQuery = '', qbatFeatures = null, isFinalSynthesis = false, promptChars = 0, toolCount = 0, quotaPressure = 0, threadRole = 'worker', toolDeclarations = [], } = {}) => {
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
        const safeQuota = Number.isFinite(Number(quotaPressure)) ? clamp(quotaPressure, 0, 1, 0) : 0;
        const effCostWeight = cfg.costPenaltyWeight *
            (1 + safeQuota * 1.15 + (roleMeta.allowDowngrade ? 0.35 : -0.5));
        const safeTemp = Number.isFinite(Number(cfg.contrastiveTemp)) ? Math.max(0.05, Number(cfg.contrastiveTemp)) : 0.25;
        const scored = candidates.map(model => {
            const info = normalizeModelTierInfo(model, armCatalog);
            const proto = getOrInitPrototype(model);
            const protoSim = cosineSimilarity(zPrompt, proto);
            let knnWeightSum = 0;
            let knnRewardSum = 0;
            for (const n of neighborList) {
                if (n.model !== model || n.sim <= 0.25)
                    continue;
                const w = Math.exp(n.sim / safeTemp);
                knnWeightSum += w;
                knnRewardSum += w * (n.ok ? n.reward : -0.6);
            }
            const knnTerm = knnWeightSum > 0 ? clamp(knnRewardSum / knnWeightSum, -0.6, 1.0, 0) : 0;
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
        const latScore = clamp(1 - Math.max(0, Number(latencyMs || 0)) / 14000, 0.1, 1.0, 0.7);
        const reward = typeof qualityScore === 'number' && Number.isFinite(qualityScore)
            ? clamp(qualityScore, 0, 1, ok ? 0.8 : 0)
            : ok
                ? clamp(0.65 + 0.35 * latScore, 0.3, 1.0, 0.8)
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
//# sourceMappingURL=router-r1-cscr.js.map