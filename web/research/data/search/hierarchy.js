// Retrieval intent profiles and L1/L2/L3 hierarchy classification.
export const RETRIEVAL_INTENT_PROFILES = {
    search: { id: "search", chamferWeight: 1.15, outcomeWeights: null, facetWeights: null },
    tutor: { id: "tutor", chamferWeight: 1.15, outcomeWeights: { BOTTLENECK: 1.08, SPEED_DRILL: 1.04, CRUSHED: 0.98 }, facetWeights: { trap: 1.05, mastery: 1.04, pattern: 1.04 } },
    drill: { id: "drill", chamferWeight: 1.15, outcomeWeights: { BOTTLENECK: 1.08, SPEED_DRILL: 1.04, CRUSHED: 0.98 }, facetWeights: { trap: 1.08, problems: 1.06, pattern: 1.04 } },
    studio_remediate: { id: "studio_remediate", chamferWeight: 1.15, outcomeWeights: { BOTTLENECK: 1.12, SPEED_DRILL: 1.06, CRUSHED: 0.96 }, facetWeights: { trap: 1.10, pattern: 1.08, mastery: 1.05 } },
    studio_problems: { id: "studio_problems", chamferWeight: 1.15, outcomeWeights: { BOTTLENECK: 1.06, SPEED_DRILL: 1.08, CRUSHED: 0.98 }, facetWeights: { problems: 1.12, trap: 1.05, pattern: 1.04 } },
    studio_verify_ga: { id: "studio_verify_ga", chamferWeight: 1.10, outcomeWeights: null, facetWeights: { chapter: 1.08, concept: 1.05 } },
    synth_verify: { id: "synth_verify", chamferWeight: 1.12, outcomeWeights: null, facetWeights: { mastery: 1.06, concept: 1.05, pattern: 1.04 } },
};
export function resolveRetrievalIntentProfile(intent = "search") {
    const key = String(intent || "search").trim().toLowerCase();
    if (key === "side")
        return RETRIEVAL_INTENT_PROFILES.tutor;
    return Object.prototype.hasOwnProperty.call(RETRIEVAL_INTENT_PROFILES, key)
        ? RETRIEVAL_INTENT_PROFILES[key]
        : RETRIEVAL_INTENT_PROFILES.search;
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
    const l1CueWords = "(?:overview|summary|roadmap|basics?|fundamentals?|concepts?|mastery|strategy|approach|guide|syllabus|revision|weak\\s+areas?|framework|principles?)";
    const qForL1 = qLow
        .replace(new RegExp(`\\b(?:no|not|without|skip|bina)\\s+${l1CueWords}\\b`, "gi"), " ")
        .replace(new RegExp(`\\b${l1CueWords}\\s+(?:nahi|nhi|na|mat)\\b(?:\\s+(?:chahiye|chahie|do|batao|karna))?`, "gi"), " ");
    if (new RegExp(`\\b${l1CueWords}\\b`, "i").test(qForL1)) {
        l1Score += 2.0;
        reasons.push("broad_concept_cue");
    }
    else if (/\b(?:prelims?|mains|sbi\s+po|ibps\s+po|exam\s+pattern)\b/i.test(qForL1)) {
        l1Score += 1.0;
        reasons.push("broad_exam_tier_cue");
    }
    if (normIntent === "synth_verify") {
        l1Score += 1.2;
        reasons.push("intent_synth_verify");
    }
    const l2CueWords = "(?:examiner\\s+patterns?|patterns?|digest|recurring|common\\s+(?:mistakes?|traps?)|thought\\s+shifts?|compare|comparison|difference\\s+between|trends?)";
    const qForL2 = qLow
        .replace(new RegExp(`\\b(?:no|not|without|skip|bina)\\s+${l2CueWords}\\b`, "gi"), " ")
        .replace(new RegExp(`\\b${l2CueWords}\\s+(?:nahi|nhi|na|mat)\\b(?:\\s+(?:chahiye|chahie|do|batao|karna))?`, "gi"), " ");
    if (new RegExp(`\\b${l2CueWords}\\b`, "i").test(qForL2)) {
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
    const qForNums = qLow.replace(/\b(?:19|20)\d{2}\b/g, " ");
    if (/\d+(?:\.\d+)?%|\d+\s*:\s*\d+|\d+\/\d+|[=^]|\b\d{2,4}\b/.test(qForNums)) {
        l3Score += 1.5;
        reasons.push("numeric_or_year_token");
    }
    const l3CueWords = "(?:formula|shortcut|trick|trap|solve|calculate|compute|prove|step\\s+by\\s+step|why\\s+did|mistake|error|mock|circular)";
    const qForL3 = qLow
        .replace(new RegExp(`\\b(?:no|not|without|skip|bina)\\s+${l3CueWords}\\b`, "gi"), " ")
        .replace(new RegExp(`\\b${l3CueWords}\\s+(?:nahi|nhi|na|mat)\\b(?:\\s+(?:chahiye|chahie|do|batao|karna))?`, "gi"), " ");
    if (new RegExp(`\\b${l3CueWords}\\b`, "i").test(qForL3)) {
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
//# sourceMappingURL=hierarchy.js.map