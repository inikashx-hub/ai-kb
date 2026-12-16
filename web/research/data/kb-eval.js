/**
 * Pure runtime-agnostic Knowledge Base Evaluation Helpers.
 * Computes recall@k, MRR, and grounded citation coverage over retrieval runs.
 */
export function evaluateRetrievalHitRate(expectedIds = [], retrievedIds = [], k = 5) {
    const expected = new Set((Array.isArray(expectedIds) ? expectedIds : []).map(String).filter(Boolean));
    if (!expected.size) {
        return { recallAtK: 1, mrr: 1, matchedCount: 0, expectedCount: 0 };
    }
    const top = (Array.isArray(retrievedIds) ? retrievedIds : []).slice(0, Math.max(1, Number(k) || 5)).map(String);
    let matchedCount = 0;
    let firstRank = 0;
    for (let i = 0; i < top.length; i += 1) {
        if (expected.has(top[i])) {
            matchedCount += 1;
            if (!firstRank)
                firstRank = i + 1;
        }
    }
    return {
        recallAtK: Number((matchedCount / expected.size).toFixed(4)),
        mrr: firstRank ? Number((1 / firstRank).toFixed(4)) : 0,
        matchedCount,
        expectedCount: expected.size,
    };
}
export function scoreGroundedAnswerCoverage({ answerText = '', sourceSnippets = [], minOverlapRatio = 0.25, } = {}) {
    const words = (s) => new Set(String(s || '')
        .toLowerCase()
        .split(/[^a-z0-9]+/)
        .filter(w => w.length >= 4));
    const ansWords = words(answerText);
    if (!ansWords.size) {
        return { grounded: false, overlapRatio: 0, matchedTerms: 0 };
    }
    const srcWords = new Set();
    for (const snip of Array.isArray(sourceSnippets) ? sourceSnippets : []) {
        for (const w of words(snip))
            srcWords.add(w);
    }
    let matchedTerms = 0;
    for (const w of ansWords) {
        if (srcWords.has(w))
            matchedTerms += 1;
    }
    const overlapRatio = Number((matchedTerms / ansWords.size).toFixed(4));
    return {
        grounded: overlapRatio >= Number(minOverlapRatio || 0.25),
        overlapRatio,
        matchedTerms,
    };
}
//# sourceMappingURL=kb-eval.js.map