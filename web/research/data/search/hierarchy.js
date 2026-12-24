// Retrieval intent profiles and L1/L2/L3 hierarchy classification.
export const RETRIEVAL_INTENT_PROFILES = {
    search: {
        id: "search",
        chamferWeight: 1.15,
        outcomeWeights: null,
        facetWeights: null,
    },
    tutor: {
        id: "tutor",
        chamferWeight: 1.15,
        outcomeWeights: { BOTTLENECK: 1.08, SPEED_DRILL: 1.04, CRUSHED: 0.98 },
        facetWeights: { trap: 1.05, mastery: 1.04, pattern: 1.04 },
    },
    drill: {
        id: "drill",
        chamferWeight: 1.15,
        outcomeWeights: { BOTTLENECK: 1.08, SPEED_DRILL: 1.04, CRUSHED: 0.98 },
        facetWeights: { trap: 1.08, problems: 1.06, pattern: 1.04 },
    },
    studio_remediate: {
        id: "studio_remediate",
        chamferWeight: 1.15,
        outcomeWeights: { BOTTLENECK: 1.12, SPEED_DRILL: 1.06, CRUSHED: 0.96 },
        facetWeights: { trap: 1.10, pattern: 1.08, mastery: 1.05 },
    },
    studio_problems: {
        id: "studio_problems",
        chamferWeight: 1.15,
        outcomeWeights: { BOTTLENECK: 1.06, SPEED_DRILL: 1.08, CRUSHED: 0.98 },
        facetWeights: { problems: 1.12, trap: 1.05, pattern: 1.04 },
    },
    studio_verify_ga: {
        id: "studio_verify_ga",
        chamferWeight: 1.10,
        outcomeWeights: null,
        facetWeights: { chapter: 1.08, concept: 1.05 },
    },
    synth_verify: {
        id: "synth_verify",
        chamferWeight: 1.12,
        outcomeWeights: null,
        facetWeights: { mastery: 1.06, concept: 1.05, pattern: 1.04 },
    },
};
export function resolveRetrievalIntentProfile(intent = "search") {
    const key = String(intent || "search").trim().toLowerCase();
    if (key === "side")
        return RETRIEVAL_INTENT_PROFILES.tutor;
    return RETRIEVAL_INTENT_PROFILES[key] || RETRIEVAL_INTENT_PROFILES.search;
}
export function inferItemHierarchyProfile(itemOrCand = {}) {
    const cand = itemOrCand && typeof itemOrCand === "object" ? itemOrCand : {};
    const it = cand.it && typeof cand.it === "object" ? cand.it : cand;
    const rawDocType = String(it.doc_type || cand.docType || "").trim().toLowerCase();
    const kind = String(it.kind || "").trim().toLowerCase();
    const title = String(it.title || "").trim().toLowerCase();
    const docId = String(it.doc_id || "").trim().toLowerCase();
    let docType = rawDocType;
    if (!docType) {
        if (it.is_topic_mastery || (kind === "topic_rollup" && !it.is_l2_digest && (/\bl1\b|mastery/i.test(title) || docId.includes("topic-mastery")))) {
            docType = "topic_mastery";
        }
        else if (kind === "core") {
            docType = "core";
        }
        else if (it.is_l2_digest || kind === "distilled" || (kind === "topic_rollup" && (/\bl2\b|digest/i.test(title) || !docId.includes("topic-mastery")))) {
            docType = "l2_digest";
        }
        else if (it.is_kb_pattern) {
            docType = "kb_pattern";
        }
        else if (kind === "semantic") {
            docType = "cluster";
        }
        else if (it.is_compendium || docId.startsWith("kb/")) {
            docType = "compendium";
        }
        else {
            docType = "study_part";
        }
    }
    let granularity = String(it.granularity || cand.granularity || "").trim().toUpperCase();
    if (granularity !== "L1" && granularity !== "L2" && granularity !== "L3") {
        if (docType === "topic_mastery" || docType === "core")
            granularity = "L1";
        else if (docType === "l2_digest" || docType === "kb_pattern" || docType === "cluster")
            granularity = "L2";
        else
            granularity = "L3";
    }
    const rawOut = String(cand.outcome || it.outcome || "").trim().toUpperCase();
    const outcome = (rawOut === "BOTTLENECK" || rawOut === "SPEED_DRILL" || rawOut === "CRUSHED") ? rawOut : "NONE";
    const rawArch = (Array.isArray(cand.archetypes) && cand.archetypes[0]) ||
        (Array.isArray(it.archetypes) && it.archetypes[0]) ||
        (Array.isArray(it.subtypes) && it.subtypes[0]) ||
        cand.bestFacet ||
        "general";
    const archetype = String(rawArch || "general")
        .trim()
        .toLowerCase()
        .replace(/\s+/g, "_")
        .slice(0, 40) || "general";
    return {
        docType,
        granularity,
        outcome,
        archetype,
        colorKey: `${docType}::${outcome}::${archetype}`,
    };
}
export function classifyQueryGranularityIntent(query = "", intent = "search") {
    const q = String(query || "").trim();
    const qLow = q.toLowerCase();
    const normIntent = String(intent || "search").trim().toLowerCase();
    const reasons = [];
    if (!q && normIntent === "search") {
        return {
            level: "balanced",
            confidence: 0,
            weights: { L1: 1.0, L2: 1.0, L3: 1.0 },
            reasons: [],
        };
    }
    let l1Score = 0;
    let l2Score = 0;
    let l3Score = 0;
    if (/\b(?:overview|summary|roadmap|basics?|fundamentals?|concepts?|mastery|strategy|approach|guide|syllabus|revision|weak\s+areas?|framework|principles?)\b/i.test(qLow)) {
        l1Score += 2.0;
        reasons.push("broad_concept_cue");
    }
    if (normIntent === "synth_verify") {
        l1Score += 1.2;
        reasons.push("intent_synth_verify");
    }
    if (/\b(?:examiner\s+patterns?|patterns?|digest|recurring|common\s+(?:mistakes?|traps?)|thought\s+shifts?|compare|comparison|difference\s+between|trends?)\b/i.test(qLow)) {
        l2Score += 2.0;
        reasons.push("pattern_digest_cue");
    }
    if (normIntent === "studio_remediate") {
        l2Score += 1.0;
        reasons.push("intent_remediate");
    }
    if (/\bq\s*#?\s*\d+\b/i.test(qLow)) {
        l3Score += 2.5;
        reasons.push("exact_question_ref");
    }
    if (/\d+(?:\.\d+)?%|\d+\s*:\s*\d+|\d+\/\d+|[=^]|\b\d{2,4}\b/.test(qLow)) {
        l3Score += 1.5;
        reasons.push("numeric_or_year_token");
    }
    if (/\b(?:formula|shortcut|trick|trap|solve|calculate|compute|prove|step\s+by\s+step|why\s+did|mistake|error|mock|circular)\b/i.test(qLow)) {
        l3Score += 1.6;
        reasons.push("granular_formula_or_trap_cue");
    }
    if (normIntent === "drill" || normIntent === "studio_problems") {
        l3Score += 1.2;
        reasons.push(`intent_${normIntent}`);
    }
    const wordCount = qLow ? qLow.split(/\s+/).filter(Boolean).length : 0;
    if (wordCount >= 1 && wordCount <= 3 && l3Score === 0 && l2Score === 0) {
        l1Score += 1.0;
        reasons.push("short_topic_query");
    }
    let level = "balanced";
    let confidence = 0;
    const maxSc = Math.max(l1Score, l2Score, l3Score);
    const sorted = [l1Score, l2Score, l3Score].sort((a, b) => b - a);
    const margin = sorted[0] - sorted[1];
    if (maxSc >= 1.0 && margin >= 0.5) {
        if (l1Score === maxSc)
            level = "L1";
        else if (l2Score === maxSc)
            level = "L2";
        else
            level = "L3";
        confidence = Number(Math.min(1, 0.35 + margin * 0.28).toFixed(3));
    }
    const weights = { L1: 1.0, L2: 1.0, L3: 1.0 };
    if (level === "L1") {
        weights.L1 = Number((1 + 0.11 * confidence).toFixed(4));
        weights.L2 = Number((1 + 0.03 * confidence).toFixed(4));
        weights.L3 = Number((1 - 0.06 * confidence).toFixed(4));
    }
    else if (level === "L2") {
        weights.L1 = Number((1 + 0.02 * confidence).toFixed(4));
        weights.L2 = Number((1 + 0.11 * confidence).toFixed(4));
        weights.L3 = Number((1 - 0.04 * confidence).toFixed(4));
    }
    else if (level === "L3") {
        weights.L1 = Number((1 - 0.06 * confidence).toFixed(4));
        weights.L2 = Number((1 + 0.01 * confidence).toFixed(4));
        weights.L3 = Number((1 + 0.10 * confidence).toFixed(4));
    }
    return { level, confidence, weights, reasons };
}
/**
 * Entropy-gated multi-granularity prior over L1/L2/L3 (UMG-RAG, arXiv:2606.13550):
 * Measures normalized Shannon entropy across active granularity levels using top-3 squared
 * evidence mass per level. High entropy (uncertain/tied evidence) defers cleanly to the
 * static query granularity intent; low entropy (peaked evidence in one level) raises the
 * gate to reinforce empirical granularity evidence rather than blindly penalizing it.
 */
export function computeEntropyGatedGranularityPrior(basePrior, candidates = [], opts = {}) {
    const baseWeights = {
        L1: Number(basePrior?.weights?.L1 ?? 1.0) || 1.0,
        L2: Number(basePrior?.weights?.L2 ?? 1.0) || 1.0,
        L3: Number(basePrior?.weights?.L3 ?? 1.0) || 1.0,
    };
    const reasons = Array.isArray(basePrior?.reasons) ? [...basePrior.reasons] : [];
    const baseLevel = String(basePrior?.level || "balanced");
    if (opts.enabled !== false && !opts.overrideExplicitIntent && baseLevel !== "balanced") {
        return {
            level: baseLevel,
            confidence: Number(basePrior?.confidence || 0),
            weights: { ...baseWeights },
            reasons,
            entropyGated: false,
            entropy: 0,
            gate: 0,
            dominantLevel: baseLevel === "L1" || baseLevel === "L2" || baseLevel === "L3" ? baseLevel : "balanced",
            massByLevel: { L1: 0, L2: 0, L3: 0 },
            baseWeights,
        };
    }
    const levels = ["L1", "L2", "L3"];
    const maxTopPerLevel = Math.max(1, Math.min(8, Math.floor(Number(opts.maxTopPerLevel ?? 3))));
    const maxGate = Math.max(0, Math.min(1.0, Number(opts.maxGate ?? 0.85)));
    const minGate = Math.max(0, Math.min(0.5, Number(opts.minGate ?? 0.08)));
    const boostRadius = Math.max(0.02, Math.min(0.3, Number(opts.boostRadius ?? 0.14)));
    const minDominantHits = Math.max(1, Math.floor(Number(opts.minDominantHits ?? 2)));
    const scoresByLevel = { L1: [], L2: [], L3: [] };
    if (Array.isArray(candidates)) {
        for (const c of candidates) {
            if (!c)
                continue;
            const g = c.granularity === "L1" || c.granularity === "L2" || c.granularity === "L3"
                ? c.granularity
                : inferItemHierarchyProfile(c).granularity;
            if (g !== "L1" && g !== "L2" && g !== "L3")
                continue;
            const s = Number(c.score ?? 0);
            if (Number.isFinite(s) && s > 0) {
                scoresByLevel[g].push(s);
            }
        }
    }
    const rawEnergy = { L1: 0, L2: 0, L3: 0 };
    let totalEnergy = 0;
    let activeCount = 0;
    for (const lvl of levels) {
        const arr = scoresByLevel[lvl];
        if (!arr.length)
            continue;
        arr.sort((a, b) => b - a);
        let e = 0;
        const limit = Math.min(maxTopPerLevel, arr.length);
        for (let i = 0; i < limit; i++) {
            e += arr[i] * arr[i];
        }
        if (e > 0) {
            rawEnergy[lvl] = e;
            totalEnergy += e;
            activeCount++;
        }
    }
    const massByLevel = {
        L1: totalEnergy > 0 ? Number((rawEnergy.L1 / totalEnergy).toFixed(4)) : 0,
        L2: totalEnergy > 0 ? Number((rawEnergy.L2 / totalEnergy).toFixed(4)) : 0,
        L3: totalEnergy > 0 ? Number((rawEnergy.L3 / totalEnergy).toFixed(4)) : 0,
    };
    if (opts.enabled === false || !Array.isArray(candidates) || candidates.length < 3 || activeCount < 2 || totalEnergy <= 0) {
        return {
            level: basePrior?.level || "balanced",
            confidence: Number(basePrior?.confidence || 0),
            weights: { ...baseWeights },
            reasons,
            entropyGated: false,
            entropy: activeCount >= 2 ? 1 : 0,
            gate: 0,
            dominantLevel: activeCount === 1
                ? (rawEnergy.L1 > 0 ? "L1" : rawEnergy.L2 > 0 ? "L2" : "L3")
                : "balanced",
            massByLevel,
            baseWeights,
        };
    }
    let shannon = 0;
    for (const lvl of levels) {
        const p = rawEnergy[lvl] / totalEnergy;
        if (p > 1e-12) {
            shannon -= p * Math.log(p);
        }
    }
    const maxEntropy = Math.log(activeCount);
    const entropy = maxEntropy > 0 ? Math.max(0, Math.min(1, shannon / maxEntropy)) : 1;
    const rawGate = Math.max(0, 1 - entropy);
    const effGate = rawGate >= minGate ? Math.min(maxGate, rawGate) : 0;
    const uniformP = 1 / activeCount;
    let dominantLevel = "balanced";
    let bestP = 0;
    for (const lvl of levels) {
        const p = rawEnergy[lvl] / totalEnergy;
        if (p > bestP) {
            bestP = p;
            if (p - uniformP >= 0.08)
                dominantLevel = lvl;
        }
    }
    const insufficientDominantSupport = dominantLevel !== "balanced" && scoresByLevel[dominantLevel].length < minDominantHits;
    if (effGate <= 0 || insufficientDominantSupport) {
        return {
            level: basePrior?.level || "balanced",
            confidence: Number(basePrior?.confidence || 0),
            weights: { ...baseWeights },
            reasons,
            entropyGated: false,
            entropy: Number(entropy.toFixed(4)),
            gate: 0,
            dominantLevel,
            massByLevel,
            baseWeights,
        };
    }
    const denom = Math.max(0.25, 1 - uniformP);
    const weights = { ...baseWeights };
    for (const lvl of levels) {
        if (rawEnergy[lvl] <= 0) {
            weights[lvl] = Number(((1 - effGate) * baseWeights[lvl] + effGate * 1.0).toFixed(4));
        }
        else {
            const p = rawEnergy[lvl] / totalEnergy;
            const empOffset = Math.max(-1, Math.min(1, (p - uniformP) / denom));
            const empW = 1.0 + boostRadius * empOffset;
            weights[lvl] = Number(((1 - effGate) * baseWeights[lvl] + effGate * empW).toFixed(4));
        }
    }
    if (dominantLevel !== "balanced") {
        reasons.push(`entropy_gated_${dominantLevel}`);
    }
    else {
        reasons.push("entropy_gated");
    }
    return {
        level: dominantLevel !== "balanced" ? dominantLevel : (basePrior?.level || "balanced"),
        confidence: Number(Math.max(Number(basePrior?.confidence || 0), effGate).toFixed(3)),
        weights,
        reasons,
        entropyGated: true,
        entropy: Number(entropy.toFixed(4)),
        gate: Number(effGate.toFixed(4)),
        dominantLevel,
        massByLevel,
        baseWeights,
    };
}
//# sourceMappingURL=hierarchy.js.map