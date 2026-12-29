// Binary Hamming estimation, Capacity-Capped Chamfer MaxSim, and Two-Tier SiftMax scoring.
import { evaluateEarlyProbingTermination } from "../qbat.js";
import { evaluateKbItemPolicy } from "../../security/security-core.js";
import { dotFloat, RABITQ_ROT_SEED, RABITQ_ROT_METHOD, packBinarySignWords, hydrateShardVecIndices, queryPcaShardTree, normalizeSearchPredicates, matchesSearchPredicates, } from "./vectors-predicates.js";
const B1_SLAB_META = Symbol.for("b1SlabMeta");
function popcount32(x) {
    x = x - ((x >>> 1) & 0x55555555);
    x = (x & 0x33333333) + ((x >>> 2) & 0x33333333);
    return (Math.imul((x + (x >>> 4)) & 0x0f0f0f0f, 0x01010101) >>> 24) & 0xff;
}
export function popcountXor32(aWords, bWords) {
    const n = Math.min(aWords?.length || 0, bWords?.length || 0);
    let dist = 0;
    for (let i = 0; i < n; i++) {
        dist += popcount32((aWords[i] ^ bWords[i]) >>> 0);
    }
    return dist;
}
function popcountXor32Slab(qWords, slab, offset, nWords) {
    const n = qWords.length < nWords ? qWords.length : nWords;
    if (n === 8) {
        return (popcount32((qWords[0] ^ slab[offset]) >>> 0) +
            popcount32((qWords[1] ^ slab[offset + 1]) >>> 0) +
            popcount32((qWords[2] ^ slab[offset + 2]) >>> 0) +
            popcount32((qWords[3] ^ slab[offset + 3]) >>> 0) +
            popcount32((qWords[4] ^ slab[offset + 4]) >>> 0) +
            popcount32((qWords[5] ^ slab[offset + 5]) >>> 0) +
            popcount32((qWords[6] ^ slab[offset + 6]) >>> 0) +
            popcount32((qWords[7] ^ slab[offset + 7]) >>> 0));
    }
    let dist = 0;
    for (let i = 0; i < n; i++) {
        dist += popcount32((qWords[i] ^ slab[offset + i]) >>> 0);
    }
    return dist;
}
export function binarySignCosEstimate(aWords, bWords, dim = 256) {
    if (!dim || !aWords?.length || !bWords?.length)
        return 0;
    const hamming = popcountXor32(aWords, bWords);
    return Math.max(0, Math.cos((Math.PI * hamming) / dim));
}
export function calibratedBinaryErrorMargin(cosEst, dim = 256, baseMargin = 0.24, conformalCurve = null, boundType = "upper") {
    const c = Math.max(0, Math.min(1, Number(cosEst) || 0));
    if (conformalCurve && typeof conformalCurve === "object") {
        const arr = boundType === "lower" ? conformalCurve.lower_margins : conformalCurve.upper_margins;
        if (Array.isArray(arr) && arr.length > 0) {
            const nBins = arr.length;
            const bi = Math.min(nBins - 1, Math.max(0, Math.floor(c * nBins)));
            const rawMargin = Number(arr[bi]);
            const globalFallback = Number(boundType === "lower" ? conformalCurve.global_lower : conformalCurve.global_upper);
            const calDim = Math.max(64, Number(conformalCurve.dim) || 256);
            const dimScale = Math.sqrt(calDim / Math.max(64, dim));
            const chosen = Number.isFinite(rawMargin) && rawMargin >= 0
                ? rawMargin
                : (Number.isFinite(globalFallback) && globalFallback >= 0 ? globalFallback : null);
            if (chosen !== null) {
                return Math.min(0.35, chosen * dimScale);
            }
        }
    }
    const sinEst = Math.sqrt(Math.max(0, 1 - c * c));
    const dimScale = Math.sqrt(256 / Math.max(64, dim));
    return Math.min(0.29, baseMargin * (0.58 + 0.62 * sinEst) * dimScale);
}
export function facetToVecReason(bestFacet) {
    if (bestFacet === "trap")
        return "Trap Match";
    if (bestFacet === "problems")
        return "Problem-Hook Match";
    if (bestFacet === "mastery")
        return "L1 Mastery Match";
    if (bestFacet === "chapter")
        return "Chapter Match";
    if (bestFacet === "pattern")
        return "Pattern Match";
    return "";
}
let _chamferScratchCap = 0;
let _chamferPairSims = new Float64Array(0);
let _chamferPairQi = new Int32Array(0);
let _chamferPairDi = new Int32Array(0);
function ensureChamferPairScratch(needed) {
    if (needed <= _chamferScratchCap)
        return;
    let nextCap = Math.max(256, _chamferScratchCap || 256);
    while (nextCap < needed)
        nextCap <<= 1;
    _chamferScratchCap = nextCap;
    _chamferPairSims = new Float64Array(nextCap);
    _chamferPairQi = new Int32Array(nextCap);
    _chamferPairDi = new Int32Array(nextCap);
}
/**
 * Capacity-Capped + Boilerplate-Spike-Resilient + Cardinality-Calibrated Multi-Vector MaxSim.
 */
/** Default temperature τ for mean-calibrated Smooth-MaxSim LogSumExp (arXiv:2604.05253). */
export const SMOOTH_MAX_DEFAULT_TEMP = 0.20;
/** Default blend factor β ∈ [0, 1] between hard MaxSim and mean-calibrated LSE. */
export const SMOOTH_MAX_DEFAULT_BLEND = 0.35;
export function scoreChamferMultiVec(queryVecs, docVecs, opts = {}) {
    const nQ = queryVecs?.length || 0;
    const nDoc = docVecs?.length || 0;
    if (!nQ || !nDoc) {
        return {
            chamfer: 0,
            rawChamfer: 0,
            cappedChamfer: 0,
            peakSim: 0,
            minClauseSim: 0,
            clauseRisk: 0,
            clauseSims: [],
            bestFacet: "",
            vecReason: "",
            spikeFlagged: false,
            maxWinnerShare: 0,
            cardinalityScale: 1,
            hubAdjusted: false,
            negPenalty: 0,
            signedApplied: false,
            smoothApplied: false,
        };
    }
    const getFloat = (dv) => {
        if (!dv)
            return null;
        if (typeof dv === "object" && "d" in dv)
            return dv.d || null;
        return dv.length ? dv : null;
    };
    const getFacet = (dv) => (dv && dv.f ? dv.f : "concept");
    const useHubPenalty = opts.hubPenalty !== false;
    const rawHubLambda = opts.hubLambda !== undefined ? Number(opts.hubLambda) : 0.5;
    const hubLambda = Number.isFinite(rawHubLambda) && rawHubLambda > 0 ? Math.min(2.0, rawHubLambda) : 0;
    const docFloats = new Array(nDoc);
    const docFacets = new Array(nDoc);
    const docHubPens = new Float32Array(nDoc);
    let hubAdjusted = false;
    for (let di = 0; di < nDoc; di++) {
        const dv = docVecs[di];
        docFloats[di] = getFloat(dv);
        docFacets[di] = getFacet(dv);
        if (useHubPenalty && hubLambda > 0 && dv && typeof dv === "object" && "h" in dv) {
            const rawH = Number(dv.h);
            if (Number.isFinite(rawH) && rawH > 0) {
                docHubPens[di] = hubLambda * Math.min(0.5, rawH);
                hubAdjusted = true;
            }
        }
    }
    const rawSigns = opts.signedMaxSim !== false && Array.isArray(opts.clauseSigns) && opts.clauseSigns.length === nQ
        ? opts.clauseSigns
        : null;
    const negMask = new Uint8Array(nQ);
    const posIndices = [];
    const negIndices = [];
    if (rawSigns) {
        for (let qi = 0; qi < nQ; qi++) {
            if (Number(rawSigns[qi]) < 0) {
                negMask[qi] = 1;
                negIndices.push(qi);
            }
            else {
                posIndices.push(qi);
            }
        }
    }
    else {
        for (let qi = 0; qi < nQ; qi++)
            posIndices.push(qi);
    }
    const hasNegClauses = negIndices.length > 0;
    const nPos = posIndices.length;
    const rawWeights = Array.isArray(opts.clauseWeights) && opts.clauseWeights.length === nQ
        ? opts.clauseWeights
        : null;
    const hasClauseWeights = Boolean(rawWeights);
    const cWeights = new Float32Array(nQ);
    for (let qi = 0; qi < nQ; qi++) {
        cWeights[qi] = rawWeights && Number.isFinite(Number(rawWeights[qi])) && Number(rawWeights[qi]) > 0
            ? Number(rawWeights[qi])
            : 1.0;
    }
    const rowTop1 = new Float32Array(nQ);
    const rowTop2Mean = new Float32Array(nQ);
    const unconstrainedWins = new Int32Array(nDoc);
    const useBoundedPairs = nPos >= 2 && nDoc >= 2;
    let pairCount = 0;
    if (useBoundedPairs) {
        ensureChamferPairScratch(nPos * nDoc);
    }
    const pairSims = _chamferPairSims;
    const pairQi = _chamferPairQi;
    const pairDi = _chamferPairDi;
    const smoothTau = Number.isFinite(Number(opts.smoothMaxTemp)) ? Number(opts.smoothMaxTemp) : 0;
    const smoothBeta = Number.isFinite(Number(opts.smoothMaxBlend))
        ? Math.max(0, Math.min(1, Number(opts.smoothMaxBlend)))
        : 0;
    const useSmoothMax = smoothTau > 0 && smoothBeta > 0 && nDoc >= 2;
    const clauseLse = useSmoothMax ? new Float32Array(nQ) : null;
    const tmpClauseSims = useSmoothMax ? new Float64Array(nDoc) : null;
    let peakSim = 0;
    let bestFacet = "";
    let bestFacetSim = -1;
    for (let qi = 0; qi < nQ; qi++) {
        const qv = queryVecs[qi];
        const isNeg = negMask[qi] === 1;
        let m1 = 0;
        let m2 = 0;
        let bestDi = -1;
        let validSimCnt = 0;
        for (let di = 0; di < nDoc; di++) {
            const vec = docFloats[di];
            if (!vec)
                continue;
            const dVal = dotFloat(qv, vec);
            if (!Number.isFinite(dVal))
                continue;
            const rawSim = Math.max(0, dVal);
            const hPen = docHubPens[di];
            // Do not soften negation penalties on hub vectors matching excluded concepts.
            const sim = !isNeg && hPen > 0 ? Math.max(0, rawSim - hPen) : rawSim;
            if (tmpClauseSims && !isNeg) {
                tmpClauseSims[validSimCnt++] = sim;
            }
            if (sim > m1) {
                m2 = m1;
                m1 = sim;
                bestDi = di;
            }
            else if (sim > m2) {
                m2 = sim;
            }
            if (!isNeg && sim > bestFacetSim) {
                bestFacetSim = sim;
                bestFacet = docFacets[di];
            }
            if (useBoundedPairs && !isNeg) {
                pairSims[pairCount] = sim;
                pairQi[pairCount] = qi;
                pairDi[pairCount] = di;
                pairCount++;
            }
        }
        if (clauseLse && tmpClauseSims && !isNeg && validSimCnt > 0) {
            let expSum = 0;
            for (let k = 0; k < validSimCnt; k++) {
                expSum += Math.exp((tmpClauseSims[k] - m1) / smoothTau);
            }
            // Mean-calibrated LogSumExp satisfies lse <= m1, preserving Stage-A upper-bound soundness.
            clauseLse[qi] = Math.max(0, Math.min(m1, m1 + smoothTau * Math.log(expSum / validSimCnt)));
        }
        rowTop1[qi] = m1;
        rowTop2Mean[qi] = nDoc >= 2 ? 0.5 * (m1 + m2) : m1;
        if (!isNeg) {
            if (bestDi >= 0)
                unconstrainedWins[bestDi] += 1;
            if (m1 > peakSim)
                peakSim = m1;
        }
    }
    let totalPosW = 0;
    let maxPosW = 0;
    for (let p = 0; p < nPos; p++) {
        const w = cWeights[posIndices[p]];
        totalPosW += w;
        if (w > maxPosW)
            maxPosW = w;
    }
    if (totalPosW <= 0)
        totalPosW = Math.max(1, nPos);
    let rawMean = 0;
    let top2Mean = 0;
    for (let p = 0; p < nPos; p++) {
        const qi = posIndices[p];
        rawMean += cWeights[qi] * rowTop1[qi];
        top2Mean += cWeights[qi] * rowTop2Mean[qi];
    }
    rawMean /= totalPosW;
    top2Mean /= totalPosW;
    let maxUnconstrainedWins = 0;
    for (let di = 0; di < nDoc; di++) {
        if (unconstrainedWins[di] > maxUnconstrainedWins) {
            maxUnconstrainedWins = unconstrainedWins[di];
        }
    }
    const maxWinnerShare = nPos > 0 ? maxUnconstrainedWins / nPos : 0;
    const spikeFlagged = Boolean((nPos >= 3 && nDoc >= 3 && maxWinnerShare >= 0.75) ||
        (nPos === 2 && nDoc >= 4 && maxWinnerShare >= 0.99));
    let cappedMean = rawMean;
    let cappedPeak = peakSim;
    let cappedMin = nPos > 0 ? (rowTop1[posIndices[0]] || 0) : 0;
    for (let p = 1; p < nPos; p++) {
        const v = rowTop1[posIndices[p]];
        if (v < cappedMin)
            cappedMin = v;
    }
    let qClauseScores = rowTop1;
    if (useBoundedPairs) {
        const cap = opts.maxWinsPerDocVec ?? Math.max(1, Math.ceil(nPos / 2));
        const m = pairCount;
        for (let start = (m >>> 1) - 1; start >= 0; start--) {
            let i = start;
            const sim = pairSims[i];
            const qi = pairQi[i];
            const di = pairDi[i];
            const half = m >>> 1;
            while (i < half) {
                let best = (i << 1) + 1;
                const right = best + 1;
                if (right < m &&
                    (pairSims[right] > pairSims[best] ||
                        (pairSims[right] === pairSims[best] &&
                            (pairQi[right] < pairQi[best] || (pairQi[right] === pairQi[best] && pairDi[right] < pairDi[best]))))) {
                    best = right;
                }
                if (sim > pairSims[best] ||
                    (sim === pairSims[best] && (qi < pairQi[best] || (qi === pairQi[best] && di < pairDi[best])))) {
                    break;
                }
                pairSims[i] = pairSims[best];
                pairQi[i] = pairQi[best];
                pairDi[i] = pairDi[best];
                i = best;
            }
            pairSims[i] = sim;
            pairQi[i] = qi;
            pairDi[i] = di;
        }
        const qAssigned = new Uint8Array(nQ);
        const qScore = new Float32Array(rowTop1);
        const dWins = new Int32Array(nDoc);
        let assignedCnt = 0;
        let heapLen = m;
        while (heapLen > 0 && assignedCnt < nPos) {
            const topSim = pairSims[0];
            const topQi = pairQi[0];
            const topDi = pairDi[0];
            heapLen--;
            if (heapLen > 0) {
                const sim = pairSims[heapLen];
                const qi = pairQi[heapLen];
                const di = pairDi[heapLen];
                let i = 0;
                const half = heapLen >>> 1;
                while (i < half) {
                    let best = (i << 1) + 1;
                    const right = best + 1;
                    if (right < heapLen &&
                        (pairSims[right] > pairSims[best] ||
                            (pairSims[right] === pairSims[best] &&
                                (pairQi[right] < pairQi[best] || (pairQi[right] === pairQi[best] && pairDi[right] < pairDi[best]))))) {
                        best = right;
                    }
                    if (sim > pairSims[best] ||
                        (sim === pairSims[best] && (qi < pairQi[best] || (qi === pairQi[best] && di < pairDi[best])))) {
                        break;
                    }
                    pairSims[i] = pairSims[best];
                    pairQi[i] = pairQi[best];
                    pairDi[i] = pairDi[best];
                    i = best;
                }
                pairSims[i] = sim;
                pairQi[i] = qi;
                pairDi[i] = di;
            }
            if (qAssigned[topQi] || dWins[topDi] >= cap)
                continue;
            qAssigned[topQi] = 1;
            qScore[topQi] = topSim;
            dWins[topDi] += 1;
            assignedCnt++;
        }
        if (assignedCnt < nPos) {
            for (let p = 0; p < nPos; p++) {
                const qi = posIndices[p];
                if (!qAssigned[qi])
                    qScore[qi] = rowTop2Mean[qi];
            }
        }
        qClauseScores = qScore;
        let cSum = 0;
        cappedPeak = 0;
        cappedMin = Infinity;
        let coreClauseMin = Infinity;
        const coreThresh = maxPosW * 0.72;
        for (let p = 0; p < nPos; p++) {
            const qi = posIndices[p];
            cSum += cWeights[qi] * qScore[qi];
            if (qScore[qi] > cappedPeak)
                cappedPeak = qScore[qi];
            if (qScore[qi] < cappedMin)
                cappedMin = qScore[qi];
            if (cWeights[qi] >= coreThresh && qScore[qi] < coreClauseMin)
                coreClauseMin = qScore[qi];
        }
        if (hasClauseWeights && Number.isFinite(coreClauseMin)) {
            cappedMin = coreClauseMin;
        }
        if (!Number.isFinite(cappedMin))
            cappedMin = 0;
        cappedMean = cSum / totalPosW;
        if (spikeFlagged) {
            cappedMean = 0.55 * cappedMean + 0.45 * top2Mean;
            cappedPeak = 0.7 * cappedPeak + 0.3 * top2Mean;
            cappedMin = Math.min(cappedMin, top2Mean);
        }
    }
    // Smooth-MaxSim blend (arXiv:2604.05253): dampens isolated outlier facet spikes while staying <= hard MaxSim.
    let smoothApplied = false;
    if (useSmoothMax && clauseLse && nPos > 0) {
        const smoothed = new Float32Array(qClauseScores);
        let sSum = 0;
        let sPeak = 0;
        let sMin = Infinity;
        for (let p = 0; p < nPos; p++) {
            const qi = posIndices[p];
            const baseV = qClauseScores[qi];
            const targetV = Math.min(baseV, clauseLse[qi]);
            const blended = (1 - smoothBeta) * baseV + smoothBeta * targetV;
            smoothed[qi] = blended;
            sSum += cWeights[qi] * blended;
            if (blended > sPeak)
                sPeak = blended;
            if (blended < sMin)
                sMin = blended;
        }
        qClauseScores = smoothed;
        cappedMean = Math.min(cappedMean, sSum / totalPosW);
        cappedPeak = Math.min(cappedPeak, sPeak);
        cappedMin = Number.isFinite(sMin) ? Math.min(cappedMin, sMin) : cappedMin;
        smoothApplied = true;
    }
    let downsideDev = 0;
    if (nPos >= 2) {
        let qRawMean = 0;
        for (let p = 0; p < nPos; p++) {
            const qi = posIndices[p];
            qRawMean += cWeights[qi] * qClauseScores[qi];
        }
        qRawMean /= totalPosW;
        let downSq = 0;
        for (let p = 0; p < nPos; p++) {
            const qi = posIndices[p];
            const drop = Math.max(0, qRawMean - qClauseScores[qi]);
            downSq += cWeights[qi] * drop * drop;
        }
        downsideDev = Math.sqrt(downSq / totalPosW);
    }
    let negPenalty = 0;
    if (hasNegClauses) {
        const rawNegLambda = opts.negLambda !== undefined ? Number(opts.negLambda) : 0.45;
        const negLambda = Number.isFinite(rawNegLambda) && rawNegLambda > 0 ? Math.min(1.5, rawNegLambda) : 0;
        const rawNegMargin = opts.negMargin !== undefined ? Number(opts.negMargin) : 0.32;
        const negMargin = Number.isFinite(rawNegMargin) ? Math.max(0, Math.min(0.95, rawNegMargin)) : 0.32;
        if (negLambda > 0) {
            let negW = 0;
            let negSum = 0;
            for (const qi of negIndices) {
                const excess = Math.max(0, rowTop1[qi] - negMargin);
                negW += cWeights[qi];
                negSum += cWeights[qi] * excess;
            }
            if (negW > 0) {
                negPenalty = negLambda * (negSum / negW);
            }
        }
    }
    const rawAlpha = Number(opts.cardinalityAlpha ?? 0.035);
    const alpha = Number.isFinite(rawAlpha) && rawAlpha >= 0 ? rawAlpha : 0;
    const riskLambda = opts.riskLambda ?? 0.25;
    const cardinalityScale = opts.cardinalityNorm === false || nDoc <= 8
        ? 1.0
        : 1.0 / (1.0 + alpha * Math.log2(nDoc / 4));
    const rawChamfer = nPos > 1 ? 0.45 * peakSim + 0.55 * rawMean : (nPos === 1 ? peakSim : 0);
    const posCapped = nPos > 1
        ? Math.max(0, 0.25 * cappedPeak + 0.55 * cappedMean + 0.20 * cappedMin - riskLambda * downsideDev)
        : (nPos === 1 ? cappedPeak : 0);
    const baseCapped = negPenalty > 0 ? Math.max(0, posCapped - negPenalty) : posCapped;
    const chamfer = baseCapped * cardinalityScale;
    return {
        chamfer,
        rawChamfer,
        cappedChamfer: baseCapped,
        peakSim,
        minClauseSim: cappedMin,
        clauseRisk: downsideDev,
        clauseSims: Array.from(qClauseScores),
        bestFacet,
        vecReason: facetToVecReason(bestFacet),
        spikeFlagged,
        maxWinnerShare,
        cardinalityScale,
        hubAdjusted,
        negPenalty: Number(negPenalty.toFixed(6)),
        signedApplied: hasNegClauses,
        smoothApplied,
    };
}
export function siftMaxEstimateBinary({ queryVecs, qSignWords, queryPairCos = null, docVecs, dim = 256, boundMargin = 0.24, conformalCurve = null, docVecIndices = null, clauseActiveMasks = null, pcaPrunedFloor = 0, b1Rot = RABITQ_ROT_METHOD, b1RotSeed = RABITQ_ROT_SEED, clauseSigns = null, signedMaxSim = true, }) {
    if (!queryVecs?.length || !docVecs?.length || !Number.isFinite(Number(dim)) || Number(dim) <= 0) {
        return { binEst: 0, binUpper: 0, clauseUppers: [] };
    }
    const nQ = queryVecs.length;
    const nDoc = docVecs.length;
    const shouldRotate = b1Rot !== "none" && b1Rot !== false;
    const qSigns = qSignWords || queryVecs.map(v => packBinarySignWords(v, { rotate: shouldRotate, seed: b1RotSeed }));
    const clauseEsts = new Float32Array(nQ);
    const clauseUppers = new Float32Array(nQ);
    const useMask = Boolean(Array.isArray(clauseActiveMasks) &&
        Array.isArray(docVecIndices) &&
        docVecIndices.length === nDoc);
    for (let qi = 0; qi < nQ; qi++) {
        const qs = qSigns[qi];
        const cMask = useMask ? clauseActiveMasks[qi] : null;
        let maxB = 0;
        let maxUpper = 0;
        let evalCount = 0;
        for (let di = 0; di < nDoc; di++) {
            if (cMask) {
                const vi = docVecIndices[di];
                if (vi !== undefined && cMask[vi] === 0)
                    continue;
            }
            const dv = docVecs[di];
            if (!dv)
                continue;
            evalCount++;
            let bSim = 0;
            const meta = dv[B1_SLAB_META];
            if (meta && meta.ready[dv._idx] === 1 && dv._b1Offset >= 0 && qs?.length && dim) {
                const hamming = popcountXor32Slab(qs, meta.slab, dv._b1Offset, dv._b1Words);
                bSim = Math.max(0, Math.cos((Math.PI * hamming) / dim));
            }
            else {
                if (Array.isArray(dv) || ArrayBuffer.isView(dv)) {
                    const arr = dv;
                    let badFloat = false;
                    for (let k = 0; k < arr.length; k++) {
                        if (!Number.isFinite(Number(arr[k]))) {
                            badFloat = true;
                            break;
                        }
                    }
                    if (badFloat)
                        continue;
                }
                const b1 = dv.b1;
                bSim = b1 ? binarySignCosEstimate(qs, b1, dim) : 0;
            }
            if (!Number.isFinite(bSim))
                bSim = 0;
            if (bSim > maxB)
                maxB = bSim;
            const errMargin = calibratedBinaryErrorMargin(bSim, dim, boundMargin, conformalCurve, "upper");
            const upper = Math.min(1.0, bSim + errMargin);
            if (upper > maxUpper)
                maxUpper = upper;
        }
        clauseEsts[qi] = maxB;
        clauseUppers[qi] = evalCount === 0 && cMask && pcaPrunedFloor > 0
            ? Math.min(1.0, pcaPrunedFloor)
            : maxUpper;
    }
    if (nQ >= 2) {
        for (let qi = 0; qi < nQ; qi++) {
            for (let qj = 0; qj < nQ; qj++) {
                if (qi === qj)
                    continue;
                const cij = queryPairCos ? queryPairCos[qi][qj] : dotFloat(queryVecs[qi], queryVecs[qj]);
                if (cij <= 0.35)
                    continue;
                const uJ = clauseUppers[qj];
                const lowerMargin = calibratedBinaryErrorMargin(clauseEsts[qj], dim, boundMargin, conformalCurve, "lower");
                const lJ = Math.max(0, clauseEsts[qj] - lowerMargin);
                const sinJ = Math.sqrt(Math.max(0, 1 - lJ * lJ));
                const sinC = Math.sqrt(Math.max(0, 1 - cij * cij));
                const propUpper = Math.min(1.0, uJ * cij + sinJ * sinC);
                if (propUpper < clauseUppers[qi]) {
                    clauseUppers[qi] = propUpper;
                }
            }
        }
    }
    const rawSigns = signedMaxSim !== false && Array.isArray(clauseSigns) && clauseSigns.length === nQ
        ? clauseSigns
        : null;
    const posIndices = [];
    for (let qi = 0; qi < nQ; qi++) {
        if (!rawSigns || Number(rawSigns[qi]) >= 0)
            posIndices.push(qi);
    }
    const nPos = posIndices.length;
    let binPeak = 0;
    let binSum = 0;
    let upperPeak = 0;
    let upperSum = 0;
    for (let p = 0; p < nPos; p++) {
        const qi = posIndices[p];
        binSum += clauseEsts[qi];
        if (clauseEsts[qi] > binPeak)
            binPeak = clauseEsts[qi];
        upperSum += clauseUppers[qi];
        if (clauseUppers[qi] > upperPeak)
            upperPeak = clauseUppers[qi];
    }
    const binEst = nPos > 1 ? 0.45 * binPeak + 0.55 * (binSum / nPos) : (nPos === 1 ? binPeak : 0);
    const binUpper = nPos > 1
        ? Math.min(1.0, 0.45 * upperPeak + 0.55 * (upperSum / nPos))
        : (nPos === 1 ? Math.min(1.0, upperPeak) : 0);
    return { binEst, binUpper, clauseUppers: Array.from(clauseUppers) };
}
export function siftMaxScoreItem({ queryVecs, qSignWords, queryPairCos = null, docVecs, dim = 256, boundMargin = 0.24, conformalCurve = null, pruneFloor = 0.24, forceExact = false, chamferOpts = {}, }) {
    if (!queryVecs?.length || !docVecs?.length) {
        return { chamfer: 0, vecReason: "", binEst: 0, binUpper: 0, pruned: false, refined: false };
    }
    const est = siftMaxEstimateBinary({
        queryVecs,
        qSignWords,
        queryPairCos,
        docVecs,
        dim,
        boundMargin,
        conformalCurve,
        clauseSigns: chamferOpts?.clauseSigns ?? null,
        signedMaxSim: chamferOpts?.signedMaxSim,
    });
    if (!forceExact && est.binUpper < pruneFloor) {
        return { chamfer: 0, vecReason: "", binEst: est.binEst, binUpper: est.binUpper, pruned: true, refined: false };
    }
    const exact = scoreChamferMultiVec(queryVecs, docVecs, chamferOpts);
    return {
        ...exact,
        binEst: est.binEst,
        binUpper: est.binUpper,
        pruned: false,
        refined: true,
    };
}
function makeTailPrng(queryVecs, entriesLen, maxRefinements, explicitSeed) {
    let h = 2166136261 >>> 0;
    if (explicitSeed !== undefined && explicitSeed !== null && Number.isFinite(Number(explicitSeed))) {
        h = (Number(explicitSeed) >>> 0) || 0x9E3779B9;
    }
    else {
        h ^= (entriesLen >>> 0);
        h = Math.imul(h, 16777619) >>> 0;
        h ^= (maxRefinements >>> 0);
        h = Math.imul(h, 16777619) >>> 0;
        const q0 = queryVecs?.[0];
        if (q0 && q0.length) {
            const step = Math.max(1, Math.floor(q0.length / 16));
            for (let i = 0; i < q0.length; i += step) {
                const qInt = Math.round(Number(q0[i] || 0) * 10000);
                h ^= (qInt >>> 0);
                h = Math.imul(h, 16777619) >>> 0;
            }
        }
        if (!h)
            h = 0x9E3779B9;
    }
    return () => {
        h = (h ^ ((h << 13) >>> 0)) >>> 0;
        h = (h ^ (h >>> 17)) >>> 0;
        h = (h ^ ((h << 5) >>> 0)) >>> 0;
        return ((h >>> 0) + 0.5) / 4294967296;
    };
}
export function computePpsInclusionProbs(weights = [], budget = 1) {
    const m = weights.length;
    const pi = new Float64Array(m);
    if (!m || budget <= 0)
        return pi;
    const kTarget = Math.min(m, budget);
    if (kTarget >= m) {
        pi.fill(1.0);
        return pi;
    }
    const active = new Uint8Array(m).fill(1);
    let remK = kTarget;
    for (let iter = 0; iter < m; iter++) {
        let wSum = 0;
        for (let i = 0; i < m; i++) {
            if (active[i]) {
                const rawW = Number(weights[i]);
                wSum += Math.max(1e-12, Number.isFinite(rawW) && rawW > 0 ? rawW : 0);
            }
        }
        if (wSum <= 0 || remK <= 0)
            break;
        let cappedAny = false;
        for (let i = 0; i < m; i++) {
            if (!active[i])
                continue;
            const rawW = Number(weights[i]);
            const w = Math.max(1e-12, Number.isFinite(rawW) && rawW > 0 ? rawW : 0);
            const p = (remK * w) / wSum;
            if (p >= 1.0 - 1e-12) {
                pi[i] = 1.0;
                active[i] = 0;
                remK -= 1;
                cappedAny = true;
            }
        }
        if (!cappedAny) {
            for (let i = 0; i < m; i++) {
                if (active[i]) {
                    const rawW = Number(weights[i]);
                    const w = Math.max(1e-12, Number.isFinite(rawW) && rawW > 0 ? rawW : 0);
                    pi[i] = Math.min(1.0, (remK * w) / wSum);
                }
            }
            break;
        }
    }
    return pi;
}
export function sampleTailHorvitzThompson(tailPool = [], sampleK = 0, { tailTemp = 4.0, randFn = Math.random } = {}) {
    const m = tailPool.length;
    const k = Math.min(m, Math.max(0, Math.floor(sampleK)));
    if (!m || k <= 0) {
        return { sampledIndices: new Set(), piByIdx: new Float64Array(m) };
    }
    if (k >= m) {
        const sampledIndices = new Set(Array.from({ length: m }, (_, i) => i));
        const piByIdx = new Float64Array(m).fill(1.0);
        return { sampledIndices, piByIdx };
    }
    let maxFiniteBinEst = -Infinity;
    let hasFinite = false;
    let hasPosInf = false;
    for (let i = 0; i < m; i++) {
        const be = Number(tailPool[i]?.binEst ?? 0);
        if (Number.isFinite(be)) {
            hasFinite = true;
            if (be > maxFiniteBinEst)
                maxFiniteBinEst = be;
        }
        else if (be === Infinity) {
            hasPosInf = true;
        }
    }
    const baseMax = hasFinite ? maxFiniteBinEst : 0;
    const maxBinEst = hasPosInf ? baseMax + 20 : baseMax;
    const beta = Math.max(0, Number.isFinite(Number(tailTemp)) ? Number(tailTemp) : 0);
    const weights = new Float64Array(m);
    for (let i = 0; i < m; i++) {
        const rawBe = Number(tailPool[i]?.binEst ?? 0);
        if (rawBe === Infinity) {
            weights[i] = Math.exp(20);
        }
        else if (!Number.isFinite(rawBe)) {
            weights[i] = 1e-12;
        }
        else {
            weights[i] = Math.exp(Math.max(-20, Math.min(20, beta * (rawBe - maxBinEst))));
        }
    }
    const piByIdx = computePpsInclusionProbs(weights, k);
    const perm = Array.from({ length: m }, (_, i) => i);
    for (let i = m - 1; i > 0; i--) {
        const j = Math.floor(randFn() * (i + 1));
        const tmp = perm[i];
        perm[i] = perm[j];
        perm[j] = tmp;
    }
    const u = Math.min(0.999999999999, Math.max(0, randFn()));
    const sampledIndices = new Set();
    let cum = 0;
    let nextSlot = 0;
    for (let pIdx = 0; pIdx < m && nextSlot < k; pIdx++) {
        const origIdx = perm[pIdx];
        cum = pIdx === m - 1 ? k : cum + piByIdx[origIdx];
        const target = u + nextSlot;
        if (target < cum - 1e-12 || (pIdx === m - 1 && nextSlot < k)) {
            sampledIndices.add(origIdx);
            nextSlot++;
        }
    }
    return { sampledIndices, piByIdx };
}
function quickSelectTopK(arr, k, cmp) {
    const n = arr.length;
    if (k <= 0 || k >= n)
        return;
    let lo = 0;
    let hi = n - 1;
    while (lo < hi) {
        const mid = (lo + hi) >>> 1;
        if (cmp(arr[mid], arr[lo]) < 0) {
            const t = arr[mid];
            arr[mid] = arr[lo];
            arr[lo] = t;
        }
        if (cmp(arr[hi], arr[lo]) < 0) {
            const t = arr[hi];
            arr[hi] = arr[lo];
            arr[lo] = t;
        }
        if (cmp(arr[mid], arr[hi]) > 0) {
            const t = arr[mid];
            arr[mid] = arr[hi];
            arr[hi] = t;
        }
        const pivot = arr[mid];
        let lt = lo;
        let i = lo;
        let gt = hi;
        while (i <= gt) {
            const c = cmp(arr[i], pivot);
            if (c < 0) {
                const t = arr[lt];
                arr[lt] = arr[i];
                arr[i] = t;
                lt++;
                i++;
            }
            else if (c > 0) {
                const t = arr[i];
                arr[i] = arr[gt];
                arr[gt] = t;
                gt--;
            }
            else {
                i++;
            }
        }
        if (k <= lt)
            hi = lt - 1;
        else if (k > gt + 1)
            lo = gt + 1;
        else
            break;
    }
}
export function computeSiftMaxStageA(entries = [], { queryVecs = null, qSignWords = null, dim = 256, boundMargin = 0.24, conformalCurve = null, basePruneFloor = 0.24, topKCutoff = 20, maxRefinements = 220, tailReserveRatio = 0.12, usePcaTree = true, pcaThreshold = undefined, predicates = null, policy = undefined, outcomeFilter = "", subjectFilter = null, activeSearchSubj = "all", includeMisc = true, dateFrom = "", dateTo = "", recencyDays = 0, referenceDate = null, exam = "", examFilter = null, activeExam = "", stage = "", stages = null, stageFilter = null, stageMask = 0, syllabusNode = "", syllabusNodes = null, syllabusMask = 0, curriculumStrict = false, getDocVecs = (e) => e.docVecs, isForceExact = (e) => Boolean(e.forceExact || e.bm > 0), chamferOpts = null, clauseSigns = null, signedMaxSim = undefined, } = {}) {
    const safeEntries = Array.isArray(entries) ? entries : [];
    const safeQueryVecs = Array.isArray(queryVecs) ? queryVecs : [];
    const nQ = safeQueryVecs.length;
    const effSignedMaxSim = signedMaxSim !== false && chamferOpts?.signedMaxSim !== false;
    const effClauseSigns = effSignedMaxSim
        ? (Array.isArray(clauseSigns) && clauseSigns.length === nQ
            ? clauseSigns
            : Array.isArray(chamferOpts?.clauseSigns) && chamferOpts.clauseSigns.length === nQ
                ? chamferOpts.clauseSigns
                : null)
        : null;
    const hasExplicitPreds = Boolean(predicates ||
        outcomeFilter ||
        subjectFilter ||
        dateFrom ||
        dateTo ||
        Number(recencyDays || 0) > 0 ||
        (activeSearchSubj && activeSearchSubj !== "all") ||
        includeMisc === false ||
        exam ||
        examFilter ||
        activeExam ||
        stage ||
        stages ||
        stageFilter ||
        Number(stageMask || 0) > 0 ||
        syllabusNode ||
        syllabusNodes ||
        Number(syllabusMask || 0) > 0 ||
        curriculumStrict);
    const effPredicates = predicates
        ? predicates
        : (hasExplicitPreds || policy !== false)
            ? normalizeSearchPredicates({
                outcomeFilter,
                subjectFilter,
                activeSearchSubj: hasExplicitPreds ? activeSearchSubj : "all",
                includeMisc: hasExplicitPreds ? includeMisc : true,
                dateFrom,
                dateTo,
                recencyDays,
                referenceDate,
                policy,
                exam,
                examFilter,
                activeExam,
                stage,
                stages,
                stageFilter,
                stageMask,
                syllabusNode,
                syllabusNodes,
                syllabusMask,
                curriculumStrict,
            })
            : null;
    const entryPredPass = new Uint8Array(safeEntries.length);
    const predicateVecMaskByShard = new Map();
    let predicatePrunedCount = 0;
    let policyPrunedCount = 0;
    if (effPredicates?.hasHardPredicates || effPredicates?.policy?.enforced) {
        for (let i = 0; i < safeEntries.length; i++) {
            const e = safeEntries[i];
            const target = e?.it || e;
            if (effPredicates.policy?.enforced) {
                const polVerdict = evaluateKbItemPolicy(target, effPredicates.policy);
                if (!polVerdict.allowed) {
                    policyPrunedCount++;
                    predicatePrunedCount++;
                    continue;
                }
            }
            const ok = effPredicates.hasHardPredicates ? matchesSearchPredicates(target, effPredicates) : true;
            if (ok) {
                entryPredPass[i] = 1;
                const vd = e?.vecData;
                const vIndices = Array.isArray(e?.vecIndices) ? e.vecIndices : null;
                if (vd && vIndices?.length && vd.vecs?.length) {
                    let mask = predicateVecMaskByShard.get(vd);
                    if (!mask) {
                        mask = new Uint8Array(vd.vecs.length);
                        predicateVecMaskByShard.set(vd, mask);
                    }
                    for (const vi of vIndices) {
                        if (vi >= 0 && vi < mask.length)
                            mask[vi] = 1;
                    }
                }
            }
            else {
                predicatePrunedCount++;
            }
        }
    }
    else {
        entryPredPass.fill(1);
    }
    const defaultRotSeed = Number(conformalCurve?.rot_seed) || RABITQ_ROT_SEED;
    const defaultShouldRotate = conformalCurve?.rotation !== "none";
    const qSignsDefault = qSignWords || safeQueryVecs.map((v) => packBinarySignWords(v, { rotate: defaultShouldRotate, seed: defaultRotSeed }));
    const qSignsByRotCache = new Map();
    const resolveQSignsForEntry = (entry) => {
        const vd = entry?.vecData;
        if (!vd || (vd.b1_rot === undefined && vd.b1_rot_seed === undefined)) {
            return qSignsDefault;
        }
        const wantRotate = vd.b1_rot !== "none" && vd.b1_rot !== false;
        const wantSeed = Number(vd.b1_rot_seed) || defaultRotSeed;
        if (wantRotate === defaultShouldRotate && (!wantRotate || wantSeed === defaultRotSeed)) {
            return qSignsDefault;
        }
        const key = wantRotate ? `rot:${wantSeed}` : "raw";
        if (!qSignsByRotCache.has(key)) {
            qSignsByRotCache.set(key, safeQueryVecs.map((v) => packBinarySignWords(v, { rotate: wantRotate, seed: wantSeed })));
        }
        return qSignsByRotCache.get(key);
    };
    const queryPairCos = nQ >= 2
        ? safeQueryVecs.map((a) => safeQueryVecs.map((b) => dotFloat(a, b)))
        : null;
    const effPcaThreshold = Number.isFinite(pcaThreshold) ? pcaThreshold : basePruneFloor;
    const pcaShardCache = new Map();
    let pcaVecsPruned = 0;
    let pcaVecsTotal = 0;
    let pcaLeavesVisited = 0;
    let pcaLeavesTotal = 0;
    let pcaPredicatePrunedLeaves = 0;
    const getPcaInfo = (vecData) => {
        if (!usePcaTree || !vecData?.pca_tree?.root)
            return null;
        if (pcaShardCache.has(vecData))
            return pcaShardCache.get(vecData);
        const vecActiveMask = predicateVecMaskByShard.get(vecData) || null;
        const res = nQ > 0
            ? queryPcaShardTree(vecData, safeQueryVecs, effPcaThreshold, {
                vecActiveMask,
                predicates: effPredicates,
            })
            : null;
        pcaShardCache.set(vecData, res);
        if (res?.used) {
            pcaVecsPruned += res.prunedVecs || 0;
            pcaVecsTotal += res.totalVecs || 0;
            pcaLeavesVisited += res.uniqueVisitedLeaves || 0;
            pcaLeavesTotal += res.totalLeaves || 0;
            pcaPredicatePrunedLeaves += res.predicatePrunedLeaves || 0;
        }
        return res;
    };
    let pcaPrunedCount = 0;
    const stageA = safeEntries.map((entry, idx) => {
        const docVecs = getDocVecs(entry) || [];
        if (!entryPredPass[idx]) {
            return {
                idx,
                entry,
                docVecs,
                force: false,
                binEst: 0,
                binUpper: 0,
                pcaPruned: false,
                predicatePruned: true,
            };
        }
        const force = Boolean(isForceExact(entry));
        if (!docVecs.length || !nQ) {
            return { idx, entry, docVecs, force, binEst: 0, binUpper: 0, pcaPruned: false, predicatePruned: false };
        }
        const vIndices = Array.isArray(entry.vecIndices) ? entry.vecIndices : null;
        const pcaRes = entry.vecData && vIndices ? getPcaInfo(entry.vecData) : null;
        let clauseActiveMasks = null;
        const entryQSigns = resolveQSignsForEntry(entry);
        const entryRot = entry?.vecData?.b1_rot ?? (defaultShouldRotate ? RABITQ_ROT_METHOD : "none");
        const entryRotSeed = Number(entry?.vecData?.b1_rot_seed) || defaultRotSeed;
        if (pcaRes?.used && vIndices.length === docVecs.length) {
            let anyActive = false;
            let docPcaMaxUpper = 0;
            for (let k = 0; k < vIndices.length; k++) {
                const vi = vIndices[k];
                if (pcaRes.activeMask[vi]) {
                    anyActive = true;
                    const ub = pcaRes.vecUpper[vi] || 0;
                    if (ub > docPcaMaxUpper)
                        docPcaMaxUpper = ub;
                }
            }
            if (!force && !anyActive) {
                pcaPrunedCount++;
                return {
                    idx,
                    entry,
                    docVecs,
                    force,
                    binEst: 0,
                    binUpper: Math.max(0, effPcaThreshold - 1e-6),
                    pcaPruned: true,
                    predicatePruned: false,
                };
            }
            clauseActiveMasks = pcaRes.clauseActiveMasks;
            const est = siftMaxEstimateBinary({
                queryVecs: safeQueryVecs,
                qSignWords: entryQSigns,
                queryPairCos,
                docVecs,
                dim,
                boundMargin,
                conformalCurve,
                docVecIndices: vIndices,
                clauseActiveMasks,
                pcaPrunedFloor: effPcaThreshold,
                b1Rot: entryRot,
                b1RotSeed: entryRotSeed,
                clauseSigns: effClauseSigns,
                signedMaxSim: effSignedMaxSim,
            });
            const tightUpper = anyActive && docPcaMaxUpper > 0
                ? Math.min(est.binUpper, docPcaMaxUpper)
                : est.binUpper;
            return { idx, entry, docVecs, force, binEst: est.binEst, binUpper: tightUpper, pcaPruned: false, predicatePruned: false };
        }
        const est = siftMaxEstimateBinary({
            queryVecs: safeQueryVecs,
            qSignWords: entryQSigns,
            queryPairCos,
            docVecs,
            dim,
            boundMargin,
            conformalCurve,
            b1Rot: entryRot,
            b1RotSeed: entryRotSeed,
            clauseSigns: effClauseSigns,
            signedMaxSim: effSignedMaxSim,
        });
        return { idx, entry, docVecs, force, binEst: est.binEst, binUpper: est.binUpper, pcaPruned: false, predicatePruned: false };
    });
    const effTailRatio = Math.max(0, Math.min(0.25, Number(tailReserveRatio ?? 0.12)));
    const tailBudget = maxRefinements >= 8 && effTailRatio > 0
        ? Math.max(1, Math.round(maxRefinements * effTailRatio))
        : 0;
    const headBudget = Math.max(1, maxRefinements - tailBudget);
    const effFloor = Number(basePruneFloor) || 0;
    const forcedActive = [];
    const forcedEmpty = [];
    const active = [];
    const floorPruned = [];
    const inactiveTail = [];
    for (let i = 0; i < stageA.length; i++) {
        const r = stageA[i];
        if (r.predicatePruned) {
            inactiveTail.push(r);
        }
        else if (r.force) {
            if (r.docVecs.length)
                forcedActive.push(r);
            else
                forcedEmpty.push(r);
        }
        else if (!r.pcaPruned && r.docVecs.length) {
            if (r.binUpper < effFloor)
                floorPruned.push(r);
            else
                active.push(r);
        }
        else {
            inactiveTail.push(r);
        }
    }
    const cmpStageAScore = (a, b) => (b.binUpper - a.binUpper) || (b.binEst - a.binEst) || (a.idx - b.idx);
    if (forcedActive.length > 1)
        forcedActive.sort(cmpStageAScore);
    const remHeadBudget = Math.max(0, headBudget - forcedActive.length);
    if (active.length > 1) {
        if (remHeadBudget >= active.length || active.length <= remHeadBudget + 256) {
            active.sort(cmpStageAScore);
        }
        else if (remHeadBudget > 0) {
            quickSelectTopK(active, remHeadBudget, cmpStageAScore);
            const sortedHead = active.slice(0, remHeadBudget).sort(cmpStageAScore);
            for (let i = 0; i < remHeadBudget; i++)
                active[i] = sortedHead[i];
        }
    }
    const refineOrder = new Array(stageA.length);
    let ro = 0;
    for (let i = 0; i < forcedActive.length; i++)
        refineOrder[ro++] = forcedActive[i];
    for (let i = 0; i < forcedEmpty.length; i++)
        refineOrder[ro++] = forcedEmpty[i];
    for (let i = 0; i < active.length; i++)
        refineOrder[ro++] = active[i];
    for (let i = 0; i < floorPruned.length; i++)
        refineOrder[ro++] = floorPruned[i];
    for (let i = 0; i < inactiveTail.length; i++)
        refineOrder[ro++] = inactiveTail[i];
    const filterSelectivity = safeEntries.length > 0
        ? Number(((safeEntries.length - predicatePrunedCount) / safeEntries.length).toFixed(4))
        : 1;
    const hasFilter = Boolean(effPredicates?.hasHardPredicates || policyPrunedCount > 0);
    return {
        stageA,
        refineOrder,
        headBudget,
        tailBudget,
        pcaShardCache,
        pcaPrunedCount,
        pcaVecsPruned,
        pcaVecsTotal,
        pcaLeavesVisited,
        pcaLeavesTotal,
        pcaPredicatePrunedLeaves,
        predicatePrunedCount,
        policyPrunedCount,
        filterSelectivity,
        hasFilter,
        effPcaThreshold,
    };
}
function resolveSiftEarlyStopConfig(earlyTermination, { topKCutoff = 20, headBudget = 190, filterSelectivity = 1, hasFilter = false, qbatPolicy = null, } = {}) {
    const explicitlyDisabled = earlyTermination === false || (earlyTermination && typeof earlyTermination === "object" && earlyTermination.enabled === false);
    const enabled = !explicitlyDisabled && (earlyTermination === true ||
        Boolean(earlyTermination && typeof earlyTermination === "object") ||
        Boolean(qbatPolicy));
    const src = earlyTermination && typeof earlyTermination === "object" ? earlyTermination : {};
    const modeUsed = String(src.modeUsed || qbatPolicy?.modeUsed || "consistency");
    const isPerf = modeUsed === "performance";
    const defaultProbeK = Math.min(headBudget, Math.max(Number(src.minProbeCount || 10), Math.round(topKCutoff * (isPerf ? 0.65 : 0.85))));
    return {
        enabled,
        probeK: Math.min(headBudget, Math.max(4, Math.round(Number(src.probeK ?? defaultProbeK)))),
        waveStep: Math.max(2, Math.round(Number(src.waveStep ?? 6))),
        maxHeadroomEpsilon: Number(src.maxHeadroomEpsilon ?? (isPerf ? 0.021 : 0.015)),
        plateauDelta: Number(src.plateauDelta ?? 0.0025),
        maxPlateauWaves: Math.max(1, Math.round(Number(src.maxPlateauWaves ?? 2))),
        lowSelectivityFloor: Number(src.lowSelectivityFloor ?? 0.35),
        minSaturationScore: Number(src.minSaturationScore ?? 0.30),
        filterSelectivity: Number.isFinite(Number(src.filterSelectivity)) ? Number(src.filterSelectivity) : filterSelectivity,
        hasFilter: src.hasFilter !== undefined ? Boolean(src.hasFilter) : Boolean(hasFilter),
        modeUsed,
    };
}
function selectNextTierBWave(refineOrder, startPos, { headBudget = 190, refinedStart = 0, nonForceCap = 16, dynamicFloor = 0.24, } = {}) {
    const waveCands = [];
    let projectedRefined = refinedStart;
    let nonForcePicked = 0;
    for (let pos = startPos; pos < refineOrder.length; pos++) {
        const cand = refineOrder[pos];
        if (!cand.docVecs.length || cand.predicatePruned)
            continue;
        if (!cand.force && (cand.pcaPruned || cand.binUpper < dynamicFloor))
            continue;
        if (cand.force) {
            waveCands.push(cand);
            projectedRefined++;
            continue;
        }
        if (projectedRefined >= headBudget) {
            return {
                waveCands,
                nextPos: pos,
                splitPos: pos,
                hitHeadBudget: true,
            };
        }
        if (nonForcePicked >= nonForceCap) {
            return {
                waveCands,
                nextPos: pos,
                splitPos: null,
                hitHeadBudget: false,
            };
        }
        waveCands.push(cand);
        nonForcePicked++;
        projectedRefined++;
    }
    return {
        waveCands,
        nextPos: refineOrder.length,
        splitPos: refineOrder.length,
        hitHeadBudget: false,
    };
}
export class TopKScoreTracker {
    k;
    heap;
    size;
    count;
    top1Score;
    constructor(topKCutoff = 20) {
        this.k = Math.max(0, Math.floor(Number(topKCutoff) || 0));
        this.heap = this.k > 0 ? new Float64Array(this.k) : null;
        this.size = 0;
        this.count = 0;
        this.top1Score = 0;
    }
    push(val) {
        const v = Number.isFinite(Number(val)) ? Number(val) : 0;
        this.count++;
        if (this.count === 1 || v > this.top1Score)
            this.top1Score = v;
        const k = this.k;
        if (k <= 0 || !this.heap)
            return;
        const h = this.heap;
        if (this.size < k) {
            let i = this.size++;
            while (i > 0) {
                const p = (i - 1) >>> 1;
                if (h[p] <= v)
                    break;
                h[i] = h[p];
                i = p;
            }
            h[i] = v;
        }
        else if (v > h[0]) {
            let i = 0;
            const half = k >>> 1;
            while (i < half) {
                let minIdx = (i << 1) + 1;
                const right = minIdx + 1;
                if (right < k && h[right] < h[minIdx])
                    minIdx = right;
                if (v <= h[minIdx])
                    break;
                h[i] = h[minIdx];
                i = minIdx;
            }
            h[i] = v;
        }
    }
    get kthScore() {
        return this.k > 0 && this.size >= this.k && this.heap ? this.heap[0] : 0;
    }
    summary() {
        if (!this.count)
            return { top1Score: 0, kthScore: 0 };
        return { top1Score: this.top1Score, kthScore: this.kthScore };
    }
}
function scanRemainingVectorBounds(refineOrder = [], fromPos = 0, dynamicFloor = 0.24) {
    let remainingCount = 0;
    let maxRemainingUpper = 0;
    for (let pos = fromPos; pos < refineOrder.length; pos++) {
        const cand = refineOrder[pos];
        if (!cand.docVecs.length || cand.predicatePruned || cand.force)
            continue;
        if (cand.pcaPruned || cand.binUpper < dynamicFloor)
            continue;
        remainingCount++;
        if (cand.binUpper > maxRemainingUpper)
            maxRemainingUpper = cand.binUpper;
    }
    return { remainingCount, maxRemainingUpper };
}
/**
 * Multi-wave RaBitQ-SSD style slab hydration before Tier B.
 */
export async function hydrateSplitVecSlabsForBatch(entries = [], siftOpts = {}, adapters = {}, { signal = null } = {}) {
    const seenSplitShards = new Map();
    let slabBytesTotal = 0;
    for (const e of entries) {
        const vd = e?.vecData;
        if (vd?.int8_slab && !seenSplitShards.has(vd)) {
            const dim = Math.max(1, Number(vd.dim) || 256);
            const stride = Math.max(4 + dim, Number(vd.int8_stride) || (4 + dim));
            const count = Math.min(vd.vecs?.length || 0, Number(vd.int8_count) || (vd.vecs?.length || 0));
            const totalB = count * stride;
            seenSplitShards.set(vd, totalB);
            slabBytesTotal += totalB;
        }
    }
    const queryVecs = siftOpts?.queryVecs;
    const loadVecSlabRanges = typeof adapters?.loadVecSlabRanges === "function" ? adapters.loadVecSlabRanges : null;
    if (!queryVecs?.length || !entries.length) {
        return {
            stageAInfo: null,
            preExactByEntryIdx: null,
            slabStats: {
                slabSplitShardsUsed: seenSplitShards.size,
                slabRangeRequests: 0,
                slabBytesFetched: 0,
                slabBytesTotal,
                slabVecsHydrated: 0,
            },
        };
    }
    const stageAInfo = computeSiftMaxStageA(entries, siftOpts);
    if (!loadVecSlabRanges || seenSplitShards.size === 0) {
        return {
            stageAInfo,
            preExactByEntryIdx: null,
            slabStats: {
                slabSplitShardsUsed: seenSplitShards.size,
                slabRangeRequests: 0,
                slabBytesFetched: 0,
                slabBytesTotal,
                slabVecsHydrated: 0,
            },
        };
    }
    const { refineOrder, headBudget, filterSelectivity = 1, hasFilter = false, } = stageAInfo;
    const basePruneFloor = siftOpts.basePruneFloor ?? 0.24;
    const topKCutoff = siftOpts.topKCutoff ?? 20;
    const maxRefinements = siftOpts.maxRefinements ?? 220;
    const tailTemp = siftOpts.tailTemp ?? 4.0;
    const tailSeed = siftOpts.tailSeed;
    const chamferOpts = siftOpts.chamferOpts || {};
    const earlyStopCfg = resolveSiftEarlyStopConfig(siftOpts.earlyTermination, {
        topKCutoff,
        headBudget,
        filterSelectivity,
        hasFilter,
        qbatPolicy: siftOpts.qbatPolicy || null,
    });
    let slabRangeRequests = 0;
    let slabBytesFetched = 0;
    let slabVecsHydrated = 0;
    const hydrateCandidateWave = async (cands) => {
        if (!cands.length)
            return;
        const neededByShard = new Map();
        for (const cand of cands) {
            const vd = cand.entry?.vecData;
            const vIdx = cand.entry?.vecIndices;
            if (!vd?.int8_slab || !Array.isArray(vIdx) || !vIdx.length)
                continue;
            let set = neededByShard.get(vd);
            if (!set) {
                set = new Set();
                neededByShard.set(vd, set);
            }
            for (const vi of vIdx)
                set.add(vi);
        }
        if (!neededByShard.size)
            return;
        const statsList = await Promise.all(Array.from(neededByShard.entries()).map(([vd, viSet]) => hydrateShardVecIndices(vd, viSet, loadVecSlabRanges, { signal })));
        for (const st of statsList) {
            slabRangeRequests += st.rangeRequests || 0;
            slabBytesFetched += st.bytesFetched || 0;
            slabVecsHydrated += st.vecsHydrated || 0;
        }
    };
    let dynamicFloor = basePruneFloor;
    let refined = 0;
    const scoreTracker = new TopKScoreTracker(topKCutoff);
    const preExactByEntryIdx = new Map();
    const scoreAndAdvanceFloor = (cand) => {
        const exact = scoreChamferMultiVec(queryVecs, cand.docVecs, chamferOpts);
        preExactByEntryIdx.set(cand.idx, exact);
        refined++;
        if (exact.chamfer > 0) {
            scoreTracker.push(exact.chamfer);
            if (scoreTracker.count >= topKCutoff && scoreTracker.count % 8 === 0) {
                const kth = scoreTracker.kthScore;
                dynamicFloor = Math.max(dynamicFloor, Math.min(0.50, kth * 0.85));
            }
            else if (exact.chamfer > 0.58) {
                dynamicFloor = Math.max(dynamicFloor, Math.min(0.45, exact.chamfer * 0.52));
            }
        }
        return exact;
    };
    const scoreWaveRange = (startPos, endPosExclusive) => {
        let localSplit = null;
        for (let pos = startPos; pos < endPosExclusive; pos++) {
            const cand = refineOrder[pos];
            if (!cand.docVecs.length || cand.predicatePruned)
                continue;
            if (!cand.force && (cand.pcaPruned || cand.binUpper < dynamicFloor))
                continue;
            if (!cand.force && refined >= headBudget) {
                localSplit = pos;
                break;
            }
            scoreAndAdvanceFloor(cand);
        }
        return localSplit;
    };
    let splitPos = refineOrder.length;
    let cursor = 0;
    let prevWaveKth = 0;
    let consecutivePlateauWaves = 0;
    let earlyTerminated = false;
    const probeCap = earlyStopCfg.enabled
        ? earlyStopCfg.probeK
        : Math.min(headBudget, Math.max(8, topKCutoff));
    const w1 = selectNextTierBWave(refineOrder, 0, {
        headBudget,
        refinedStart: refined,
        nonForceCap: probeCap,
        dynamicFloor,
    });
    if (w1.waveCands.length) {
        await hydrateCandidateWave(w1.waveCands);
        if (signal?.aborted) {
            throw Object.assign(new Error("Aborted"), { name: "AbortError" });
        }
        const localSplit = scoreWaveRange(0, w1.nextPos);
        if (localSplit !== null) {
            splitPos = localSplit;
            cursor = localSplit;
        }
        else {
            cursor = w1.nextPos;
            if (w1.hitHeadBudget)
                splitPos = w1.splitPos;
        }
    }
    else {
        cursor = w1.nextPos;
        if (w1.hitHeadBudget || w1.nextPos >= refineOrder.length) {
            splitPos = w1.splitPos ?? w1.nextPos;
        }
    }
    const w1Top = scoreTracker.summary();
    prevWaveKth = w1Top.kthScore;
    if (earlyStopCfg.enabled && cursor < refineOrder.length) {
        const rem = scanRemainingVectorBounds(refineOrder, cursor, dynamicFloor);
        const dec = evaluateEarlyProbingTermination({
            ...earlyStopCfg,
            refinedCount: refined,
            nonZeroExactCount: scoreTracker.count,
            topKCutoff,
            kthScore: w1Top.kthScore,
            top1Score: w1Top.top1Score,
            maxRemainingUpper: rem.maxRemainingUpper,
            remainingCount: rem.remainingCount,
            dynamicFloor,
            consecutivePlateauWaves,
        });
        if (dec.shouldTerminate && rem.remainingCount > 0) {
            earlyTerminated = true;
        }
    }
    const wave2ChunkCap = earlyStopCfg.enabled ? earlyStopCfg.waveStep : headBudget;
    while (!earlyTerminated && splitPos === refineOrder.length && cursor < refineOrder.length) {
        const w2 = selectNextTierBWave(refineOrder, cursor, {
            headBudget,
            refinedStart: refined,
            nonForceCap: wave2ChunkCap,
            dynamicFloor,
        });
        if (!w2.waveCands.length) {
            if (w2.hitHeadBudget || w2.nextPos >= refineOrder.length) {
                splitPos = w2.splitPos ?? w2.nextPos;
                cursor = splitPos;
            }
            else {
                cursor = w2.nextPos;
            }
            break;
        }
        await hydrateCandidateWave(w2.waveCands);
        if (signal?.aborted) {
            throw Object.assign(new Error("Aborted"), { name: "AbortError" });
        }
        const localSplit = scoreWaveRange(cursor, w2.nextPos);
        if (localSplit !== null) {
            splitPos = localSplit;
            cursor = localSplit;
        }
        else {
            cursor = w2.nextPos;
            if (w2.hitHeadBudget)
                splitPos = w2.splitPos;
        }
        const wTop = scoreTracker.summary();
        if (scoreTracker.count >= topKCutoff && (wTop.kthScore - prevWaveKth) <= earlyStopCfg.plateauDelta) {
            consecutivePlateauWaves++;
        }
        else {
            consecutivePlateauWaves = 0;
        }
        prevWaveKth = wTop.kthScore;
        if (earlyStopCfg.enabled && cursor < refineOrder.length) {
            const rem = scanRemainingVectorBounds(refineOrder, cursor, dynamicFloor);
            const dec = evaluateEarlyProbingTermination({
                ...earlyStopCfg,
                refinedCount: refined,
                nonZeroExactCount: scoreTracker.count,
                topKCutoff,
                kthScore: wTop.kthScore,
                top1Score: wTop.top1Score,
                maxRemainingUpper: rem.maxRemainingUpper,
                remainingCount: rem.remainingCount,
                dynamicFloor,
                consecutivePlateauWaves,
            });
            if (dec.shouldTerminate && rem.remainingCount > 0) {
                earlyTerminated = true;
                break;
            }
        }
    }
    if (earlyTerminated) {
        const remainingForced = [];
        for (let pos = cursor; pos < refineOrder.length; pos++) {
            const cand = refineOrder[pos];
            if (!cand.docVecs.length || cand.predicatePruned)
                continue;
            if (cand.force)
                remainingForced.push(cand);
        }
        if (remainingForced.length) {
            await hydrateCandidateWave(remainingForced);
            if (signal?.aborted) {
                throw Object.assign(new Error("Aborted"), { name: "AbortError" });
            }
            for (const cand of remainingForced) {
                scoreAndAdvanceFloor(cand);
            }
        }
    }
    else {
        const tailForced = [];
        const tailPool = [];
        for (let pos = splitPos; pos < refineOrder.length; pos++) {
            const cand = refineOrder[pos];
            if (!cand.docVecs.length || cand.predicatePruned)
                continue;
            if (cand.force) {
                tailForced.push(cand);
                continue;
            }
            if (cand.pcaPruned || cand.binUpper < dynamicFloor)
                continue;
            tailPool.push(cand);
        }
        if (tailForced.length) {
            await hydrateCandidateWave(tailForced);
            if (signal?.aborted) {
                throw Object.assign(new Error("Aborted"), { name: "AbortError" });
            }
            for (const cand of tailForced) {
                scoreAndAdvanceFloor(cand);
            }
        }
        const remainingBudget = Math.max(0, maxRefinements - refined);
        if (tailPool.length > 0 && remainingBudget > 0) {
            let tailSurvivors = [];
            if (tailPool.length <= remainingBudget) {
                tailSurvivors = tailPool.filter(c => c.binUpper >= dynamicFloor);
            }
            else {
                const randFn = makeTailPrng(queryVecs, entries.length, maxRefinements, tailSeed);
                const { sampledIndices } = sampleTailHorvitzThompson(tailPool, remainingBudget, {
                    tailTemp,
                    randFn,
                });
                for (const ti of sampledIndices) {
                    if (tailPool[ti])
                        tailSurvivors.push(tailPool[ti]);
                }
            }
            if (tailSurvivors.length) {
                await hydrateCandidateWave(tailSurvivors);
                if (signal?.aborted) {
                    throw Object.assign(new Error("Aborted"), { name: "AbortError" });
                }
            }
        }
    }
    return {
        stageAInfo,
        preExactByEntryIdx,
        slabStats: {
            slabSplitShardsUsed: seenSplitShards.size,
            slabRangeRequests,
            slabBytesFetched,
            slabBytesTotal,
            slabVecsHydrated,
        },
    };
}
export function siftMaxScoreBatch(entries = [], { queryVecs = null, qSignWords = null, dim = 256, boundMargin = 0.24, conformalCurve = null, basePruneFloor = 0.24, topKCutoff = 20, maxRefinements = 220, tailReserveRatio = 0.12, tailTemp = 4.0, tailSeed = undefined, usePcaTree = true, pcaThreshold = undefined, predicates = null, policy = undefined, outcomeFilter = "", subjectFilter = null, activeSearchSubj = "all", includeMisc = true, dateFrom = "", dateTo = "", recencyDays = 0, referenceDate = null, getDocVecs = (e) => e.docVecs, isForceExact = (e) => Boolean(e.forceExact || e.bm > 0), chamferOpts = {}, precomputedStageA = null, preExactByEntryIdx = null, slabStats = null, earlyTermination = undefined, qbatPolicy = null, } = {}) {
    if (!queryVecs?.length || !entries.length) {
        return {
            scored: entries.map(e => ({
                ...e,
                chamfer: 0,
                minClauseSim: 0,
                clauseRisk: 0,
                clauseSims: [],
                bestFacet: "",
                vecReason: "",
                binEst: 0,
                binUpper: 0,
                pruned: false,
                refined: false,
            })),
            stats: {
                total: entries.length,
                refined: 0,
                pruned: 0,
                predicatePruned: 0,
                policyPruned: 0,
                filterSelectivity: 1,
                spikeDamped: 0,
                riskPenalized: 0,
                conformalUsed: Boolean(conformalCurve?.upper_margins?.length),
                earlyTerminated: false,
                earlyTerminationReason: earlyTermination === false ? "disabled" : "empty_batch",
                earlyProbeWaves: 0,
                earlyStoppedSkipped: 0,
                tailPoolSize: 0,
                tailSampled: 0,
                htEffectiveCount: 0,
                htMass: 0,
                pcaShardsUsed: 0,
                pcaPruned: 0,
                pcaVecsPruned: 0,
                pcaVecsTotal: 0,
                pcaLeavesVisited: 0,
                pcaLeavesTotal: 0,
                pcaPredicatePrunedLeaves: 0,
                slabSplitShardsUsed: slabStats?.slabSplitShardsUsed || 0,
                slabRangeRequests: slabStats?.slabRangeRequests || 0,
                slabBytesFetched: slabStats?.slabBytesFetched || 0,
                slabBytesTotal: slabStats?.slabBytesTotal || 0,
                slabVecsHydrated: slabStats?.slabVecsHydrated || 0,
            },
        };
    }
    const stageAInfo = precomputedStageA || computeSiftMaxStageA(entries, {
        queryVecs,
        qSignWords,
        dim,
        boundMargin,
        conformalCurve,
        basePruneFloor,
        topKCutoff,
        maxRefinements,
        tailReserveRatio,
        usePcaTree,
        pcaThreshold,
        predicates,
        policy,
        outcomeFilter,
        subjectFilter,
        activeSearchSubj,
        includeMisc,
        dateFrom,
        dateTo,
        recencyDays,
        referenceDate,
        getDocVecs,
        isForceExact,
        chamferOpts,
    });
    const { refineOrder, headBudget, pcaShardCache, pcaPrunedCount, pcaVecsPruned, pcaVecsTotal, pcaLeavesVisited, pcaLeavesTotal, pcaPredicatePrunedLeaves = 0, predicatePrunedCount = 0, policyPrunedCount = 0, filterSelectivity = 1, hasFilter = false, } = stageAInfo;
    const earlyStopCfg = resolveSiftEarlyStopConfig(earlyTermination, {
        topKCutoff,
        headBudget,
        filterSelectivity,
        hasFilter,
        qbatPolicy,
    });
    let refined = 0;
    let pruned = 0;
    let spikeDamped = 0;
    let riskPenalized = 0;
    let dynamicFloor = basePruneFloor;
    const scoreTracker = new TopKScoreTracker(topKCutoff);
    const resultsByIdx = new Array(entries.length);
    const refineCandidate = (cand, extraMeta = null) => {
        const exact = preExactByEntryIdx?.get(cand.idx) || scoreChamferMultiVec(queryVecs, cand.docVecs, chamferOpts);
        refined++;
        if (exact.spikeFlagged)
            spikeDamped++;
        if (exact.clauseRisk >= 0.15)
            riskPenalized++;
        if (exact.chamfer > 0) {
            scoreTracker.push(exact.chamfer);
            if (scoreTracker.count >= topKCutoff && scoreTracker.count % 8 === 0) {
                const kth = scoreTracker.kthScore;
                dynamicFloor = Math.max(dynamicFloor, Math.min(0.50, kth * 0.85));
            }
            else if (exact.chamfer > 0.58) {
                dynamicFloor = Math.max(dynamicFloor, Math.min(0.45, exact.chamfer * 0.52));
            }
        }
        resultsByIdx[cand.idx] = {
            ...cand.entry,
            ...exact,
            binEst: cand.binEst,
            binUpper: cand.binUpper,
            pruned: false,
            refined: true,
            pcaPruned: false,
            ...(extraMeta || {}),
        };
        return exact;
    };
    const markPruned = (cand, extraMeta = null) => {
        pruned++;
        resultsByIdx[cand.idx] = {
            ...cand.entry,
            chamfer: 0,
            minClauseSim: 0,
            clauseRisk: 0,
            clauseSims: [],
            bestFacet: "",
            vecReason: "",
            binEst: cand.binEst,
            binUpper: cand.binUpper,
            pruned: true,
            refined: false,
            pcaPruned: Boolean(cand.pcaPruned),
            predicatePruned: Boolean(cand.predicatePruned),
            ...(extraMeta || {}),
        };
    };
    const markEmpty = (cand) => {
        resultsByIdx[cand.idx] = {
            ...cand.entry,
            chamfer: 0,
            minClauseSim: 0,
            clauseRisk: 0,
            clauseSims: [],
            bestFacet: "",
            vecReason: "",
            binEst: 0,
            binUpper: 0,
            pruned: false,
            refined: false,
            pcaPruned: false,
            predicatePruned: Boolean(cand.predicatePruned),
        };
    };
    const processWaveRange = (startPos, endPosExclusive) => {
        let localSplit = null;
        for (let pos = startPos; pos < endPosExclusive; pos++) {
            const cand = refineOrder[pos];
            if (cand.predicatePruned) {
                markPruned(cand, { predicatePruned: true });
                continue;
            }
            if (!cand.docVecs.length) {
                markEmpty(cand);
                continue;
            }
            if (!cand.force && (cand.pcaPruned || cand.binUpper < dynamicFloor)) {
                markPruned(cand);
                continue;
            }
            if (!cand.force && refined >= headBudget) {
                localSplit = pos;
                break;
            }
            refineCandidate(cand);
        }
        return localSplit;
    };
    let splitPos = refineOrder.length;
    let cursor = 0;
    let prevWaveKth = 0;
    let consecutivePlateauWaves = 0;
    let earlyTerminated = false;
    let earlyTerminationReason = earlyStopCfg.enabled ? "not_triggered" : "disabled";
    let earlyProbeWaves = 0;
    let earlyStoppedSkipped = 0;
    const probeCap = earlyStopCfg.enabled
        ? earlyStopCfg.probeK
        : Math.min(headBudget, Math.max(8, topKCutoff));
    const w1 = selectNextTierBWave(refineOrder, 0, {
        headBudget,
        refinedStart: refined,
        nonForceCap: probeCap,
        dynamicFloor,
    });
    if (w1.waveCands.length)
        earlyProbeWaves++;
    const w1Split = processWaveRange(0, w1.nextPos);
    if (w1Split !== null) {
        splitPos = w1Split;
        cursor = w1Split;
    }
    else {
        cursor = w1.nextPos;
        if (w1.hitHeadBudget)
            splitPos = w1.splitPos;
    }
    const w1Top = scoreTracker.summary();
    prevWaveKth = w1Top.kthScore;
    if (earlyStopCfg.enabled && cursor < refineOrder.length) {
        const rem = scanRemainingVectorBounds(refineOrder, cursor, dynamicFloor);
        const dec = evaluateEarlyProbingTermination({
            ...earlyStopCfg,
            refinedCount: refined,
            nonZeroExactCount: scoreTracker.count,
            topKCutoff,
            kthScore: w1Top.kthScore,
            top1Score: w1Top.top1Score,
            maxRemainingUpper: rem.maxRemainingUpper,
            remainingCount: rem.remainingCount,
            dynamicFloor,
            consecutivePlateauWaves,
        });
        if (dec.shouldTerminate && rem.remainingCount > 0) {
            earlyTerminated = true;
            earlyTerminationReason = dec.reason;
        }
    }
    const wave2ChunkCap = earlyStopCfg.enabled ? earlyStopCfg.waveStep : headBudget;
    while (!earlyTerminated && splitPos === refineOrder.length && cursor < refineOrder.length) {
        const w2 = selectNextTierBWave(refineOrder, cursor, {
            headBudget,
            refinedStart: refined,
            nonForceCap: wave2ChunkCap,
            dynamicFloor,
        });
        if (!w2.waveCands.length) {
            const deadSplit = processWaveRange(cursor, w2.nextPos);
            if (deadSplit !== null) {
                splitPos = deadSplit;
                cursor = deadSplit;
            }
            else {
                cursor = w2.nextPos;
                if (w2.hitHeadBudget)
                    splitPos = w2.splitPos;
            }
            break;
        }
        earlyProbeWaves++;
        const w2Split = processWaveRange(cursor, w2.nextPos);
        if (w2Split !== null) {
            splitPos = w2Split;
            cursor = w2Split;
        }
        else {
            cursor = w2.nextPos;
            if (w2.hitHeadBudget)
                splitPos = w2.splitPos;
        }
        const wTop = scoreTracker.summary();
        if (scoreTracker.count >= topKCutoff && (wTop.kthScore - prevWaveKth) <= earlyStopCfg.plateauDelta) {
            consecutivePlateauWaves++;
        }
        else {
            consecutivePlateauWaves = 0;
        }
        prevWaveKth = wTop.kthScore;
        if (earlyStopCfg.enabled && cursor < refineOrder.length) {
            const rem = scanRemainingVectorBounds(refineOrder, cursor, dynamicFloor);
            const dec = evaluateEarlyProbingTermination({
                ...earlyStopCfg,
                refinedCount: refined,
                nonZeroExactCount: scoreTracker.count,
                topKCutoff,
                kthScore: wTop.kthScore,
                top1Score: wTop.top1Score,
                maxRemainingUpper: rem.maxRemainingUpper,
                remainingCount: rem.remainingCount,
                dynamicFloor,
                consecutivePlateauWaves,
            });
            if (dec.shouldTerminate && rem.remainingCount > 0) {
                earlyTerminated = true;
                earlyTerminationReason = dec.reason;
                break;
            }
        }
    }
    let tailSampledCount = 0;
    let htEffectiveCount = 0;
    let htMass = 0;
    const tailPool = [];
    if (earlyTerminated) {
        for (let pos = cursor; pos < refineOrder.length; pos++) {
            const cand = refineOrder[pos];
            if (cand.predicatePruned) {
                markPruned(cand, { predicatePruned: true });
                continue;
            }
            if (!cand.docVecs.length) {
                markEmpty(cand);
                continue;
            }
            if (cand.force) {
                refineCandidate(cand);
                continue;
            }
            if (cand.pcaPruned || cand.binUpper < dynamicFloor) {
                markPruned(cand);
                continue;
            }
            earlyStoppedSkipped++;
            markPruned(cand, { earlyStopped: true });
        }
    }
    else {
        for (let pos = splitPos; pos < refineOrder.length; pos++) {
            const cand = refineOrder[pos];
            if (cand.predicatePruned) {
                markPruned(cand, { predicatePruned: true });
                continue;
            }
            if (!cand.docVecs.length) {
                markEmpty(cand);
                continue;
            }
            if (cand.force) {
                refineCandidate(cand);
                continue;
            }
            if (cand.pcaPruned || cand.binUpper < dynamicFloor) {
                markPruned(cand);
                continue;
            }
            tailPool.push(cand);
        }
        const remainingBudget = Math.max(0, maxRefinements - refined);
        if (tailPool.length > 0) {
            if (tailPool.length <= remainingBudget) {
                for (const cand of tailPool) {
                    if (cand.binUpper < dynamicFloor) {
                        markPruned(cand);
                    }
                    else {
                        refineCandidate(cand);
                    }
                }
            }
            else if (remainingBudget > 0) {
                const randFn = makeTailPrng(queryVecs, entries.length, maxRefinements, tailSeed);
                const { sampledIndices, piByIdx } = sampleTailHorvitzThompson(tailPool, remainingBudget, {
                    tailTemp,
                    randFn,
                });
                for (let ti = 0; ti < tailPool.length; ti++) {
                    const cand = tailPool[ti];
                    if (!sampledIndices.has(ti)) {
                        markPruned(cand, { tailDropped: true });
                        continue;
                    }
                    const pi = Math.max(1e-6, piByIdx[ti] || 1);
                    const htWeight = 1 / pi;
                    const exact = refineCandidate(cand, {
                        tailSampled: true,
                        inclusionProb: Number(pi.toFixed(6)),
                        htWeight: Number(htWeight.toFixed(4)),
                    });
                    tailSampledCount++;
                    htEffectiveCount += htWeight;
                    htMass += (exact.chamfer || 0) * htWeight;
                }
            }
            else {
                for (const cand of tailPool) {
                    markPruned(cand, { tailDropped: true });
                }
            }
        }
    }
    return {
        scored: resultsByIdx,
        stats: {
            total: entries.length,
            refined,
            pruned,
            predicatePruned: predicatePrunedCount,
            policyPruned: policyPrunedCount,
            filterSelectivity,
            spikeDamped,
            riskPenalized,
            conformalUsed: Boolean(conformalCurve?.upper_margins?.length),
            earlyTerminated,
            earlyTerminationReason,
            earlyProbeWaves,
            earlyStoppedSkipped,
            tailPoolSize: tailPool.length,
            tailSampled: tailSampledCount,
            htEffectiveCount: Number(htEffectiveCount.toFixed(2)),
            htMass: Number(htMass.toFixed(4)),
            pcaShardsUsed: pcaShardCache.size,
            pcaPruned: pcaPrunedCount,
            pcaVecsPruned,
            pcaVecsTotal,
            pcaLeavesVisited,
            pcaLeavesTotal,
            pcaPredicatePrunedLeaves,
            slabSplitShardsUsed: slabStats?.slabSplitShardsUsed || 0,
            slabRangeRequests: slabStats?.slabRangeRequests || 0,
            slabBytesFetched: slabStats?.slabBytesFetched || 0,
            slabBytesTotal: slabStats?.slabBytesTotal || 0,
            slabVecsHydrated: slabStats?.slabVecsHydrated || 0,
        },
    };
}
//# sourceMappingURL=siftmax.js.map