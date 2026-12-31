// Vector math, RaBitQ binary sign packing, Int8 slab decoding, date/subject/outcome/policy predicates & PCA tree pruning.
import { normalizeKbPolicyContext, evaluateKbItemPolicy } from "../../security/security-core.js";
import { normalizeCurriculumPredicates, matchesCurriculumPredicates, } from "./curriculum.js";
export const FDE_FACET_BUCKETS = ["concept", "trap", "problems"];
export function normalizeFdeFacetGroup(facet = "") {
    const low = String(facet || "").trim().toLowerCase();
    if (low === "trap" || low === "mistake" || low === "mistakes" || low === "weak" || low === "shift" || low === "bottleneck") {
        return "trap";
    }
    if (low === "problems" || low === "problem" || low === "question" || low === "questions" || low === "drill" || low === "example") {
        return "problems";
    }
    return "concept";
}
export function dotFloat(a, b) {
    if (!a || !b || a.length !== b.length)
        return 0;
    let s = 0;
    for (let i = 0; i < a.length; i++)
        s += a[i] * b[i];
    return s;
}
export function centerNormalizeVec(vec, meanVec = null, topPcs = null) {
    const n = vec?.length || 0;
    if (!n)
        return new Float32Array(0);
    const out = new Float32Array(n);
    const canCenter = Boolean(!vec._meanCentered &&
        meanVec &&
        meanVec.length === n);
    const validPcs = !vec._abttApplied && Array.isArray(topPcs)
        ? topPcs.filter(p => p && p.length === n)
        : [];
    let centeredFlag = Boolean(vec._meanCentered);
    if (canCenter) {
        for (let i = 0; i < n; i++) {
            const v = Number(vec[i]);
            const m = Number(meanVec[i]);
            out[i] = (Number.isFinite(v) ? v : 0) - (Number.isFinite(m) ? m : 0);
        }
        centeredFlag = true;
    }
    else {
        for (let i = 0; i < n; i++) {
            const v = Number(vec[i]);
            out[i] = Number.isFinite(v) ? v : 0;
        }
    }
    // All-but-the-Top (arXiv:1702.01417): remove projections onto top-k principal components
    let abttFlag = Boolean(vec._abttApplied);
    if (validPcs.length > 0) {
        const work = new Float32Array(out);
        for (const pc of validPcs) {
            let proj = 0;
            let pcNormSq = 0;
            for (let i = 0; i < n; i++) {
                const pv = Number(pc[i]);
                const cleanP = Number.isFinite(pv) ? pv : 0;
                proj += work[i] * cleanP;
                pcNormSq += cleanP * cleanP;
            }
            if (pcNormSq <= 1e-12)
                continue;
            const scale = proj / pcNormSq;
            for (let i = 0; i < n; i++) {
                const pv = Number(pc[i]);
                work[i] -= scale * (Number.isFinite(pv) ? pv : 0);
            }
        }
        let workNormSq = 0;
        for (let i = 0; i < n; i++)
            workNormSq += work[i] * work[i];
        if (workNormSq > 1e-12) {
            out.set(work);
            abttFlag = true;
        }
    }
    let normSq = 0;
    for (let i = 0; i < n; i++)
        normSq += out[i] * out[i];
    if (normSq > 1e-16) {
        const inv = 1.0 / Math.sqrt(normSq);
        for (let i = 0; i < n; i++)
            out[i] *= inv;
        if (centeredFlag)
            out._meanCentered = true;
        if (abttFlag)
            out._abttApplied = true;
        return out;
    }
    // Fallback when centering zeroes out the vector: normalize original input
    let rawNormSq = 0;
    for (let i = 0; i < n; i++) {
        const v = Number(vec[i]);
        const clean = Number.isFinite(v) ? v : 0;
        out[i] = clean;
        rawNormSq += clean * clean;
    }
    const rawNorm = Math.sqrt(rawNormSq) || 1.0;
    for (let i = 0; i < n; i++)
        out[i] /= rawNorm;
    if (vec._meanCentered)
        out._meanCentered = true;
    if (vec._abttApplied)
        out._abttApplied = true;
    return out;
}
export function centerQueryVecs(queryVecs, meanVec = null, topPcs = null) {
    if (!Array.isArray(queryVecs) || !queryVecs.length)
        return [];
    return queryVecs
        .filter(v => v && v.length > 0)
        .map(v => centerNormalizeVec(v, meanVec, topPcs));
}
export function projectQueryVecRae(vec, raeProj = null) {
    if (!vec || !vec.length)
        return new Float32Array(0);
    if (!raeProj || !Array.isArray(raeProj.components) || !raeProj.components.length) {
        return centerNormalizeVec(vec, null);
    }
    const inDim = Number(raeProj.in_dim || raeProj.components.length || vec.length);
    const outDim = Number(raeProj.out_dim || raeProj.components[0]?.length || inDim);
    if (vec.length !== inDim) {
        return centerNormalizeVec(vec, null);
    }
    let vNormSq = 0;
    for (let i = 0; i < inDim; i++) {
        const val = Number(vec[i]);
        if (Number.isFinite(val))
            vNormSq += val * val;
    }
    const vNorm = Math.sqrt(vNormSq) || 1.0;
    const mean = Array.isArray(raeProj.mean) && raeProj.mean.length === inDim ? raeProj.mean : null;
    const xc = new Float64Array(inDim);
    for (let i = 0; i < inDim; i++) {
        const val = Number(vec[i]);
        const clean = Number.isFinite(val) ? val / vNorm : 0;
        xc[i] = mean ? clean - (Number(mean[i]) || 0) : clean;
    }
    const proj = new Float32Array(outDim);
    let pNormSq = 0;
    for (let d = 0; d < outDim; d++) {
        let acc = 0;
        for (let i = 0; i < inDim; i++) {
            acc += xc[i] * (Number(raeProj.components[i]?.[d]) || 0);
        }
        proj[d] = acc;
        pNormSq += acc * acc;
    }
    const pNorm = Math.sqrt(pNormSq) || 1.0;
    for (let d = 0; d < outDim; d++)
        proj[d] /= pNorm;
    proj._meanCentered = true;
    return proj;
}
function resolveFeedbackBestUnitVec(item, qUnit) {
    if (!item)
        return null;
    const dim = qUnit.length;
    const extractRaw = (v) => {
        const arr = v && typeof v === "object" && "d" in v ? v.d : v;
        if (!arr || arr.length !== dim)
            return null;
        let nSq = 0;
        const u = new Float32Array(dim);
        for (let i = 0; i < dim; i++) {
            const val = Number(arr[i]);
            const clean = Number.isFinite(val) ? val : 0;
            u[i] = clean;
            nSq += clean * clean;
        }
        if (nSq <= 1e-12)
            return null;
        const inv = 1 / Math.sqrt(nSq);
        for (let i = 0; i < dim; i++)
            u[i] *= inv;
        return u;
    };
    if (typeof item === "object" && ("docVecs" in item || "vec" in item)) {
        const rawW = Number(item.weight);
        const weight = Number.isFinite(rawW) && rawW > 0 ? rawW : 1.0;
        if (Array.isArray(item.docVecs)) {
            let bestU = null;
            let bestCos = -Infinity;
            for (const dv of item.docVecs) {
                const u = extractRaw(dv);
                if (!u)
                    continue;
                const c = dotFloat(qUnit, u);
                if (c > bestCos) {
                    bestCos = c;
                    bestU = u;
                }
            }
            return bestU ? { unitVec: bestU, cos: bestCos, weight } : null;
        }
        const u = extractRaw(item.vec);
        return u ? { unitVec: u, cos: dotFloat(qUnit, u), weight } : null;
    }
    const u = extractRaw(item);
    return u ? { unitVec: u, cos: dotFloat(qUnit, u), weight: 1.0 } : null;
}
/**
 * Training-free Vector PRF / Rocchio Query Shift (arXiv:2504.01448, arXiv:2503.14887):
 * Combines the unit query vector q with the relevance-weighted centroid of best-aligned
 * feedback vectors (and optional negative vectors) while guarding against topic drift
 * when fewer than `minFeedbackVecs` exceed `minFeedbackCos`.
 */
export function computeVectorRocchioShift(queryVec, feedback = [], opts = {}) {
    const qUnit = centerNormalizeVec(queryVec, null);
    const dim = qUnit.length;
    let qNormSq = 0;
    for (let i = 0; i < dim; i++)
        qNormSq += qUnit[i] * qUnit[i];
    if (!dim || qNormSq <= 1e-12) {
        return { shifted: false, vec: qUnit, usedCount: 0, negUsedCount: 0, meanFeedbackCos: 0, deltaCos: 1 };
    }
    const alpha = Math.max(0.1, Math.min(0.95, Number(opts.alpha ?? 0.75)));
    const beta = Math.max(0, Math.min(0.9, Number(opts.beta ?? 0.25)));
    const gamma = Math.max(0, Math.min(0.4, Number(opts.gamma ?? 0.1)));
    const minFeedbackVecs = Math.max(1, Math.floor(Number(opts.minFeedbackVecs ?? 2)));
    const minFeedbackCos = Math.max(0, Math.min(0.95, Number(opts.minFeedbackCos ?? 0.25)));
    const maxFeedback = Math.max(1, Math.min(16, Math.floor(Number(opts.maxFeedback ?? 5))));
    if (beta <= 0 || !Array.isArray(feedback) || !feedback.length) {
        return { shifted: false, vec: qUnit, usedCount: 0, negUsedCount: 0, meanFeedbackCos: 0, deltaCos: 1 };
    }
    const positives = [];
    for (const item of feedback) {
        const resolved = resolveFeedbackBestUnitVec(item, qUnit);
        if (resolved && resolved.cos >= minFeedbackCos) {
            positives.push(resolved);
        }
    }
    if (positives.length < minFeedbackVecs) {
        return { shifted: false, vec: qUnit, usedCount: 0, negUsedCount: 0, meanFeedbackCos: 0, deltaCos: 1 };
    }
    positives.sort((a, b) => b.weight * b.cos - a.weight * a.cos);
    const pickedPos = positives.slice(0, maxFeedback);
    const posAcc = new Float64Array(dim);
    let posCosSum = 0;
    for (const p of pickedPos) {
        const w = p.weight;
        posCosSum += p.cos;
        for (let i = 0; i < dim; i++)
            posAcc[i] += w * p.unitVec[i];
    }
    let posNormSq = 0;
    for (let i = 0; i < dim; i++)
        posNormSq += posAcc[i] * posAcc[i];
    if (posNormSq <= 1e-12) {
        return { shifted: false, vec: qUnit, usedCount: 0, negUsedCount: 0, meanFeedbackCos: 0, deltaCos: 1 };
    }
    const posInv = 1 / Math.sqrt(posNormSq);
    const negAcc = new Float64Array(dim);
    let negUsedCount = 0;
    let negInv = 0;
    if (gamma > 0 && Array.isArray(opts.negativeVecs) && opts.negativeVecs.length) {
        for (const item of opts.negativeVecs) {
            const resolved = resolveFeedbackBestUnitVec(item, qUnit);
            if (!resolved)
                continue;
            negUsedCount++;
            for (let i = 0; i < dim; i++)
                negAcc[i] += resolved.weight * resolved.unitVec[i];
        }
        if (negUsedCount > 0) {
            let negNormSq = 0;
            for (let i = 0; i < dim; i++)
                negNormSq += negAcc[i] * negAcc[i];
            if (negNormSq > 1e-12)
                negInv = 1 / Math.sqrt(negNormSq);
            else
                negUsedCount = 0;
        }
    }
    const shiftedRaw = new Float64Array(dim);
    let shiftedNormSq = 0;
    for (let i = 0; i < dim; i++) {
        const val = alpha * qUnit[i] + beta * (posAcc[i] * posInv) - (negInv > 0 ? gamma * (negAcc[i] * negInv) : 0);
        shiftedRaw[i] = val;
        shiftedNormSq += val * val;
    }
    if (shiftedNormSq <= 1e-12) {
        return { shifted: false, vec: qUnit, usedCount: 0, negUsedCount: 0, meanFeedbackCos: 0, deltaCos: 1 };
    }
    const outVec = new Float32Array(dim);
    const shiftedInv = 1 / Math.sqrt(shiftedNormSq);
    for (let i = 0; i < dim; i++)
        outVec[i] = shiftedRaw[i] * shiftedInv;
    if (queryVec?._meanCentered)
        outVec._meanCentered = true;
    return {
        shifted: true,
        vec: outVec,
        usedCount: pickedPos.length,
        negUsedCount,
        meanFeedbackCos: Number((posCosSum / pickedPos.length).toFixed(4)),
        deltaCos: Number(dotFloat(qUnit, outVec).toFixed(4)),
    };
}
export function ballCarving(vecs, cosThresh = 0.85, weights = null, signs = null) {
    const kept = [];
    const hasWeights = Array.isArray(weights) && weights.length === vecs.length;
    const hasSigns = Array.isArray(signs) && signs.length === vecs.length;
    const keptWeights = [];
    const keptSigns = [];
    for (let i = 0; i < vecs.length; i++) {
        const v = vecs[i];
        if (!kept.some(k => dotFloat(k, v) >= cosThresh)) {
            kept.push(v);
            if (hasWeights)
                keptWeights.push(Number(weights[i]) || 1.0);
            if (hasSigns)
                keptSigns.push(Number(signs[i]) < 0 ? -1 : 1);
        }
    }
    if (hasWeights && keptWeights.length === kept.length && keptWeights.length > 0) {
        const meanW = keptWeights.reduce((a, b) => a + b, 0) / keptWeights.length;
        const normW = keptWeights.map(w => Number((w / (meanW || 1)).toFixed(4)));
        Object.defineProperty(kept, "clauseWeights", {
            value: normW,
            configurable: true,
        });
    }
    if (hasSigns && keptSigns.length === kept.length && keptSigns.length > 0) {
        Object.defineProperty(kept, "clauseSigns", {
            value: keptSigns,
            configurable: true,
        });
    }
    return kept;
}
export const DEFAULT_FACET_SALIENCE_WEIGHTS = {
    trap: 1.45,
    mistake: 1.45,
    mistakes: 1.45,
    weak: 1.42,
    shift: 1.40,
    bottleneck: 1.42,
    mastery: 1.40,
    problems: 1.32,
    problem: 1.32,
    question: 1.30,
    questions: 1.30,
    drill: 1.28,
    pattern: 1.28,
    chapter: 1.22,
    concept: 1.00,
};
const FACET_PRIORITY_RANK = {
    trap: 6,
    mastery: 5,
    problems: 4,
    pattern: 3,
    chapter: 2,
    concept: 1,
};
/**
 * Salience-weighted multi-vector chapter/chunk compression & near-duplicate merging
 * (Multi-Vector Index Compression in Any Modality, SIGIR 2026).
 */
export function mergeSalienceWeightedVectors(vecs = [], opts = {}) {
    const { maxVecs = 16, mergeCosThresh = 0.88, facetWeights = DEFAULT_FACET_SALIENCE_WEIGHTS, preserveOutliers = true, } = (typeof opts === "object" && opts !== null ? opts : {});
    const rawCapVal = opts?.cap !== undefined ? opts.cap : (opts?.maxVecs !== undefined ? opts.maxVecs : maxVecs);
    const parsedCap = Number(rawCapVal);
    if (Number.isFinite(parsedCap) && parsedCap <= 0)
        return [];
    const effCap = Math.max(1, Number.isFinite(parsedCap) ? Math.floor(parsedCap) : 16);
    const inputIsTuple = Boolean(vecs?.length > 0 &&
        Array.isArray(vecs[0]) &&
        vecs[0].length === 3 &&
        typeof vecs[0][0] === "string");
    const valid = [];
    for (let idx = 0; idx < (vecs?.length || 0); idx++) {
        const rawItem = vecs[idx];
        let vecRaw = null;
        let rawFacet = "concept";
        let explicitSal = 1.0;
        let outcome = "";
        let meta = {};
        if (Array.isArray(rawItem) && rawItem.length === 3 && typeof rawItem[0] === "string") {
            meta = { ...(rawItem[1] || {}), _uid: rawItem[0] };
            vecRaw = rawItem[2];
            rawFacet = String(meta.facet || meta.f || "concept").trim().toLowerCase();
            explicitSal = Number(meta.salience ?? meta.weight ?? meta.w ?? 1.0);
            outcome = String(meta.outcome || meta.o || "").trim().toUpperCase();
        }
        else {
            vecRaw = rawItem?.d ?? rawItem;
            meta = typeof rawItem === "object" && !ArrayBuffer.isView(rawItem) && !Array.isArray(rawItem) ? { ...rawItem } : {};
            rawFacet = String(rawItem?.f || rawItem?.facet || "concept").trim().toLowerCase();
            explicitSal = Number(rawItem?.salience ?? rawItem?.weight ?? rawItem?.w ?? 1.0);
            outcome = String(rawItem?.o || rawItem?.outcome || "").trim().toUpperCase();
        }
        if (!vecRaw || !vecRaw.length)
            continue;
        let nsq = 0;
        for (let i = 0; i < vecRaw.length; i++) {
            const v = Number(vecRaw[i]) || 0;
            nsq += v * v;
        }
        if (nsq <= 1e-12)
            continue;
        const invNrm = 1 / Math.sqrt(nsq);
        const unit = new Float32Array(vecRaw.length);
        for (let i = 0; i < vecRaw.length; i++)
            unit[i] = (Number(vecRaw[i]) || 0) * invNrm;
        const bucket = normalizeFdeFacetGroup(rawFacet);
        const fWeight = Number(facetWeights?.[rawFacet] ?? facetWeights?.[bucket] ?? 1.0) || 1.0;
        const outMult = outcome === "BOTTLENECK" ? 1.25 : outcome === "SPEED_DRILL" ? 1.12 : 1.0;
        valid.push({
            idx,
            meta,
            unit,
            rawFacet,
            bucket,
            baseSalience: Math.max(0.2, fWeight * (Number.isFinite(explicitSal) && explicitSal > 0 ? explicitSal : 1.0) * outMult),
        });
    }
    const toResult = (cl, rIdx) => {
        if (inputIsTuple) {
            const umOut = {
                ...cl.meta,
                facet: cl.bestFacet,
                salience: Number(cl.maxSal.toFixed(4)),
                weight: Number(cl.wSum.toFixed(4)),
                mergedCount: cl.mergedCount,
            };
            const uid = cl.meta._uid || `m_${rIdx}`;
            delete umOut._uid;
            return [uid, umOut, Array.from(cl.unit)];
        }
        return {
            ...cl.meta,
            d: cl.unit,
            f: cl.bestFacet,
            salience: Number(cl.maxSal.toFixed(4)),
            weight: Number(cl.wSum.toFixed(4)),
            mergedCount: cl.mergedCount,
        };
    };
    if (valid.length <= 1) {
        return valid.map((v, rIdx) => {
            if (inputIsTuple) {
                const umOut = {
                    ...v.meta,
                    facet: v.rawFacet,
                    salience: Number(v.baseSalience.toFixed(4)),
                    weight: Number(v.baseSalience.toFixed(4)),
                    mergedCount: 1,
                };
                const uid = v.meta._uid || `m_${rIdx}`;
                delete umOut._uid;
                return [uid, umOut, Array.from(v.unit)];
            }
            return {
                ...v.meta,
                d: v.unit,
                f: v.rawFacet,
                salience: Number(v.baseSalience.toFixed(4)),
                weight: Number(v.baseSalience.toFixed(4)),
                mergedCount: 1,
            };
        });
    }
    const dim = valid[0].unit.length;
    const alignedValid = valid.filter(v => v.unit.length === dim);
    if (alignedValid.length <= 1) {
        return alignedValid.map((v, rIdx) => {
            if (inputIsTuple) {
                const umOut = {
                    ...v.meta,
                    facet: v.rawFacet,
                    salience: Number(v.baseSalience.toFixed(4)),
                    weight: Number(v.baseSalience.toFixed(4)),
                    mergedCount: 1,
                };
                const uid = v.meta._uid || `m_${rIdx}`;
                delete umOut._uid;
                return [uid, umOut, Array.from(v.unit)];
            }
            return {
                ...v.meta,
                d: v.unit,
                f: v.rawFacet,
                salience: Number(v.baseSalience.toFixed(4)),
                weight: Number(v.baseSalience.toFixed(4)),
                mergedCount: 1,
            };
        });
    }
    const cen = new Float32Array(dim);
    for (const v of alignedValid) {
        for (let i = 0; i < dim; i++)
            cen[i] += v.unit[i];
    }
    let cenNrmSq = 0;
    for (let i = 0; i < dim; i++)
        cenNrmSq += cen[i] * cen[i];
    const cenNrm = Math.sqrt(cenNrmSq) || 1.0;
    for (let i = 0; i < dim; i++)
        cen[i] /= cenNrm;
    for (const v of alignedValid) {
        const cosCen = Math.max(0, dotFloat(v.unit, cen));
        v.salience = v.baseSalience * (0.78 + 0.22 * cosCen);
    }
    alignedValid.sort((a, b) => b.salience - a.salience || a.idx - b.idx);
    const clusters = [];
    for (const item of alignedValid) {
        let bestCl = null;
        let bestCos = mergeCosThresh;
        for (const cl of clusters) {
            if (cl.bucket !== item.bucket)
                continue;
            const cos = dotFloat(cl.unit, item.unit);
            if (cos >= bestCos) {
                bestCos = cos;
                bestCl = cl;
            }
        }
        if (bestCl) {
            for (let i = 0; i < dim; i++) {
                bestCl.sumVec[i] += item.salience * item.unit[i];
            }
            bestCl.wSum += item.salience;
            bestCl.maxSal = Math.max(bestCl.maxSal, item.salience);
            bestCl.mergedCount += 1;
            let nSq = 0;
            for (let i = 0; i < dim; i++)
                nSq += bestCl.sumVec[i] * bestCl.sumVec[i];
            const nrm = Math.sqrt(nSq) || 1.0;
            for (let i = 0; i < dim; i++)
                bestCl.unit[i] = bestCl.sumVec[i] / nrm;
            if ((FACET_PRIORITY_RANK[item.rawFacet] || 1) > (FACET_PRIORITY_RANK[bestCl.bestFacet] || 1)) {
                bestCl.bestFacet = item.rawFacet;
            }
            if (item.meta?.o && !bestCl.meta?.o)
                bestCl.meta.o = item.meta.o;
            if (item.meta?.outcome && !bestCl.meta?.outcome)
                bestCl.meta.outcome = item.meta.outcome;
        }
        else {
            const sumVec = new Float32Array(dim);
            for (let i = 0; i < dim; i++)
                sumVec[i] = item.salience * item.unit[i];
            clusters.push({
                meta: item.meta,
                bucket: item.bucket,
                bestFacet: item.rawFacet,
                sumVec,
                unit: new Float32Array(item.unit),
                wSum: item.salience,
                maxSal: item.salience,
                mergedCount: 1,
            });
        }
    }
    clusters.sort((a, b) => b.wSum - a.wSum);
    if (!effCap || clusters.length <= effCap) {
        return clusters.map(toResult);
    }
    const chosen = [];
    const usedIdx = new Set();
    const maxW = clusters[0].wSum || 1.0;
    if (preserveOutliers) {
        for (const facetName of ["trap", "problems", "concept"]) {
            if (chosen.length >= effCap)
                break;
            const hitIdx = clusters.findIndex((cl, idx) => !usedIdx.has(idx) && cl.bucket === facetName);
            if (hitIdx !== -1) {
                usedIdx.add(hitIdx);
                chosen.push(clusters[hitIdx]);
            }
        }
    }
    while (chosen.length < effCap && usedIdx.size < clusters.length) {
        let bestIdx = -1;
        let bestMmScore = -Infinity;
        for (let i = 0; i < clusters.length; i++) {
            if (usedIdx.has(i))
                continue;
            const cl = clusters[i];
            const salNorm = cl.wSum / maxW;
            let maxSim = 0;
            for (const ch of chosen) {
                maxSim = Math.max(maxSim, dotFloat(ch.unit, cl.unit));
            }
            const mmScore = 0.70 * salNorm - 0.30 * maxSim;
            if (mmScore > bestMmScore) {
                bestMmScore = mmScore;
                bestIdx = i;
            }
        }
        if (bestIdx === -1)
            break;
        usedIdx.add(bestIdx);
        chosen.push(clusters[bestIdx]);
    }
    return chosen.map(toResult);
}
export const INT8_SLAB_FORMAT = "f32_i8_v1";
function decodeBase64Binary(b64) {
    if (typeof b64 !== "string")
        return null;
    const clean = b64.replace(/[\r\n\t\f ]+/g, "");
    if (!clean)
        return "";
    const rem = clean.length % 4;
    if (rem === 1)
        return null;
    const padded = rem === 2 ? `${clean}==` : rem === 3 ? `${clean}=` : clean;
    if (!/^[A-Za-z0-9+/]+={0,2}$/.test(padded))
        return null;
    return atob(padded);
}
export function decodeInt8B64(b64, scale) {
    if (!b64 || typeof b64 !== "string" || !Number.isFinite(scale)) {
        return new Float32Array(0);
    }
    const bin = decodeBase64Binary(b64);
    if (!bin) {
        return new Float32Array(0);
    }
    const out = new Float32Array(bin.length);
    for (let i = 0; i < bin.length; i++) {
        let v = bin.charCodeAt(i);
        if (v > 127)
            v -= 256;
        out[i] = v * scale;
    }
    return out;
}
/**
 * Decode a single fixed-stride binary int8 slab record (`f32_i8_v1`):
 * [float32_le scale (4 bytes)][signed int8[dim] (dim bytes)] -> Float32Array(dim).
 */
export function decodeInt8SlabRecord(bytes, byteOffset = 0, dim = 256) {
    if (!bytes)
        return null;
    const rawDim = Number(dim);
    const d = Number.isFinite(rawDim) && rawDim >= 1 ? Math.floor(rawDim) : 256;
    const recSize = 4 + d;
    let ab;
    let baseOffset = 0;
    let viewEnd = 0;
    if (bytes instanceof ArrayBuffer) {
        ab = bytes;
        viewEnd = bytes.byteLength;
    }
    else if (ArrayBuffer.isView(bytes)) {
        ab = bytes.buffer;
        baseOffset = bytes.byteOffset;
        viewEnd = baseOffset + bytes.byteLength;
    }
    else {
        return null;
    }
    const relOff = Math.floor(Number(byteOffset) || 0);
    if (!Number.isFinite(relOff) || relOff < 0)
        return null;
    const off = baseOffset + relOff;
    if (off < baseOffset || off + recSize > viewEnd)
        return null;
    const view = new DataView(ab, off, recSize);
    const scale = view.getFloat32(0, true);
    if (!Number.isFinite(scale))
        return null;
    const i8 = new Int8Array(ab, off + 4, d);
    const out = new Float32Array(d);
    for (let i = 0; i < d; i++) {
        out[i] = i8[i] * scale;
    }
    return out;
}
/**
 * Merge sorted candidate vector indices into coalesced HTTP byte ranges when adjacent gaps <= maxGapBytes
 * and total span <= maxSpanBytes, eliminating redundant small Range roundtrips.
 */
export function buildCoalescedSlabRanges(vecIndices, stride = 260, { maxGapBytes = 2048, maxSpanBytes = 65536, totalCount = Infinity, } = {}) {
    const st = Math.max(5, Math.floor(Number(stride) || 260));
    const maxGap = Math.max(0, Math.floor(Number(maxGapBytes) ?? 2048));
    const maxSpan = Math.max(st, Math.floor(Number(maxSpanBytes) || 65536));
    const uniq = new Set();
    for (const rawIdx of (vecIndices || [])) {
        const idx = Math.floor(Number(rawIdx));
        if (Number.isInteger(idx) && idx >= 0 && idx < totalCount) {
            uniq.add(idx);
        }
    }
    if (!uniq.size)
        return [];
    const sorted = Array.from(uniq).sort((a, b) => a - b);
    const ranges = [];
    let cur = {
        start: sorted[0] * st,
        end: (sorted[0] + 1) * st,
        vecIndices: [sorted[0]],
    };
    for (let i = 1; i < sorted.length; i++) {
        const idx = sorted[i];
        const nextStart = idx * st;
        const nextEnd = (idx + 1) * st;
        const gap = nextStart - cur.end;
        const span = nextEnd - cur.start;
        if (gap <= maxGap && span <= maxSpan) {
            cur.end = nextEnd;
            cur.vecIndices.push(idx);
        }
        else {
            ranges.push(cur);
            cur = {
                start: nextStart,
                end: nextEnd,
                vecIndices: [idx],
            };
        }
    }
    ranges.push(cur);
    return ranges;
}
export const RABITQ_ROT_SEED = 0x517CC1B7;
export const RABITQ_ROT_METHOD = "fwht_rademacher";
const _rabitqSignCache = new Map();
export function getRabitqSigns(dim, seed = RABITQ_ROT_SEED) {
    const d = Number(dim) || 0;
    const s = (Number(seed) >>> 0) || RABITQ_ROT_SEED;
    const key = `${d}:${s}`;
    if (_rabitqSignCache.has(key))
        return _rabitqSignCache.get(key);
    let state = s;
    const nextU32 = () => {
        state ^= state << 13;
        state ^= state >>> 17;
        state ^= state << 5;
        return state >>> 0;
    };
    const signs = new Float32Array(d);
    for (let i = 0; i < d; i++) {
        signs[i] = (nextU32() & 1) ? 1.0 : -1.0;
    }
    _rabitqSignCache.set(key, signs);
    return signs;
}
/**
 * Orthogonal randomized Fast Walsh-Hadamard Transform: R(x) = H_d * diag(signs) * x / sqrt(d).
 * Matches Python apply_fwht_rotation_py to float64 precision before 1-bit sign quantization.
 */
export function fwhtRotateVec(vec, seed = RABITQ_ROT_SEED) {
    const n = vec?.length || 0;
    if (!n)
        return new Float32Array(0);
    if (n < 2 || (n & (n - 1)) !== 0) {
        const passthrough = new Float32Array(n);
        for (let i = 0; i < n; i++) {
            const v = Number(vec[i]);
            passthrough[i] = Number.isFinite(v) ? v : 0;
        }
        return passthrough;
    }
    const signs = getRabitqSigns(n, seed);
    const work = new Float64Array(n);
    for (let i = 0; i < n; i++) {
        const v = Number(vec[i]);
        work[i] = (Number.isFinite(v) ? v : 0) * signs[i];
    }
    for (let len = 1; len < n; len <<= 1) {
        const step = len << 1;
        for (let i = 0; i < n; i += step) {
            for (let j = 0; j < len; j++) {
                const u = work[i + j];
                const w = work[i + j + len];
                work[i + j] = u + w;
                work[i + j + len] = u - w;
            }
        }
    }
    const invSqrtN = 1.0 / Math.sqrt(n);
    const out = new Float64Array(n);
    for (let i = 0; i < n; i++)
        out[i] = work[i] * invSqrtN;
    return out;
}
export function packRawBinarySignWords(vec) {
    const dim = vec?.length || 0;
    const nWords = Math.ceil(dim / 32);
    const words = new Uint32Array(nWords);
    for (let i = 0; i < dim; i++) {
        if (Number.isFinite(vec[i]) && vec[i] >= 0) {
            words[i >>> 5] |= 1 << (i & 31);
        }
    }
    return words;
}
export function packBinarySignWords(vec, opts = {}) {
    const { rotate = true, seed = RABITQ_ROT_SEED } = (opts && typeof opts === "object") ? opts : {};
    if (!vec?.length)
        return new Uint32Array(0);
    const src = rotate ? fwhtRotateVec(vec, seed) : vec;
    return packRawBinarySignWords(src);
}
export function encodeBinarySignB64(words) {
    if (!words?.length)
        return "";
    let bin = "";
    for (let w = 0; w < words.length; w++) {
        const u = words[w] >>> 0;
        bin += String.fromCharCode(u & 0xff, (u >>> 8) & 0xff, (u >>> 16) & 0xff, (u >>> 24) & 0xff);
    }
    return btoa(bin);
}
const B1_SLAB_META = Symbol.for("b1SlabMeta");
class ShardDocVec {
    f;
    _o;
    _idx;
    _b;
    _s;
    _b1;
    _d;
    _b1Offset;
    _b1Words;
    h;
    constructor(f, o, idx, b, s, b1, d, b1Offset, b1Words, slabMeta, h = 0) {
        this.f = f;
        this._o = o;
        this._idx = idx;
        this._b = b;
        this._s = s;
        this._b1 = b1;
        this._d = d;
        this._b1Offset = b1Offset;
        this._b1Words = b1Words;
        this.h = h > 0 && Number.isFinite(h) ? h : 0;
        this[B1_SLAB_META] = slabMeta;
    }
}
Object.defineProperty(ShardDocVec.prototype, "d", {
    enumerable: true,
    configurable: true,
    get() {
        const meta = this[B1_SLAB_META];
        if (!this._d && this._b) {
            this._d = decodeInt8B64(this._b, this._s);
            if (meta?.stats)
                meta.stats.int8ThunksForced += 1;
        }
        else if (this._d && meta?.stats) {
            meta.stats.int8MemoHits += 1;
        }
        return this._d;
    },
    set(val) {
        this._d = val;
    },
});
Object.defineProperty(ShardDocVec.prototype, "b1", {
    enumerable: true,
    configurable: true,
    get() {
        const meta = this[B1_SLAB_META];
        if (!this._b1) {
            const flt = this.d;
            if (flt) {
                const packed = packBinarySignWords(flt, {
                    rotate: meta ? meta.shouldRotate : true,
                    seed: meta ? meta.rotSeed : RABITQ_ROT_SEED,
                });
                if (meta?.stats)
                    meta.stats.b1ThunksForced += 1;
                if (meta && this._b1Offset >= 0 && packed.length === this._b1Words) {
                    meta.slab.set(packed, this._b1Offset);
                    meta.ready[this._idx] = 1;
                    this._b1 = meta.slab.subarray(this._b1Offset, this._b1Offset + this._b1Words);
                }
                else {
                    this._b1 = packed;
                }
            }
        }
        else if (meta?.stats) {
            meta.stats.b1MemoHits += 1;
        }
        return this._b1;
    },
    set(val) {
        const meta = this[B1_SLAB_META];
        if (meta && val && this._b1Offset >= 0 && val.length === this._b1Words) {
            meta.slab.set(val, this._b1Offset);
            meta.ready[this._idx] = 1;
            this._b1 = meta.slab.subarray(this._b1Offset, this._b1Offset + this._b1Words);
        }
        else {
            if (meta && this._idx >= 0 && this._idx < meta.ready.length) {
                meta.ready[this._idx] = 0;
            }
            this._b1 = val;
        }
    },
});
function decodeBinarySignWordsInto(b1B64, dst, dstOffset, expectedWords) {
    const bin = decodeBase64Binary(b1B64);
    if (bin === null)
        return null;
    const nWords = Math.ceil(bin.length / 4);
    if (nWords !== expectedWords || !dst) {
        const words = new Uint32Array(nWords);
        for (let w = 0; w < nWords; w++) {
            const o = w * 4;
            const b0 = o < bin.length ? bin.charCodeAt(o) : 0;
            const b1 = o + 1 < bin.length ? bin.charCodeAt(o + 1) : 0;
            const b2 = o + 2 < bin.length ? bin.charCodeAt(o + 2) : 0;
            const b3 = o + 3 < bin.length ? bin.charCodeAt(o + 3) : 0;
            words[w] = (b0 | (b1 << 8) | (b2 << 16) | (b3 << 24)) >>> 0;
        }
        return words;
    }
    for (let w = 0; w < nWords; w++) {
        const o = w * 4;
        const b0 = o < bin.length ? bin.charCodeAt(o) : 0;
        const b1 = o + 1 < bin.length ? bin.charCodeAt(o + 1) : 0;
        const b2 = o + 2 < bin.length ? bin.charCodeAt(o + 2) : 0;
        const b3 = o + 3 < bin.length ? bin.charCodeAt(o + 3) : 0;
        dst[dstOffset + w] = (b0 | (b1 << 8) | (b2 << 16) | (b3 << 24)) >>> 0;
    }
    return dst.subarray(dstOffset, dstOffset + nWords);
}
export function decodeBinarySignWords(b1B64) {
    if (!b1B64 || typeof b1B64 !== "string")
        return null;
    return decodeBinarySignWordsInto(b1B64, null, 0, -1);
}
export function getShardThunkStats(vecData) {
    const st = vecData?._thunkStats || null;
    const total = Number(st?.int8ThunksTotal ?? vecData?.vecs?.length ?? 0);
    const forced = Number(st?.int8ThunksForced || 0);
    const hits = Number(st?.int8MemoHits || 0);
    return {
        int8ThunksTotal: total,
        int8ThunksForced: forced,
        int8MemoHits: hits,
        b1ThunksForced: Number(st?.b1ThunksForced || 0),
        b1MemoHits: Number(st?.b1MemoHits || 0),
        lazySavingsRatio: total > 0 ? Number(Math.max(0, 1 - forced / total).toFixed(4)) : 1,
    };
}
/**
 * Wraps shard vector entries lazily.
 */
export function prepareShardDocVecs(vecData) {
    if (!vecData)
        return null;
    if (vecData._lazyVecs)
        return vecData._lazyVecs;
    if (vecData._decoded)
        return vecData._decoded;
    const rawVecs = vecData.vecs || [];
    const rotMode = vecData.b1_rot;
    const shouldRotate = rotMode !== "none" && rotMode !== false;
    const rotSeed = Number(vecData.b1_rot_seed) || RABITQ_ROT_SEED;
    if (vecData.int8_slab && (!vecData._slabHydrated || vecData._slabHydrated.length !== rawVecs.length)) {
        vecData._slabHydrated = new Uint8Array(rawVecs.length);
    }
    let nWords = Math.max(1, Math.ceil((Number(vecData.dim) || 256) / 32));
    if (!vecData.dim && rawVecs.length) {
        for (let i = 0; i < rawVecs.length; i++) {
            if (rawVecs[i]?.b1) {
                const probeBin = decodeBase64Binary(rawVecs[i].b1);
                const probeLen = probeBin ? Math.ceil(probeBin.length / 4) : 0;
                if (probeLen > 0)
                    nWords = probeLen;
                break;
            }
        }
    }
    const b1Slab = new Uint32Array(rawVecs.length * nWords);
    const b1Ready = new Uint8Array(rawVecs.length);
    const thunkStats = {
        int8ThunksTotal: rawVecs.length,
        int8ThunksForced: 0,
        int8MemoHits: 0,
        b1ThunksForced: 0,
        b1MemoHits: 0,
    };
    const slabMeta = { slab: b1Slab, ready: b1Ready, words: nWords, shouldRotate, rotSeed, stats: thunkStats };
    const wrapped = new Array(rawVecs.length);
    for (let idx = 0; idx < rawVecs.length; idx++) {
        const v = rawVecs[idx];
        const b1Offset = idx * nWords;
        let b1Words = null;
        let effectiveOffset = b1Offset;
        if (v.b1) {
            b1Words = decodeBinarySignWordsInto(v.b1, b1Slab, b1Offset, nWords);
            if (b1Words && b1Words.buffer === b1Slab.buffer && b1Words.byteOffset === b1Offset * 4) {
                b1Ready[idx] = 1;
            }
            else {
                effectiveOffset = -1;
            }
        }
        const entry = new ShardDocVec(v.f || "concept", v.o || "", idx, v.b || "", v.s || 0, b1Words, v._d || null, effectiveOffset, nWords, slabMeta, Number(v.h || 0));
        if (vecData._slabHydrated && (entry._d || entry._b)) {
            vecData._slabHydrated[idx] = 1;
        }
        wrapped[idx] = entry;
    }
    vecData._b1Slab = b1Slab;
    vecData._b1Ready = b1Ready;
    vecData._b1Words = nWords;
    vecData._thunkStats = thunkStats;
    Object.defineProperty(wrapped, "_b1Slab", { value: b1Slab, configurable: true });
    Object.defineProperty(wrapped, "_thunkStats", { value: thunkStats, configurable: true });
    vecData._lazyVecs = wrapped;
    return wrapped;
}
/**
 * Hydrate specific vector indices of a split shard (`vecData.int8_slab`) using coalesced Range fetches.
 */
export async function hydrateShardVecIndices(vecData, vecIndices, loadVecSlabRanges, { signal = null, maxGapBytes = 2048, maxSpanBytes = 65536, } = {}) {
    if (!vecData?.int8_slab || typeof loadVecSlabRanges !== "function") {
        return { rangeRequests: 0, bytesFetched: 0, vecsHydrated: 0 };
    }
    const wrapped = prepareShardDocVecs(vecData) || [];
    const n = wrapped.length;
    const dim = Math.max(1, Number(vecData.dim) || 256);
    const stride = Math.max(4 + dim, Number(vecData.int8_stride) || (4 + dim));
    const count = Math.min(n, Number(vecData.int8_count) || n);
    if (!vecData._slabHydrated || vecData._slabHydrated.length !== n) {
        vecData._slabHydrated = new Uint8Array(n);
        for (let i = 0; i < n; i++) {
            if (wrapped[i]?._d || wrapped[i]?._b)
                vecData._slabHydrated[i] = 1;
        }
    }
    const unhydrated = [];
    for (const rawVi of (vecIndices || [])) {
        const vi = Math.floor(Number(rawVi));
        if (!Number.isInteger(vi) || vi < 0 || vi >= count)
            continue;
        if (vecData._slabHydrated[vi])
            continue;
        if (wrapped[vi]?._d || wrapped[vi]?._b) {
            vecData._slabHydrated[vi] = 1;
            continue;
        }
        unhydrated.push(vi);
    }
    if (!unhydrated.length) {
        return { rangeRequests: 0, bytesFetched: 0, vecsHydrated: 0 };
    }
    const ranges = buildCoalescedSlabRanges(unhydrated, stride, {
        maxGapBytes,
        maxSpanBytes,
        totalCount: count,
    });
    if (!ranges.length) {
        return { rangeRequests: 0, bytesFetched: 0, vecsHydrated: 0 };
    }
    const fetched = await loadVecSlabRanges(vecData.int8_slab, ranges, {
        signal,
        vecData,
        stride,
        dim,
    });
    let vecsHydrated = 0;
    let bytesFetched = 0;
    let rangeRequests = 0;
    if (Array.isArray(fetched)) {
        for (let ri = 0; ri < ranges.length; ri++) {
            const range = ranges[ri];
            const item = fetched[ri]?.start === range.start && fetched[ri]?.end === range.end
                ? fetched[ri]
                : fetched.find((x) => x && x.start === range.start && x.end === range.end);
            const rawBytes = item?.bytes || item?.buffer || (item instanceof ArrayBuffer || ArrayBuffer.isView(item) ? item : null);
            if (!rawBytes)
                continue;
            rangeRequests++;
            const view = rawBytes instanceof ArrayBuffer
                ? new Uint8Array(rawBytes)
                : new Uint8Array(rawBytes.buffer, rawBytes.byteOffset, rawBytes.byteLength);
            const chunkStart = Number.isFinite(Number(item?.start)) ? Number(item.start) : range.start;
            bytesFetched += Number.isFinite(Number(item?.bytesTransferred))
                ? Number(item.bytesTransferred)
                : view.byteLength;
            for (const vi of range.vecIndices) {
                const decoded = decodeInt8SlabRecord(view, vi * stride - chunkStart, dim);
                if (decoded && wrapped[vi]) {
                    wrapped[vi]._d = decoded;
                    vecData._slabHydrated[vi] = 1;
                    vecsHydrated++;
                }
            }
        }
    }
    else if (fetched instanceof ArrayBuffer || ArrayBuffer.isView(fetched)) {
        const view = fetched instanceof ArrayBuffer
            ? new Uint8Array(fetched)
            : new Uint8Array(fetched.buffer, fetched.byteOffset, fetched.byteLength);
        rangeRequests = 1;
        bytesFetched = view.byteLength;
        for (const range of ranges) {
            for (const vi of range.vecIndices) {
                const decoded = decodeInt8SlabRecord(view, vi * stride, dim);
                if (decoded && wrapped[vi]) {
                    wrapped[vi]._d = decoded;
                    vecData._slabHydrated[vi] = 1;
                    vecsHydrated++;
                }
            }
        }
    }
    return { rangeRequests, bytesFetched, vecsHydrated };
}
/**
 * Exact Cauchy-Schwarz spherical halfspace upper bound:
 * max { <q, x> : ||q|| = 1, <q, u> = alpha, ||x|| <= maxNorm, minP <= <u, x> <= maxP }.
 */
export function halfspaceMaxCos(alpha, minP, maxP, maxNorm = 1.0) {
    const r = Number(maxNorm) || 0;
    if (r <= 0)
        return 0;
    const a = Math.max(-1, Math.min(1, Number(alpha) || 0));
    let lo = Number(minP);
    let hi = Number(maxP);
    if (!Number.isFinite(lo))
        lo = -r;
    if (!Number.isFinite(hi))
        hi = r;
    if (lo > hi) {
        const tmp = lo;
        lo = hi;
        hi = tmp;
    }
    const pStar = a * r;
    const p = pStar < lo ? lo : (pStar > hi ? hi : pStar);
    const perpQ = Math.sqrt(Math.max(0, 1 - a * a));
    const perpX = Math.sqrt(Math.max(0, r * r - p * p));
    return a * p + perpQ * perpX;
}
function _decodeUnitInt8(b64, scale) {
    if (!b64)
        return null;
    const raw = decodeInt8B64(b64, Number(scale) || 1.0);
    let n2 = 0;
    for (let i = 0; i < raw.length; i++)
        n2 += raw[i] * raw[i];
    if (n2 <= 1e-18)
        return raw;
    const inv = 1.0 / Math.sqrt(n2);
    for (let i = 0; i < raw.length; i++)
        raw[i] *= inv;
    return raw;
}
function _orthonormalizeBasisJs(rawAxes) {
    const ortho = [];
    for (const ax of rawAxes) {
        if (!ax?.length)
            continue;
        const v = new Float32Array(ax);
        for (const prev of ortho) {
            const p = dotFloat(v, prev);
            for (let i = 0; i < v.length; i++)
                v[i] -= p * prev[i];
        }
        let n2 = 0;
        for (let i = 0; i < v.length; i++)
            n2 += v[i] * v[i];
        if (n2 <= 1e-12)
            continue;
        const inv = 1.0 / Math.sqrt(n2);
        for (let i = 0; i < v.length; i++)
            v[i] *= inv;
        ortho.push(v);
    }
    return ortho;
}
export function parseIsoDateMs(dateVal) {
    if (typeof dateVal === "number") {
        return Number.isFinite(dateVal) && dateVal > 0 ? dateVal : 0;
    }
    const s = String(dateVal || "").trim();
    if (!s)
        return 0;
    const mFull = s.match(/^(\d{4})[-/](\d{1,2})[-/](\d{1,2})(?:[T\s].*)?$/);
    if (mFull) {
        const y = Number(mFull[1]);
        const mo = Number(mFull[2]);
        const d = Number(mFull[3]);
        if (y >= 1970 && y <= 2100 && mo >= 1 && mo <= 12 && d >= 1 && d <= 31) {
            const check = new Date(Date.UTC(y, mo - 1, d, 0, 0, 0, 0));
            if (check.getUTCFullYear() !== y || check.getUTCMonth() !== mo - 1 || check.getUTCDate() !== d) {
                return 0;
            }
            if (s.length > 10 && /[T\s]/.test(s)) {
                const parsed = Date.parse(s);
                if (Number.isFinite(parsed) && parsed > 0)
                    return parsed;
            }
            return check.getTime();
        }
        return 0;
    }
    const mMonth = s.match(/^(\d{4})[-/](\d{1,2})$/);
    if (mMonth) {
        const y = Number(mMonth[1]);
        const mo = Number(mMonth[2]);
        if (y >= 1970 && y <= 2100 && mo >= 1 && mo <= 12) {
            return Date.UTC(y, mo - 1, 1, 0, 0, 0, 0);
        }
    }
    const mYear = s.match(/^(\d{4})$/);
    if (mYear) {
        const y = Number(mYear[1]);
        if (y >= 1970 && y <= 2100)
            return Date.UTC(y, 0, 1, 0, 0, 0, 0);
    }
    const fallback = Date.parse(s);
    return Number.isFinite(fallback) && fallback > 0 ? fallback : 0;
}
export function parseMaxDateRangeEndMs(dateVal) {
    if (typeof dateVal === "number") {
        return Number.isFinite(dateVal) && dateVal > 0 ? dateVal : 0;
    }
    const s = String(dateVal || "").trim();
    if (!s)
        return 0;
    if (/^\d{4}[-/]\d{1,2}[-/]\d{1,2}$/.test(s)) {
        const start = parseIsoDateMs(s);
        return start > 0 ? start + 86399999 : 0;
    }
    const mMonth = s.match(/^(\d{4})[-/](\d{1,2})$/);
    if (mMonth) {
        const y = Number(mMonth[1]);
        const mo = Number(mMonth[2]);
        if (y >= 1970 && y <= 2100 && mo >= 1 && mo <= 12) {
            return Date.UTC(y, mo, 0, 23, 59, 59, 999);
        }
    }
    const mYear = s.match(/^(\d{4})$/);
    if (mYear) {
        const y = Number(mYear[1]);
        if (y >= 1970 && y <= 2100)
            return Date.UTC(y, 11, 31, 23, 59, 59, 999);
    }
    return parseIsoDateMs(s);
}
export function normalizeOutcomeFilter(outcomeFilter = "") {
    if (!outcomeFilter)
        return null;
    const rawList = Array.isArray(outcomeFilter)
        ? outcomeFilter
        : String(outcomeFilter)
            .split(/[\s,|/]+/)
            .filter(Boolean);
    const cleaned = rawList
        .map(r => String(r || "").trim().toUpperCase())
        .filter(Boolean);
    if (!cleaned.length)
        return null;
    if (cleaned.length === 1 && (cleaned[0] === "ALL" || cleaned[0] === "ANY"))
        return null;
    const out = new Set();
    for (const up of cleaned) {
        if (up === "ALL" || up === "ANY")
            continue;
        if (up === "WEAK" || up === "NON_CRUSHED") {
            out.add("BOTTLENECK");
            out.add("SPEED_DRILL");
        }
        else if (up === "BOTTLENECK" || up === "SPEED_DRILL" || up === "CRUSHED") {
            out.add(up);
        }
    }
    return out.size ? Array.from(out) : null;
}
export function canonicalizeSubjectTokens(raw) {
    const str = String(raw || "").trim().toLowerCase();
    if (!str)
        return [];
    const hyphenated = str.replace(/\s+/g, "-");
    const spaced = str.replace(/-/g, " ");
    const out = new Set([str, hyphenated, spaced]);
    if (str === "ga" || hyphenated === "general-awareness" || str === "general" || str === "awareness") {
        out.add("ga");
        out.add("general-awareness");
        out.add("general awareness");
        out.add("general");
        out.add("awareness");
    }
    else if (str === "quant" || hyphenated === "quantitative-aptitude") {
        out.add("quant");
        out.add("quantitative-aptitude");
        out.add("quantitative aptitude");
    }
    else if (str === "english" || hyphenated === "english-language") {
        out.add("english");
        out.add("english-language");
        out.add("english language");
    }
    else if (str === "reasoning" || hyphenated === "reasoning-ability") {
        out.add("reasoning");
        out.add("reasoning-ability");
        out.add("reasoning ability");
    }
    return Array.from(out);
}
export function normalizeSubjectFilter(subjectFilter = null, activeSearchSubj = "all-study") {
    const rawList = Array.isArray(subjectFilter)
        ? subjectFilter
        : subjectFilter
            ? String(subjectFilter).split(/[,|;/]+/).filter(Boolean)
            : [];
    const cleaned = rawList
        .map(s => String(s || "").trim().toLowerCase())
        .filter(Boolean);
    if (cleaned.length) {
        if (cleaned.includes("all"))
            return { mode: "all", subjects: null };
        if (cleaned.length === 1 && cleaned[0] === "all-study") {
            return { mode: "all-study", subjects: null };
        }
        const subjSet = new Set();
        for (const s of cleaned) {
            if (s !== "all-study") {
                for (const tok of canonicalizeSubjectTokens(s))
                    subjSet.add(tok);
            }
        }
        return { mode: "exact", subjects: subjSet };
    }
    const active = String(activeSearchSubj || "all-study").trim().toLowerCase() || "all-study";
    if (active === "all")
        return { mode: "all", subjects: null };
    if (active === "all-study")
        return { mode: "all-study", subjects: null };
    const subjSet = new Set();
    for (const tok of canonicalizeSubjectTokens(active))
        subjSet.add(tok);
    return { mode: "exact", subjects: subjSet };
}
const TEMPORAL_VOLATILE_CUE_RE = /\b(today|tonight|right\s+now|live|breaking|stock\s+price|share\s+price|exchange\s+rate|weather|score|standings|outage|incident|status\s+page|ticker)\b/i;
const TEMPORAL_SHORT_FRESHNESS_RE = /\b(latest|recent|recently|newest|yesterday|this\s+week|release\s+notes?|changelog|price|pricing|v\d+(?:\.\d+)*|patch|announcement|announced)\b/i;
const TEMPORAL_EXPLICIT_ISO_DATE_RE = /\b20\d{2}[-/](?:0?[1-9]|1[0-2])(?:[-/](?:0?[1-9]|[12]\d|3[01]))?\b/;
const TEMPORAL_MONTH_YEAR_DATE_RE = /\b(?:jan(?:uary)?|feb(?:ruary)?|mar(?:ch)?|apr(?:il)?|may|jun(?:e)?|jul(?:y)?|aug(?:ust)?|sep(?:t(?:ember)?)?|oct(?:ober)?|nov(?:ember)?|dec(?:ember)?)\s+(?:\d{1,2},?\s+)?20\d{2}\b/i;
const TEMPORAL_MEDIUM_FRESHNESS_RE = /\b(this\s+month|current|currently|current\s+affairs|roadmap|deprecated|migration|update|updated)\b/i;
const TEMPORAL_ARCHIVAL_SPEC_RE = /\b(rfc|arxiv|specification|paper|theorem|algorithm|historical|standard)\b/i;
export function detectTemporalRecencyQuery(query = "", nowMs = Date.now()) {
    const q = String(query || "").trim();
    if (!q) {
        return {
            hasRecencyCue: false,
            inferredHalfLifeDays: 30,
            volatilityTier: "semi_static",
            inferredRecencyDays: 0,
            cueReason: "empty_query",
        };
    }
    const refYear = new Date(Number.isFinite(nowMs) && nowMs > 0 ? nowMs : Date.now()).getUTCFullYear();
    const currentYearRe = new RegExp(`\\b(?:${refYear}|${refYear + 1})\\b`);
    const prevYearRe = new RegExp(`\\b${refYear - 1}\\b`);
    if (TEMPORAL_VOLATILE_CUE_RE.test(q)) {
        return {
            hasRecencyCue: true,
            inferredHalfLifeDays: 3,
            volatilityTier: "volatile",
            inferredRecencyDays: 1,
            cueReason: "volatile_live_cue",
        };
    }
    const isExplicitDate = TEMPORAL_EXPLICIT_ISO_DATE_RE.test(q) || TEMPORAL_MONTH_YEAR_DATE_RE.test(q);
    const isCurrentYear = currentYearRe.test(q);
    const isShortFresh = TEMPORAL_SHORT_FRESHNESS_RE.test(q);
    if (isShortFresh || isExplicitDate) {
        return {
            hasRecencyCue: true,
            inferredHalfLifeDays: /\b(yesterday|this\s+week)\b/i.test(q) ? 14 : 10,
            volatilityTier: "semi_static",
            inferredRecencyDays: 14,
            cueReason: isExplicitDate ? "explicit_date_cue" : "short_freshness_cue",
        };
    }
    if (isCurrentYear) {
        return {
            hasRecencyCue: true,
            inferredHalfLifeDays: 180,
            volatilityTier: "semi_static",
            inferredRecencyDays: 365,
            cueReason: "current_year_cue",
        };
    }
    const isMedFresh = TEMPORAL_MEDIUM_FRESHNESS_RE.test(q) || prevYearRe.test(q);
    if (isMedFresh) {
        return {
            hasRecencyCue: true,
            inferredHalfLifeDays: /\b(this\s+month|current\s+affairs)\b/i.test(q) ? 30 : 21,
            volatilityTier: "semi_static",
            inferredRecencyDays: 30,
            cueReason: "medium_freshness_cue",
        };
    }
    if (TEMPORAL_ARCHIVAL_SPEC_RE.test(q)) {
        return {
            hasRecencyCue: false,
            inferredHalfLifeDays: 30,
            volatilityTier: "static_immutable",
            inferredRecencyDays: 0,
            cueReason: "archival_spec_query",
        };
    }
    return {
        hasRecencyCue: false,
        inferredHalfLifeDays: 30,
        volatilityTier: "semi_static",
        inferredRecencyDays: 0,
        cueReason: "evergreen_semi_static",
    };
}
export function computeTemporalRecencyScore(dateVal, { referenceDateMs = 0, halfLifeDays = 30 } = {}) {
    const dMs = parseIsoDateMs(dateVal);
    if (dMs <= 0)
        return 0;
    const refMs = Number(referenceDateMs) > 0 ? Number(referenceDateMs) : Date.now();
    const ageDays = Math.max(0, (refMs - dMs) / 86400000);
    const hl = Math.max(1, Number(halfLifeDays) || 30);
    return Math.exp((-Math.LN2 * ageDays) / hl);
}
export function normalizeSearchPredicates(params = {}) {
    const outcomeTargets = normalizeOutcomeFilter(params.outcomeFilter);
    const outcomeSet = outcomeTargets ? new Set(outcomeTargets) : null;
    const rawSubjectSpec = normalizeSubjectFilter(params.subjectFilter, params.activeSearchSubj ?? "all-study");
    const includeMisc = params.includeMisc !== undefined
        ? Boolean(params.includeMisc)
        : (rawSubjectSpec.mode === "all" || Boolean(rawSubjectSpec.subjects?.has("miscellaneous")));
    const subjectSpec = (params.includeMisc === true && rawSubjectSpec.mode === "all-study")
        ? { mode: "all", subjects: null }
        : rawSubjectSpec;
    const refExplicit = parseIsoDateMs(params.referenceDate);
    const referenceDateMs = refExplicit > 0 ? refExplicit : Date.now();
    const recencyDaysRaw = Number(params.recencyDays ?? params.maxAgeDays ?? 0);
    const recencyDays = Number.isFinite(recencyDaysRaw) && recencyDaysRaw > 0 ? recencyDaysRaw : 0;
    let minDateMs = parseIsoDateMs(params.dateFrom ?? params.afterDate);
    if (recencyDays > 0) {
        const windowMinMs = Math.max(1, referenceDateMs - recencyDays * 86400000);
        minDateMs = Math.max(minDateMs, windowMinMs);
    }
    const maxDateMs = parseMaxDateRangeEndMs(params.dateTo ?? params.beforeDate);
    const hasTemporalFilter = Boolean(minDateMs > 0 || maxDateMs > 0);
    const cue = detectTemporalRecencyQuery(params.query || "", referenceDateMs);
    let recencyBoost = 0;
    if (params.recencyBoost === false) {
        recencyBoost = 0;
    }
    else if (params.recencyBoost === true) {
        recencyBoost = 0.22;
    }
    else if (params.recencyBoost !== undefined && params.recencyBoost !== null && params.recencyBoost !== "" && Number.isFinite(Number(params.recencyBoost))) {
        recencyBoost = Math.max(0, Math.min(0.8, Number(params.recencyBoost)));
    }
    else if (cue.hasRecencyCue || String(params.intent || "").trim().toLowerCase() === "studio_verify_ga") {
        recencyBoost = cue.volatilityTier === "volatile" ? 0.25 : 0.15;
    }
    const recencyHalfLifeDays = Math.max(1, Number(params.recencyHalfLifeDays) || (cue.hasRecencyCue ? cue.inferredHalfLifeDays : 30));
    const policy = normalizeKbPolicyContext(params.policy);
    const curriculumPreds = normalizeCurriculumPredicates(params);
    const activeFilters = [];
    if (outcomeSet)
        activeFilters.push("outcome");
    if (subjectSpec.mode !== "all" || !includeMisc)
        activeFilters.push("subject");
    if (hasTemporalFilter)
        activeFilters.push("temporal");
    if (policy.enforced && policy.hasExplicitScopeRules)
        activeFilters.push("policy");
    for (const cf of curriculumPreds.activeCurriculumFilters) {
        if (!activeFilters.includes(cf))
            activeFilters.push(cf);
    }
    return {
        outcomeTargets,
        outcomeSet,
        subjectSpec,
        includeMisc,
        referenceDateMs,
        recencyDays,
        inferredRecencyDays: recencyDays > 0 ? recencyDays : cue.inferredRecencyDays,
        temporalVolatilityTier: cue.volatilityTier,
        temporalCueReason: cue.cueReason,
        minDateMs,
        maxDateMs,
        hasTemporalFilter,
        recencyBoost,
        recencyHalfLifeDays,
        policy,
        ...curriculumPreds,
        activeFilters,
        hasHardPredicates: Boolean(outcomeSet ||
            hasTemporalFilter ||
            subjectSpec.mode !== "all" ||
            !includeMisc ||
            (policy.enforced && policy.hasExplicitScopeRules) ||
            curriculumPreds.hasCurriculumPredicates),
    };
}
export function itemMatchesSubjectPredicate(target, subjectSpec, includeMisc = true) {
    if (!target || typeof target !== "object")
        return false;
    const subj = String(target.subject || "").trim().toLowerCase();
    const srcSubj = String(target.source_subject || "").trim().toLowerCase();
    if (!includeMisc && (subj === "miscellaneous" || (subj === "distilled" && srcSubj === "miscellaneous"))) {
        return false;
    }
    if (!subjectSpec || subjectSpec.mode === "all")
        return true;
    if (subjectSpec.mode === "all-study") {
        if (subj === "miscellaneous" || (subj === "distilled" && srcSubj === "miscellaneous"))
            return false;
        return true;
    }
    if (subjectSpec.subjects instanceof Set && subjectSpec.subjects.size > 0) {
        if (Array.isArray(target.subjects) && target.subjects.length > 0) {
            return target.subjects.some((s) => {
                const variants = canonicalizeSubjectTokens(s);
                return variants.some(v => subjectSpec.subjects.has(v));
            });
        }
        const subjVars = canonicalizeSubjectTokens(subj);
        const srcSubjVars = srcSubj ? canonicalizeSubjectTokens(srcSubj) : [];
        return subjVars.some(v => subjectSpec.subjects.has(v)) || srcSubjVars.some(v => subjectSpec.subjects.has(v));
    }
    return true;
}
export function matchesSearchPredicates(target, predicates, opts = {}) {
    if (!predicates)
        return true;
    if (!target || typeof target !== "object")
        return false;
    const isShardMeta = Boolean(opts.isShardMeta);
    if (predicates.policy?.enforced) {
        const polVerdict = evaluateKbItemPolicy(target, predicates.policy, { isShardMeta });
        if (!polVerdict.allowed)
            return false;
    }
    if (predicates.hasCurriculumPredicates) {
        if (!matchesCurriculumPredicates(target, predicates, { isShardMeta }))
            return false;
    }
    if (isShardMeta && target.shard_id === "misc" && !predicates.includeMisc) {
        return false;
    }
    if (isShardMeta && Array.isArray(target.subjects) && target.subjects.length > 0) {
        if (predicates.subjectSpec?.mode === "exact" && predicates.subjectSpec.subjects?.size) {
            const hit = target.subjects.some((s) => canonicalizeSubjectTokens(s).some(v => predicates.subjectSpec.subjects.has(v)));
            if (!hit)
                return false;
        }
    }
    else if (isShardMeta && !target.subject && !target.source_subject && !Array.isArray(target.subjects)) {
        // Shard meta without subject tags stays conservatively eligible
    }
    else if (!itemMatchesSubjectPredicate(target, predicates.subjectSpec, predicates.includeMisc)) {
        return false;
    }
    if (predicates.outcomeSet && predicates.outcomeSet.size > 0) {
        if (isShardMeta) {
            if (Array.isArray(target.outcomes)) {
                if (target.outcomes.length === 0)
                    return false;
                const ok = target.outcomes.some((o) => predicates.outcomeSet.has(String(o || "").trim().toUpperCase()));
                if (!ok)
                    return false;
            }
        }
        else {
            const oc = String(target.outcome || "").trim().toUpperCase();
            if (!oc || !predicates.outcomeSet.has(oc))
                return false;
        }
    }
    if (predicates.hasTemporalFilter) {
        if (isShardMeta) {
            const sMinRaw = target.min_date ?? target.minDate ?? "";
            const sMaxRaw = target.max_date ?? target.maxDate ?? "";
            if (sMinRaw || sMaxRaw) {
                const sMin = parseIsoDateMs(sMinRaw || sMaxRaw);
                const sMax = parseMaxDateRangeEndMs(sMaxRaw || sMinRaw);
                if (predicates.minDateMs > 0 && sMax > 0 && sMax < predicates.minDateMs)
                    return false;
                if (predicates.maxDateMs > 0 && sMin > 0 && sMin > predicates.maxDateMs)
                    return false;
            }
            else if (target.dated_count === 0) {
                return false;
            }
        }
        else {
            const dMs = parseIsoDateMs(target.date);
            if (dMs <= 0)
                return false;
            if (predicates.minDateMs > 0 && dMs < predicates.minDateMs)
                return false;
            if (predicates.maxDateMs > 0 && dMs > predicates.maxDateMs)
                return false;
        }
    }
    return true;
}
function _pcaNodeMatchesPredicates(node, predicates) {
    if (!node || !predicates || !predicates.hasHardPredicates)
        return true;
    if (predicates.hasCurriculumPredicates) {
        if (!matchesCurriculumPredicates(node, predicates, { isShardMeta: true })) {
            return false;
        }
    }
    if (predicates.outcomeSet && predicates.outcomeSet.size > 0 && Array.isArray(node.outcomes)) {
        if (!node.outcomes.some((o) => predicates.outcomeSet.has(String(o || "").trim().toUpperCase()))) {
            return false;
        }
    }
    if (predicates.subjectSpec?.mode === "exact" &&
        predicates.subjectSpec.subjects?.size > 0 &&
        Array.isArray(node.subjects) &&
        node.subjects.length > 0) {
        if (!node.subjects.some((s) => predicates.subjectSpec.subjects.has(String(s || "").trim().toLowerCase()))) {
            return false;
        }
    }
    if (predicates.hasTemporalFilter && (node.minDate || node.maxDate)) {
        const nMin = parseIsoDateMs(node.minDate || node.maxDate);
        const nMax = parseMaxDateRangeEndMs(node.maxDate || node.minDate);
        if (predicates.minDateMs > 0 && nMax > 0 && nMax < predicates.minDateMs)
            return false;
        if (predicates.maxDateMs > 0 && nMin > 0 && nMin > predicates.maxDateMs)
            return false;
    }
    return true;
}
function _preparePcaNode(node, leafCounterRef) {
    if (!node)
        return null;
    const predMeta = {};
    if (Array.isArray(node.outcomes) && node.outcomes.length)
        predMeta.outcomes = node.outcomes;
    if (Array.isArray(node.subjects) && node.subjects.length)
        predMeta.subjects = node.subjects;
    if (Array.isArray(node.exams) && node.exams.length)
        predMeta.exams = node.exams;
    if (Array.isArray(node.stages) && node.stages.length)
        predMeta.stages = node.stages;
    if (Array.isArray(node.syllabusNodes ?? node.syllabus_nodes) && (node.syllabusNodes ?? node.syllabus_nodes).length) {
        predMeta.syllabus_nodes = node.syllabusNodes ?? node.syllabus_nodes;
    }
    if (Number.isFinite(Number(node.examMask ?? node.exam_mask)) && Number(node.examMask ?? node.exam_mask) > 0) {
        predMeta.exam_mask = Number(node.examMask ?? node.exam_mask);
    }
    if (Number.isFinite(Number(node.stageMask ?? node.stage_mask)) && Number(node.stageMask ?? node.stage_mask) > 0) {
        predMeta.stage_mask = Number(node.stageMask ?? node.stage_mask);
    }
    if (Number.isFinite(Number(node.syllabusMask ?? node.syllabus_mask)) && Number(node.syllabusMask ?? node.syllabus_mask) > 0) {
        predMeta.syllabus_mask = Number(node.syllabusMask ?? node.syllabus_mask);
    }
    if (node.minDate)
        predMeta.minDate = String(node.minDate);
    if (node.maxDate)
        predMeta.maxDate = String(node.maxDate);
    if (node.leaf) {
        const id = leafCounterRef.count++;
        const cVec = _decodeUnitInt8(node.cb, node.cs);
        return {
            leaf: true,
            id,
            idx: Array.isArray(node.idx) ? node.idx : [],
            maxNorm: Number(node.maxNorm) || 1.0,
            cVec,
            cMin: Number(node.cMin ?? -1),
            cMax: Number(node.cMax ?? 1),
            k: node.k || null,
            ...predMeta,
        };
    }
    return {
        leaf: false,
        uVec: _decodeUnitInt8(node.ub, node.us),
        lMin: Number(node.lMin ?? -1),
        lMax: Number(node.lMax ?? 1),
        lNorm: Number(node.lNorm ?? 1),
        rMin: Number(node.rMin ?? -1),
        rMax: Number(node.rMax ?? 1),
        rNorm: Number(node.rNorm ?? 1),
        left: _preparePcaNode(node.left, leafCounterRef),
        right: _preparePcaNode(node.right, leafCounterRef),
        ...predMeta,
    };
}
export function preparePcaTree(pcaTree) {
    if (!pcaTree || !pcaTree.root)
        return null;
    if (pcaTree._prepared)
        return pcaTree._prepared;
    const rawBasis = Array.isArray(pcaTree.basis)
        ? pcaTree.basis.map((b) => _decodeUnitInt8(b.b, b.s)).filter(Boolean)
        : [];
    const orthoBasis = _orthonormalizeBasisJs(rawBasis);
    const leafCounterRef = { count: 0 };
    const root = _preparePcaNode(pcaTree.root, leafCounterRef);
    const prep = {
        dim: Number(pcaTree.dim) || 256,
        vecCount: Number(pcaTree.vec_count) || 0,
        totalLeaves: leafCounterRef.count || Number(pcaTree.leaf_count) || 0,
        orthoBasis,
        root,
    };
    pcaTree._prepared = prep;
    return prep;
}
/**
 * Louver + Khanna et al. VecDB PCA halfspace range pruning for MRL-256 vector shards.
 */
export function queryPcaShardTree(vecData, queryVecs, threshold = 0.24, opts = {}) {
    const pcaTree = vecData?.pca_tree || (vecData?.root ? vecData : null);
    const totalVecs = vecData?.vecs?.length ?? pcaTree?.vec_count ?? 0;
    if (!pcaTree?.root || !queryVecs?.length || totalVecs <= 0) {
        return {
            used: false,
            totalVecs,
            activeVecs: totalVecs,
            prunedVecs: 0,
            activeMask: null,
            vecUpper: null,
            clauseActiveMasks: null,
            clauseVecUppers: null,
            totalLeaves: pcaTree?.leaf_count || 0,
            visitedLeaves: pcaTree?.leaf_count || 0,
            uniqueVisitedLeaves: pcaTree?.leaf_count || 0,
            prunedLeaves: 0,
            predicatePrunedLeaves: 0,
        };
    }
    const prep = preparePcaTree(pcaTree);
    if (!prep?.root) {
        return { used: false, totalVecs, activeVecs: totalVecs, prunedVecs: 0, predicatePrunedLeaves: 0 };
    }
    const eps = Number.isFinite(opts.eps) ? opts.eps : 1e-5;
    const vecActiveMask = opts.vecActiveMask instanceof Uint8Array ? opts.vecActiveMask : null;
    const predicates = opts.predicates || null;
    const activeNodeSet = (vecActiveMask || predicates?.hasHardPredicates) ? new Set() : null;
    let predicatePrunedLeaves = 0;
    if (activeNodeSet) {
        const vecOutcomeSet = predicates?.outcomeSet || null;
        const rawVecs = vecData?.vecs || null;
        const checkActiveSubtree = (node) => {
            if (!node)
                return false;
            if (!_pcaNodeMatchesPredicates(node, predicates)) {
                const countLeaves = (sub) => {
                    if (!sub)
                        return 0;
                    if (sub.leaf)
                        return 1;
                    return countLeaves(sub.left) + countLeaves(sub.right);
                };
                predicatePrunedLeaves += countLeaves(node);
                return false;
            }
            if (node.leaf) {
                let any = false;
                for (const vi of node.idx) {
                    if (vi < 0 || vi >= totalVecs)
                        continue;
                    if (vecActiveMask && !vecActiveMask[vi])
                        continue;
                    if (vecOutcomeSet && rawVecs?.[vi]?.o && !vecOutcomeSet.has(String(rawVecs[vi].o).trim().toUpperCase())) {
                        continue;
                    }
                    any = true;
                    break;
                }
                if (any)
                    activeNodeSet.add(node);
                else
                    predicatePrunedLeaves++;
                return any;
            }
            const lAct = checkActiveSubtree(node.left);
            const rAct = checkActiveSubtree(node.right);
            if (lAct || rAct) {
                activeNodeSet.add(node);
                return true;
            }
            return false;
        };
        checkActiveSubtree(prep.root);
    }
    const nQ = queryVecs.length;
    const activeMask = new Uint8Array(totalVecs);
    const vecUpper = new Float32Array(totalVecs);
    const clauseActiveMasks = [];
    const clauseVecUppers = [];
    const uniqueLeafIds = new Set();
    let totalClauseLeafVisits = 0;
    const kLen = prep.orthoBasis.length;
    const zqBuf = kLen > 0 ? new Float32Array(kLen) : null;
    const vecOutcomeSet = predicates?.outcomeSet || null;
    const rawVecs = vecData?.vecs || null;
    for (let qi = 0; qi < nQ; qi++) {
        const qRaw = queryVecs[qi];
        const cMask = new Uint8Array(totalVecs);
        const cUpper = new Float32Array(totalVecs);
        clauseActiveMasks.push(cMask);
        clauseVecUppers.push(cUpper);
        if (!qRaw?.length)
            continue;
        let qn2 = 0;
        for (let d = 0; d < qRaw.length; d++)
            qn2 += qRaw[d] * qRaw[d];
        if (qn2 <= 1e-18)
            continue;
        const qNorm = Math.sqrt(qn2);
        const qUnit = new Float32Array(qRaw.length);
        const invQ = 1.0 / qNorm;
        for (let d = 0; d < qRaw.length; d++)
            qUnit[d] = qRaw[d] * invQ;
        const effTau = threshold / qNorm;
        let zqNormSq = 0;
        let zqNorm = 0;
        let qPerp = 1;
        if (kLen > 0 && zqBuf) {
            for (let c = 0; c < kLen; c++) {
                const z = dotFloat(qUnit, prep.orthoBasis[c]);
                zqBuf[c] = z;
                zqNormSq += z * z;
            }
            zqNorm = Math.sqrt(zqNormSq);
            qPerp = Math.sqrt(Math.max(0, 1 - zqNormSq));
        }
        const visit = (node, pathUb) => {
            if (!node)
                return;
            if (activeNodeSet && !activeNodeSet.has(node))
                return;
            if (node.leaf) {
                let bestUb = pathUb;
                if (node.cVec) {
                    const cenUb = halfspaceMaxCos(dotFloat(qUnit, node.cVec), node.cMin, node.cMax, node.maxNorm);
                    if (cenUb < effTau - eps)
                        return;
                    if (cenUb < bestUb)
                        bestUb = cenUb;
                }
                if (kLen > 0 && node.k && zqBuf) {
                    const { mins, maxs, cen, subRad, perpRad } = node.k;
                    const dimK = Math.min(kLen, mins?.length || 0);
                    let boxUb = 0;
                    let ballDot = 0;
                    for (let c = 0; c < dimK; c++) {
                        const zc = zqBuf[c];
                        const p0 = zc * mins[c];
                        const p1 = zc * maxs[c];
                        boxUb += p0 > p1 ? p0 : p1;
                        ballDot += zc * cen[c];
                    }
                    const ballUb = ballDot + zqNorm * (subRad || 0);
                    const subUb = Math.min(boxUb, ballUb) + qPerp * (perpRad || 0);
                    if (subUb < effTau - eps)
                        return;
                    if (subUb < bestUb)
                        bestUb = subUb;
                }
                totalClauseLeafVisits++;
                uniqueLeafIds.add(node.id);
                const scaledUb = Math.min(qNorm * node.maxNorm, qNorm * bestUb);
                for (const vi of node.idx) {
                    if (vi < 0 || vi >= totalVecs)
                        continue;
                    if (vecActiveMask && !vecActiveMask[vi])
                        continue;
                    if (vecOutcomeSet && rawVecs?.[vi]?.o && !vecOutcomeSet.has(String(rawVecs[vi].o).trim().toUpperCase())) {
                        continue;
                    }
                    cMask[vi] = 1;
                    activeMask[vi] = 1;
                    if (scaledUb > cUpper[vi])
                        cUpper[vi] = scaledUb;
                    if (scaledUb > vecUpper[vi])
                        vecUpper[vi] = scaledUb;
                }
                return;
            }
            const alpha = node.uVec ? dotFloat(qUnit, node.uVec) : 0;
            if (node.left && (!activeNodeSet || activeNodeSet.has(node.left))) {
                const ubL = halfspaceMaxCos(alpha, node.lMin, node.lMax, node.lNorm);
                if (ubL >= effTau - eps) {
                    visit(node.left, ubL < pathUb ? ubL : pathUb);
                }
            }
            if (node.right && (!activeNodeSet || activeNodeSet.has(node.right))) {
                const ubR = halfspaceMaxCos(alpha, node.rMin, node.rMax, node.rNorm);
                if (ubR >= effTau - eps) {
                    visit(node.right, ubR < pathUb ? ubR : pathUb);
                }
            }
        };
        visit(prep.root, qNorm);
    }
    let activeVecs = 0;
    for (let i = 0; i < totalVecs; i++) {
        if (activeMask[i])
            activeVecs++;
    }
    return {
        used: true,
        totalVecs,
        activeVecs,
        prunedVecs: totalVecs - activeVecs,
        activeMask,
        vecUpper,
        clauseActiveMasks,
        clauseVecUppers,
        totalLeaves: prep.totalLeaves,
        visitedLeaves: nQ === 1 ? totalClauseLeafVisits : Number((totalClauseLeafVisits / nQ).toFixed(2)),
        uniqueVisitedLeaves: uniqueLeafIds.size,
        prunedLeaves: Math.max(0, prep.totalLeaves - uniqueLeafIds.size),
        predicatePrunedLeaves,
    };
}
//# sourceMappingURL=vectors-predicates.js.map