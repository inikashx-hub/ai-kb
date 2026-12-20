// End-to-end async hybrid search pipeline orchestrator (Stage-1 FDE + Entity Bridge + Graph Hops + FliX + SiftMax + Q-RAG Residual Hop + Flash-Lite Filter + CDU + Contradictions).
import { normalizeQbatConfig, extractQueryHardnessFeatures, allocateSearchAndContextBudgets, } from "../qbat.js";
import { evaluateKbItemPolicy } from "../../security/security-core.js";
import { FINAL_FILTER_MODEL, FINAL_FILTER_LEVEL, normalizeCommaNumsJs, tokenizeQuery, prepItemBm25, bm25fScore, decomposeQueryClausesDetailed, decomposeQueryClauses, } from "./lexical.js";
import { resolveRetrievalIntentProfile, classifyQueryGranularityIntent, } from "./hierarchy.js";
import { FDE_FACET_BUCKETS, projectQueryVecRae, RABITQ_ROT_SEED, packBinarySignWords, prepareShardDocVecs, parseIsoDateMs, normalizeSearchPredicates, itemMatchesSubjectPredicate, matchesSearchPredicates, } from "./vectors-predicates.js";
import { scoreChamferMultiVec, hydrateSplitVecSlabsForBatch, siftMaxScoreBatch, } from "./siftmax.js";
import { hydrateFdeRouterBinarySlab, QuadRankBitVec, queryFlixShard, } from "./succinct-flix.js";
import { expandStage1GraphHops, selectStage1Shards, } from "./fde-stage1.js";
import { rrfFuseCandidates, selectCandidatesForFinalFilter, applyFinalFilterVerdicts, summarizeDiversityMetrics, stitchCoherentDocumentUnits, detectCrossSourceContradictions, } from "./rerank-cdu.js";
export function computeSessionLexicalScores(sessions = [], qTokObj = null) {
    const sessLexByTopic = {};
    const origTokens = qTokObj?.origTokens || [];
    if (!origTokens.length || !Array.isArray(sessions) || !sessions.length) {
        return sessLexByTopic;
    }
    for (const s of sessions) {
        if (!s?.topic_key)
            continue;
        const hay = `${s.title || ""} ${(s.keywords || []).join(" ")}`.toLowerCase();
        let hits = 0;
        for (const tok of origTokens) {
            if (hay.includes(tok))
                hits++;
        }
        if (hits > (sessLexByTopic[s.topic_key] || 0)) {
            sessLexByTopic[s.topic_key] = hits;
        }
    }
    return sessLexByTopic;
}
export function formatFilterBorderlinePayload(borderline = []) {
    return (Array.isArray(borderline) ? borderline : []).map(c => {
        const it = c?.it || c || {};
        return {
            id: `${it.doc_id || it.url || ""}#${it.part_idx || 1}`,
            title: it.title || it.session || "Pack",
            subject: it.subject || "study",
            outcome: it.outcome || "-",
            chamfer: Number(c?.chamfer || 0),
            bm25f: Number(c?.bm ?? c?.bm25f ?? 0),
            matchedQ: c?.matchedQ || c?.matchedQs?.[0]?.q || "",
            hooks: Array.isArray(it.hooks) ? it.hooks.slice(0, 2).join(" | ") : "",
            summary: String(it.summary || "").slice(0, 180),
        };
    });
}
function makePipelineAbortError() {
    return Object.assign(new Error("Aborted"), { name: "AbortError" });
}
export async function runHybridSearchPipeline(params = {}, adapters = {}) {
    const mvccSnap = typeof adapters.beginSearchSnapshot === "function" ? adapters.beginSearchSnapshot(params.snapshotVersion) : null;
    try {
        return await _runHybridSearchPipelineInner(params, adapters, mvccSnap);
    }
    finally {
        try {
            mvccSnap?.release?.();
        }
        catch { }
    }
}
async function _runHybridSearchPipelineInner(params = {}, adapters = {}, mvccSnap = null) {
    const signal = params.signal || null;
    const isAdapterAborted = () => Boolean(signal?.aborted || (typeof adapters.isAborted === "function" && adapters.isAborted()));
    const checkAborted = () => {
        if (isAdapterAborted()) {
            throw makePipelineAbortError();
        }
    };
    checkAborted();
    const query = String(params.query || "").trim();
    const qAnchor = String(params.qAnchor || query).trim();
    const tokenizeText = String(params.tokenizeText || (qAnchor && qAnchor !== query ? `${query} ${qAnchor}` : query)).trim();
    const filterQuery = String(params.filterQuery || qAnchor || query).trim();
    const activeExam = String(params.activeExam || "").trim();
    const activeSearchSubj = String(params.activeSearchSubj || "all-study").trim();
    const activeSearchTopicKey = String(params.activeSearchTopicKey || "").trim();
    const intentProfile = resolveRetrievalIntentProfile(params.intent || "search");
    const intent = intentProfile.id;
    const predicates = normalizeSearchPredicates({
        query: qAnchor || query,
        intent,
        outcomeFilter: params.outcomeFilter,
        subjectFilter: params.subjectFilter,
        activeSearchSubj,
        includeMisc: params.includeMisc,
        dateFrom: params.dateFrom ?? params.afterDate,
        dateTo: params.dateTo ?? params.beforeDate,
        recencyDays: params.recencyDays ?? params.maxAgeDays,
        recencyBoost: params.recencyBoost,
        recencyHalfLifeDays: params.recencyHalfLifeDays,
        referenceDate: params.referenceDate,
        policy: params.policy,
    });
    const includeMisc = predicates.includeMisc;
    const outcomeTargets = predicates.outcomeTargets;
    const outcomeSet = predicates.outcomeSet;
    const policyBlockedByCode = {};
    let stage1PolicyBlocked = 0;
    let stage2PolicyBlocked = 0;
    const recordPipelinePolicyBlock = (verdict, isStage1 = false) => {
        if (!verdict || verdict.allowed)
            return;
        if (isStage1)
            stage1PolicyBlocked++;
        else
            stage2PolicyBlocked++;
        policyBlockedByCode[verdict.code] = (policyBlockedByCode[verdict.code] || 0) + 1;
    };
    const minTopics = Math.max(1, Number(params.minTopics ?? 5));
    const maxTopics = Math.max(minTopics, Number(params.maxTopics ?? 12));
    const maxHopTopics = Math.max(0, Number(params.maxHopTopics ?? 3));
    const maxHopGeneral = Math.max(0, Number(params.maxHopGeneral ?? 2));
    const maxBridgeTopics = Math.max(0, Number(params.maxBridgeTopics ?? 3));
    const maxBridgeGeneral = Math.max(0, Number(params.maxBridgeGeneral ?? 2));
    const topKCutoff = Math.max(8, Number(params.topKCutoff ?? 24));
    const maxRefinements = Math.max(40, Number(params.maxRefinements ?? 240));
    const maxFilterPool = Math.max(2, Number(params.maxFilterPool ?? 6));
    const applyEmptyQueryItemCap = Boolean(params.applyEmptyQueryItemCap);
    const keepEmptyTokenCandidates = params.keepEmptyTokenCandidates !== undefined
        ? Boolean(params.keepEmptyTokenCandidates)
        : true;
    const minChamfer = Number.isFinite(Number(params.minChamfer)) ? Number(params.minChamfer) : 0.36;
    const computeCdus = params.computeCdus !== false;
    const computeConflicts = params.computeConflicts !== false;
    const cduTopN = Math.max(1, Number(params.cduTopN ?? 12));
    const maxCdus = Math.max(1, Number(params.maxCdus ?? 10));
    const maxGroupParts = Math.max(1, Number(params.maxGroupParts ?? 3));
    const maxConflicts = Math.max(1, Number(params.maxConflicts ?? 4));
    const filterEnabled = params.filterEnabled !== false;
    const boot = (await adapters.loadBootstrap?.()) || {};
    checkAborted();
    const catalog = boot.catalog || {};
    const fdeRouter = boot.fdeRouter || { entries: [] };
    const fdeTables = boot.fdeTables || null;
    const rawTopics = Array.isArray(boot.allTopics) ? boot.allTopics : (catalog.topics || []);
    const allTopics = rawTopics.filter((t) => {
        if (t?.exam && activeExam && t.exam !== activeExam)
            return false;
        if (predicates.policy?.enforced) {
            const pv = evaluateKbItemPolicy(t, predicates.policy, { isShardMeta: true });
            if (!pv.allowed) {
                recordPipelinePolicyBlock(pv, true);
                return false;
            }
        }
        return itemMatchesSubjectPredicate(t, predicates.subjectSpec, includeMisc);
    });
    const rawGeneral = Array.isArray(boot.generalShards)
        ? boot.generalShards
        : Array.isArray(catalog.general_shards) && catalog.general_shards.length
            ? catalog.general_shards
            : catalog.general_idx
                ? [{ idx_path: catalog.general_idx, vecs_path: catalog.general_vecs || null }]
                : [];
    const allGenShards = rawGeneral.filter((s) => {
        if (!includeMisc && s?.shard_id === "misc")
            return false;
        if (predicates.policy?.enforced) {
            const pv = evaluateKbItemPolicy(s, predicates.policy, { isShardMeta: true });
            if (!pv.allowed) {
                recordPipelinePolicyBlock(pv, true);
                return false;
            }
        }
        return true;
    });
    const sessions = Array.isArray(boot.sessions) ? boot.sessions : (catalog.sessions || []);
    const qLow = normalizeCommaNumsJs((qAnchor || query).toLowerCase());
    const qTokObj = tokenizeQuery(tokenizeText.toLowerCase());
    const tokens = qTokObj.allTokens;
    const sessLexByTopic = params.sessLexByTopic || computeSessionLexicalScores(sessions, qTokObj);
    let queryVecs = params.queryVecs !== undefined ? params.queryVecs : null;
    if (params.queryVecs === undefined && typeof adapters.embedQuery === "function") {
        queryVecs = await adapters.embedQuery({ query, qAnchor, signal });
        checkAborted();
    }
    if (Array.isArray(queryVecs) && queryVecs.length && fdeRouter?.rae_proj?.components?.length) {
        const inDim = Number(fdeRouter.rae_proj.in_dim || 0);
        if (inDim > 0 && queryVecs.every((v) => v && v.length === inDim)) {
            queryVecs = queryVecs.map((v) => projectQueryVecRae(v, fdeRouter.rae_proj));
        }
    }
    const hasVecs = Boolean(queryVecs?.length);
    if (hasVecs && fdeRouter?.fde_slab && !fdeRouter._slabVectors && typeof adapters.loadVecSlabRanges === "function") {
        const slabLen = Number(fdeRouter.fde_slab_bytes || 0);
        if (slabLen > 0) {
            try {
                const res = await adapters.loadVecSlabRanges(fdeRouter.fde_slab, [{ start: 0, end: slabLen }], { signal });
                const chunk = Array.isArray(res) ? res[0] : res;
                const binBytes = chunk?.bytes || (chunk instanceof Uint8Array ? chunk : null);
                if (binBytes)
                    hydrateFdeRouterBinarySlab(fdeRouter, binBytes);
            }
            catch (err) {
                if (err?.name === "AbortError" || signal?.aborted)
                    throw err;
            }
        }
    }
    const hierarchyPrior = classifyQueryGranularityIntent(qAnchor || query, intent);
    const decompMeta = hasVecs && queryVecs.length > 1
        ? decomposeQueryClausesDetailed(qAnchor || query, { maxClauses: Math.max(5, queryVecs.length) })
        : null;
    const resolvedClauseWeights = Array.isArray(params.clauseWeights) && params.clauseWeights.length === (queryVecs?.length || 0)
        ? params.clauseWeights
        : Array.isArray(queryVecs?.clauseWeights) && queryVecs.clauseWeights.length === (queryVecs?.length || 0)
            ? queryVecs.clauseWeights
            : (decompMeta && decompMeta.weights.length === (queryVecs?.length || 0) ? decompMeta.weights : null);
    const rotSeed = Number(fdeRouter?.b1_rot_seed ?? fdeRouter?.b1_conformal?.rot_seed) || RABITQ_ROT_SEED;
    const shouldRotQuery = (fdeRouter?.b1_rot ?? fdeRouter?.b1_conformal?.rotation) !== "none";
    const qSignWords = hasVecs ? queryVecs.map((v) => packBinarySignWords(v, { rotate: shouldRotQuery, seed: rotSeed })) : null;
    const qbatConfig = params.qbatConfig ? normalizeQbatConfig(params.qbatConfig) : null;
    const qbatRole = String(params.qbatRole || intent || "search").trim().toLowerCase();
    // Stage 1: Wide shard selection with predicate pushdown + decoupled multi-facet FDE + QBAT query-hardness sizing + O(1) Entity Bridge
    const stage1 = selectStage1Shards({
        allTopics,
        generalShards: allGenShards,
        fdeEntries: fdeRouter?.entries || [],
        fdeFacetIndexes: params.fdeFacetIndexes ?? fdeRouter?.facet_indexes ?? null,
        fdeTables: hasVecs ? fdeTables : null,
        queryVecs,
        clauseWeights: resolvedClauseWeights,
        qTokObj,
        rawQ: qLow,
        sessLexByTopic,
        topicGraph: catalog?.topic_graph || {},
        entityBridge: catalog?.entity_bridge || null,
        intent,
        facetWeights: params.facetWeights || null,
        activeExam,
        activeSearchSubj,
        activeSearchTopicKey,
        minTopics,
        maxTopics,
        includeMisc,
        predicates,
        expandGraph: false,
        maxBridgeTopics,
        maxBridgeGeneral,
        qbatConfig,
        qbatRole,
    });
    const bridgeTopicSet = new Set(stage1.bridgeExpandedTopicKeys || []);
    const bridgeGenSet = new Set(stage1.bridgeExpandedGeneralIds || []);
    const bridgeReasons = { ...(stage1.bridgeReasons || {}) };
    const bridgeTokensByTarget = stage1.bridgeTokensByTarget || {};
    const matchedBridgeKeys = stage1.matchedBridgeKeys || [];
    const qbatInfo = stage1.qbat || null;
    const qbatActive = Boolean(qbatConfig?.enabled && qbatInfo?.features?.valid);
    const effMaxHopTopics = qbatActive ? qbatInfo.searchBudget.maxHopTopics : maxHopTopics;
    const effMaxHopGeneral = qbatActive ? qbatInfo.searchBudget.maxHopGeneral : maxHopGeneral;
    const effTopKCutoff = qbatActive ? qbatInfo.searchBudget.topKCutoff : topKCutoff;
    const effMaxRefinements = qbatActive ? qbatInfo.searchBudget.maxRefinements : maxRefinements;
    const stage1Descriptors = [];
    const seenStage1Paths = new Set();
    for (const t of stage1.targetTopics || []) {
        if (t?.idx_path && !seenStage1Paths.has(t.idx_path)) {
            seenStage1Paths.add(t.idx_path);
            stage1Descriptors.push({ idx_path: t.idx_path, vecs_path: t.vecs_path || null });
        }
    }
    for (const s of stage1.targetGeneral || []) {
        if (s?.idx_path && !seenStage1Paths.has(s.idx_path)) {
            seenStage1Paths.add(s.idx_path);
            stage1Descriptors.push({ idx_path: s.idx_path, vecs_path: s.vecs_path || null });
        }
    }
    if (stage1Descriptors.length && typeof adapters.loadShards === "function") {
        await adapters.loadShards(stage1Descriptors, { loadVecs: hasVecs, signal });
        checkAborted();
    }
    const rawGetShard = typeof adapters.getShard === "function" ? adapters.getShard : () => null;
    const getShard = typeof adapters.getShardAtSnapshot === "function"
        ? (p) => adapters.getShardAtSnapshot(p, mvccSnap)
        : rawGetShard;
    const getVecShard = typeof adapters.getVecShard === "function" ? adapters.getVecShard : () => null;
    let mvccShardsWithDeltas = 0;
    const loadedStage1Shards = stage1Descriptors.map(d => getShard(d.idx_path)).filter(Boolean);
    const hasQuerySignal = (qTokObj.origTokens?.length || 0) > 0 || hasVecs;
    const expanded = (hasQuerySignal && !activeSearchTopicKey && (effMaxHopTopics > 0 || effMaxHopGeneral > 0))
        ? expandStage1GraphHops({
            targetTopics: stage1.targetTopics,
            targetGeneral: stage1.targetGeneral,
            allTopics,
            generalShards: allGenShards,
            topicGraph: catalog?.topic_graph || {},
            loadedShards: loadedStage1Shards,
            activeExam,
            activeSearchSubj,
            activeSearchTopicKey,
            includeMisc,
            predicates,
            maxHopTopics: effMaxHopTopics,
            maxHopGeneral: effMaxHopGeneral,
        })
        : {
            targetTopics: [...(stage1.targetTopics || [])],
            targetGeneral: [...(stage1.targetGeneral || [])],
            graphExpandedTopicKeys: [],
            graphExpandedGeneralIds: [],
            graphEdgeReasons: {},
        };
    const graphTopicSet = new Set(expanded.graphExpandedTopicKeys || []);
    const graphGenSet = new Set(expanded.graphExpandedGeneralIds || []);
    const graphEdgeReasons = { ...(expanded.graphEdgeReasons || {}) };
    const extraDescriptors = [];
    for (const t of expanded.targetTopics || []) {
        if (t?.idx_path && !seenStage1Paths.has(t.idx_path)) {
            seenStage1Paths.add(t.idx_path);
            extraDescriptors.push({ idx_path: t.idx_path, vecs_path: t.vecs_path || null });
        }
    }
    for (const s of expanded.targetGeneral || []) {
        if (s?.idx_path && !seenStage1Paths.has(s.idx_path)) {
            seenStage1Paths.add(s.idx_path);
            extraDescriptors.push({ idx_path: s.idx_path, vecs_path: s.vecs_path || null });
        }
    }
    if (extraDescriptors.length && typeof adapters.loadShards === "function") {
        await adapters.loadShards(extraDescriptors, { loadVecs: hasVecs, signal });
        checkAborted();
    }
    const activePools = [];
    for (const t of expanded.targetTopics || []) {
        if (t?.idx_path) {
            activePools.push({
                idxPath: t.idx_path,
                vecsPath: t.vecs_path || null,
                viaGraph: graphTopicSet.has(t.topic_key),
                graphReason: graphEdgeReasons[t.topic_key] || "",
                viaBridge: bridgeTopicSet.has(t.topic_key),
                bridgeReason: bridgeReasons[t.topic_key] || "",
                bridgeTokens: bridgeTokensByTarget[`t:${t.topic_key}`] || [],
            });
        }
    }
    for (const s of expanded.targetGeneral || []) {
        if (s?.idx_path) {
            activePools.push({
                idxPath: s.idx_path,
                vecsPath: s.vecs_path || null,
                viaGraph: graphGenSet.has(s.shard_id),
                graphReason: graphEdgeReasons[s.shard_id] || "",
                viaBridge: bridgeGenSet.has(s.shard_id),
                bridgeReason: bridgeReasons[s.shard_id] || "",
                bridgeTokens: bridgeTokensByTarget[`g:${s.shard_id}`] || [],
            });
        }
    }
    const poolSignature = activePools.map(p => p.idxPath).join("|");
    const reuseCacheKey = String(params.reuseCacheKey || "");
    const reuseState = params.reuseState || null;
    const canReuseLexical = Boolean(reuseState &&
        reuseCacheKey &&
        reuseState.cacheKey === reuseCacheKey &&
        reuseState.poolSignature === poolSignature &&
        Array.isArray(reuseState.itemRecords));
    let batchEntries = [];
    let totalScanned = 0;
    let reusableState = null;
    let flixShardsUsed = 0;
    let flixPredPruned = 0;
    let flixLexSkipped = 0;
    let flixBytesTotal = 0;
    if (canReuseLexical) {
        totalScanned = reuseState.itemRecords.length;
        const vecCacheByPath = new Map();
        const resolveVecInfo = (vecsPath) => {
            if (!hasVecs || !vecsPath)
                return null;
            if (vecCacheByPath.has(vecsPath))
                return vecCacheByPath.get(vecsPath);
            const vecData = getVecShard(vecsPath);
            const decodedVecs = vecData ? prepareShardDocVecs(vecData) : null;
            const val = { vecData, decodedVecs };
            vecCacheByPath.set(vecsPath, val);
            return val;
        };
        batchEntries = [];
        for (const rec of reuseState.itemRecords) {
            if (predicates.policy?.enforced) {
                const pv = evaluateKbItemPolicy(rec?.it, predicates.policy);
                if (!pv.allowed) {
                    recordPipelinePolicyBlock(pv, false);
                    continue;
                }
            }
            const vecInfo = resolveVecInfo(rec.vecsPath);
            const p2vSlot = rec.vecSlot;
            const rawSlotVecs = (hasVecs && vecInfo?.vecData?.p2v?.[p2vSlot] && vecInfo.decodedVecs)
                ? vecInfo.vecData.p2v[p2vSlot]
                : [];
            const docVecs = [];
            const vecIndices = [];
            for (const vi of rawSlotVecs) {
                const dv = vecInfo?.decodedVecs?.[vi];
                if (dv) {
                    docVecs.push(dv);
                    vecIndices.push(vi);
                }
            }
            batchEntries.push({
                it: rec.it,
                bm: rec.bm,
                lexClauseRisk: rec.lexClauseRisk,
                hits: rec.hits,
                matchedQs: rec.matchedQs,
                docVecs,
                vecData: vecInfo?.vecData || null,
                vecIndices,
                viaGraph: rec.viaGraph,
                graphReason: rec.graphReason,
                viaBridge: rec.viaBridge,
                bridgeReason: rec.bridgeReason,
                forceExact: rec.bm > 0,
            });
        }
        reusableState = reuseState;
    }
    else {
        const rawItems = [];
        const seenPools = new Set();
        const flixShardEntries = [];
        for (const pool of activePools) {
            if (!pool.idxPath || seenPools.has(pool.idxPath))
                continue;
            seenPools.add(pool.idxPath);
            const idxData = getShard(pool.idxPath);
            if (!idxData?.items)
                continue;
            if (idxData._mvcc)
                mvccShardsWithDeltas += 1;
            const vecData = hasVecs && pool.vecsPath ? getVecShard(pool.vecsPath) : null;
            const decodedVecs = hasVecs && vecData ? prepareShardDocVecs(vecData) : null;
            let flixRes = null;
            if (idxData._flix && !idxData._mvcc && idxData.items.length > 0) {
                flixRes = queryFlixShard(idxData, {
                    qTokObj,
                    rawQ: qLow,
                    predicates: predicates.hasHardPredicates ? predicates : null,
                    subjectSpec: predicates.subjectSpec,
                    includeMisc,
                    extraTokens: pool.bridgeTokens || [],
                });
                if (flixRes) {
                    flixShardsUsed++;
                    flixBytesTotal += flixRes.stats?.vbinBytes || 0;
                }
            }
            const keptShardIndices = [];
            idxData.items.forEach((it, idx) => {
                if (flixRes && !flixRes.subjectMask.test(idx)) {
                    flixPredPruned++;
                    return;
                }
                if (predicates.policy?.enforced) {
                    const pv = evaluateKbItemPolicy(it, predicates.policy);
                    if (!pv.allowed) {
                        recordPipelinePolicyBlock(pv, false);
                        return;
                    }
                }
                if (!flixRes && !itemMatchesSubjectPredicate(it, predicates.subjectSpec, includeMisc))
                    return;
                if (applyEmptyQueryItemCap && tokens.length === 0 && !hasVecs && it.kind !== "topic_rollup" && it.kind !== "core" && !it.is_kb_pattern) {
                    if (!activeSearchTopicKey && idx > 8)
                        return;
                }
                keptShardIndices.push(idx);
                const vecSlot = idxData._mvcc && !it._mvccEpoch && it.vecs_idx === undefined ? idx : ((it.vecs_idx !== undefined && it.vecs_idx !== null) ? it.vecs_idx : idx);
                const liveKey = String(it.doc_id || it.url || "").trim();
                const liveVec = liveKey && idxData._liveVecsByDocKey?.get(liveKey) || null;
                const flixLexHit = flixRes ? flixRes.lexMatchMask.test(idx) : true;
                const flixDocLen = flixRes && Number.isFinite(flixRes.docLens?.[idx]) ? flixRes.docLens[idx] : -1;
                rawItems.push({
                    it,
                    idx,
                    vecSlot,
                    vecsPath: pool.vecsPath || null,
                    vecData: liveVec ? null : vecData,
                    decodedVecs: liveVec ? null : decodedVecs,
                    liveVec,
                    viaGraph: pool.viaGraph,
                    graphReason: pool.graphReason,
                    viaBridge: pool.viaBridge,
                    bridgeReason: pool.bridgeReason,
                    bridgeTokens: pool.bridgeTokens,
                    flixRes,
                    flixLexHit,
                    flixDocLen,
                });
            });
            if (flixRes && keptShardIndices.length > 0) {
                flixShardEntries.push({
                    flixRes,
                    keptMask: QuadRankBitVec.fromIndices(idxData.items.length, keptShardIndices),
                });
            }
        }
        totalScanned = rawItems.length;
        const idfMap = {};
        let avgDocLen = 280;
        if (rawItems.length) {
            let sumLen = 0;
            const df = {};
            const nItems = Math.max(catalog?.total_units || 0, rawItems.length);
            const globalDf = catalog?.global_df || {};
            // Use FliX docLens + RRRBitVec popcounts for FliX-indexed shards (zero prepItemBm25!)
            const flixHandledShards = new Set();
            if (flixShardEntries.length && tokens.length) {
                for (const { flixRes, keptMask } of flixShardEntries) {
                    flixHandledShards.add(flixRes);
                    for (const t of tokens) {
                        const tm = flixRes.termMaskForToken(t);
                        if (tm)
                            df[t] = (df[t] || 0) + tm.andCount(keptMask);
                    }
                }
            }
            for (const rItem of rawItems) {
                if (rItem.flixRes && rItem.flixDocLen >= 0) {
                    sumLen += rItem.flixDocLen;
                    if (!flixHandledShards.has(rItem.flixRes) && tokens.length) {
                        const bmPrep = prepItemBm25(rItem.it);
                        for (const t of tokens) {
                            if (bmPrep.titleWords.has(t) || bmPrep.qWords.has(t) || bmPrep.metaWords.has(t) || bmPrep.bodyWords.has(t)) {
                                df[t] = (df[t] || 0) + 1;
                            }
                        }
                    }
                    continue;
                }
                const bmPrep = prepItemBm25(rItem.it);
                sumLen += bmPrep.docLen;
                if (tokens.length) {
                    for (const t of tokens) {
                        if (bmPrep.titleWords.has(t) || bmPrep.qWords.has(t) || bmPrep.metaWords.has(t) || bmPrep.bodyWords.has(t)) {
                            df[t] = (df[t] || 0) + 1;
                        }
                    }
                }
            }
            avgDocLen = sumLen / rawItems.length;
            for (const t of tokens) {
                const effDf = Math.max(globalDf[t] || 0, df[t] || 0);
                idfMap[t] = Math.log((nItems + 1) / (effDf + 0.5)) + 0.5;
            }
        }
        const itemMatchesBridgeTok = (it, tok) => {
            if (!tok)
                return false;
            const bmPrep = prepItemBm25(it);
            if (bmPrep.titleWords.has(tok) ||
                bmPrep.qWords.has(tok) ||
                bmPrep.metaWords.has(tok) ||
                bmPrep.bodyWords.has(tok)) {
                return true;
            }
            if (tok.includes("-") || tok.includes("_")) {
                const subParts = tok.split(/[_\-]+/).filter(Boolean);
                if (subParts.length >= 2 &&
                    subParts.every(p => bmPrep.titleWords.has(p) ||
                        bmPrep.qWords.has(p) ||
                        bmPrep.metaWords.has(p) ||
                        bmPrep.bodyWords.has(p))) {
                    return true;
                }
            }
            return false;
        };
        const itemRecords = [];
        batchEntries = rawItems.map(({ it, idx, vecSlot, vecsPath, vecData, decodedVecs, liveVec, viaGraph, graphReason, viaBridge, bridgeReason, bridgeTokens, flixRes, flixLexHit }) => {
            let bm;
            if (flixRes && !flixLexHit && tokens.length > 0) {
                bm = { score: 0, hits: [], matchedQs: [], lexClauseRisk: 0, lexMinCov: 1 };
                flixLexSkipped++;
            }
            else {
                bm = bm25fScore(it, qTokObj, qLow, idfMap, avgDocLen);
            }
            const matchedBridgeToks = (!flixRes || flixLexHit) && Array.isArray(bridgeTokens) && bridgeTokens.length
                ? bridgeTokens.filter((bt) => itemMatchesBridgeTok(it, bt))
                : [];
            const itemViaBridge = Boolean(viaBridge) || matchedBridgeToks.length > 0;
            const itemBridgeReason = itemViaBridge
                ? (bridgeReason || `O(1) bridge: ${matchedBridgeToks.slice(0, 3).join(", ")}`)
                : "";
            const hitsList = [...(bm.hits || [])];
            if (matchedBridgeToks.length && !hitsList.some((h) => String(h).startsWith("O(1) Bridge:"))) {
                hitsList.push(`O(1) Bridge: ${matchedBridgeToks[0]}`);
            }
            const docVecs = [];
            const vecIndices = [];
            if (hasVecs && liveVec) {
                docVecs.push({
                    f: "live_delta",
                    o: String(it.outcome || ""),
                    d: liveVec,
                    b1: packBinarySignWords(liveVec, { rotate: shouldRotQuery, seed: rotSeed }),
                });
            }
            else {
                const rawSlotVecs = (hasVecs && vecData?.p2v?.[vecSlot] && decodedVecs)
                    ? vecData.p2v[vecSlot]
                    : [];
                for (const vi of rawSlotVecs) {
                    const dv = decodedVecs?.[vi];
                    if (dv) {
                        docVecs.push(dv);
                        vecIndices.push(vi);
                    }
                }
            }
            const rec = {
                it,
                idx,
                vecSlot,
                vecsPath,
                bm: bm.score,
                lexClauseRisk: bm.lexClauseRisk || 0,
                hits: hitsList,
                matchedQs: bm.matchedQs || [],
                viaGraph: Boolean(viaGraph),
                graphReason: graphReason || "",
                viaBridge: itemViaBridge,
                bridgeReason: itemBridgeReason,
            };
            itemRecords.push(rec);
            return {
                it,
                bm: rec.bm,
                lexClauseRisk: rec.lexClauseRisk,
                hits: rec.hits,
                matchedQs: rec.matchedQs,
                docVecs,
                vecData: vecData || null,
                vecIndices,
                viaGraph: rec.viaGraph,
                graphReason: rec.graphReason,
                viaBridge: rec.viaBridge,
                bridgeReason: rec.bridgeReason,
                forceExact: rec.bm > 0,
            };
        });
        if (reuseCacheKey) {
            reusableState = {
                cacheKey: reuseCacheKey,
                poolSignature,
                itemRecords,
                avgDocLen,
                idfMap,
            };
        }
    }
    let stage2PrunedByOutcome = 0;
    let stage2PrunedBySubject = 0;
    let stage2PrunedByTemporal = 0;
    let stage2PrunedTotal = 0;
    if (predicates.hasHardPredicates && batchEntries.length) {
        for (const e of batchEntries) {
            const it = e?.it;
            if (!matchesSearchPredicates(it, predicates)) {
                stage2PrunedTotal++;
                if (!itemMatchesSubjectPredicate(it, predicates.subjectSpec, includeMisc))
                    stage2PrunedBySubject++;
                if (outcomeSet && !outcomeSet.has(String(it?.outcome || "").trim().toUpperCase()))
                    stage2PrunedByOutcome++;
                if (predicates.hasTemporalFilter) {
                    const dMs = parseIsoDateMs(it?.date);
                    if (dMs <= 0 || (predicates.minDateMs > 0 && dMs < predicates.minDateMs) || (predicates.maxDateMs > 0 && dMs > predicates.maxDateMs)) {
                        stage2PrunedByTemporal++;
                    }
                }
            }
        }
    }
    const conformalCurve = params.conformalCurve ?? fdeRouter?.b1_conformal ?? null;
    const effBasePruneFloor = params.basePruneFloor ?? 0.24;
    const stage2FilterSelectivity = batchEntries.length > 0
        ? Number(((batchEntries.length - stage2PrunedTotal) / batchEntries.length).toFixed(4))
        : 1;
    const combinedFilterSelectivity = predicates.hasHardPredicates
        ? Number(Math.min(stage1.predicateStats?.filterSelectivity ?? 1, stage2FilterSelectivity).toFixed(4))
        : 1;
    const baseEarlyStopBudget = qbatActive
        ? qbatInfo.earlyStopBudget
        : qbatConfig?.enabled
            ? qbatConfig.earlyTermination
            : null;
    const resolvedEarlyTermination = params.earlyTermination !== undefined
        ? params.earlyTermination
        : params.qbatEnabled === false
            ? false
            : baseEarlyStopBudget
                ? {
                    ...baseEarlyStopBudget,
                    filterSelectivity: combinedFilterSelectivity,
                    hasFilter: predicates.hasHardPredicates,
                    modeUsed: qbatInfo?.policy?.modeUsed || "consistency",
                }
                : true;
    const siftOptsPass1 = {
        queryVecs,
        qSignWords,
        dim: 256,
        boundMargin: 0.24,
        conformalCurve,
        basePruneFloor: effBasePruneFloor,
        usePcaTree: params.usePcaTree ?? true,
        pcaThreshold: params.pcaThreshold ?? effBasePruneFloor,
        predicates,
        topKCutoff: effTopKCutoff,
        maxRefinements: effMaxRefinements,
        tailReserveRatio: params.tailReserveRatio ?? 0.12,
        tailTemp: params.tailTemp ?? 4.0,
        tailSeed: params.tailSeed,
        earlyTermination: resolvedEarlyTermination,
        qbatPolicy: qbatInfo?.policy || null,
        chamferOpts: resolvedClauseWeights ? { clauseWeights: resolvedClauseWeights } : {},
        isForceExact: (e) => e.bm > 0,
    };
    let hydrationPass1 = null;
    if (hasVecs && typeof adapters.loadVecSlabRanges === "function") {
        hydrationPass1 = await hydrateSplitVecSlabsForBatch(batchEntries, siftOptsPass1, adapters, { signal });
        checkAborted();
    }
    const siftBatch = siftMaxScoreBatch(batchEntries, {
        ...siftOptsPass1,
        precomputedStageA: hydrationPass1?.stageAInfo || null,
        preExactByEntryIdx: hydrationPass1?.preExactByEntryIdx || null,
        slabStats: hydrationPass1?.slabStats || null,
    });
    const rawCandidates = siftBatch.scored
        .filter((e) => {
        if (e.predicatePruned)
            return false;
        if (predicates.hasHardPredicates && !matchesSearchPredicates(e.it, predicates))
            return false;
        const hasScore = (keepEmptyTokenCandidates && !tokens.length) || e.bm > 0 || e.chamfer >= minChamfer;
        return hasScore;
    })
        .map((e) => ({
        it: e.it,
        bm: e.bm,
        lexClauseRisk: e.lexClauseRisk || 0,
        chamfer: e.chamfer,
        minClauseSim: e.minClauseSim || 0,
        clauseRisk: e.clauseRisk || 0,
        clauseSims: Array.isArray(e.clauseSims) ? e.clauseSims : [],
        hits: e.hits || [],
        matchedQs: e.matchedQs || [],
        bestFacet: e.bestFacet || "",
        vecReason: e.vecReason || "",
        spikeFlagged: Boolean(e.spikeFlagged),
        binEst: e.binEst || 0,
        binUpper: e.binUpper || 0,
        tailSampled: Boolean(e.tailSampled),
        inclusionProb: e.inclusionProb ?? null,
        htWeight: e.htWeight ?? null,
        viaGraph: Boolean(e.viaGraph),
        graphReason: e.graphReason || "",
        viaBridge: Boolean(e.viaBridge),
        bridgeReason: e.bridgeReason || "",
    }));
    let candidates = rrfFuseCandidates(rawCandidates, hasVecs, {
        intent,
        query: qAnchor || query,
        hierarchyPrior,
        applyHierarchyPrior: params.applyHierarchyPrior !== false,
        recencyBoost: predicates.recencyBoost,
        recencyHalfLifeDays: predicates.recencyHalfLifeDays,
        referenceDateMs: predicates.referenceDateMs,
    });
    // Q-RAG In-Pipeline Residual Clause Hop (Wu et al.):
    // When a multi-clause query leaves one decomposed clause below `residualClauseFloor` across topK results,
    // run a fast second Stage-1/Stage-2 pass targeting only that missing clause vector + 1-hop neighbors and fuse
    // before filter/CDU stitching so the LLM receives complete dual-clause evidence in a single round-trip.
    const enableResidualHop = params.enableResidualHop !== false;
    const residualClauseFloor = Number.isFinite(Number(params.residualClauseFloor))
        ? Number(params.residualClauseFloor)
        : 0.32;
    const residualCheckK = Math.max(1, Number(params.residualTopK ?? Math.min(8, Math.max(3, cduTopN))));
    const residualHop = {
        triggered: false,
        reason: !enableResidualHop
            ? "disabled"
            : !hasVecs || queryVecs.length < 2
                ? "insufficient_clauses"
                : activeSearchTopicKey
                    ? "topic_locked"
                    : "not_evaluated",
        missingClauseIdx: -1,
        missingClauseText: "",
        floor: residualClauseFloor,
        beforeMinClauseSim: 0,
        afterMinClauseSim: 0,
        beforeClauseCoverage: [],
        afterClauseCoverage: [],
        extraShardsLoaded: 0,
        addedCandidates: 0,
        viaGraphTopics: [],
    };
    if (enableResidualHop && hasVecs && queryVecs.length >= 2 && !activeSearchTopicKey) {
        const computeClauseCoverage = (list) => {
            const cov = new Array(queryVecs.length).fill(0);
            for (const c of list) {
                const cs = Array.isArray(c?.clauseSims) ? c.clauseSims : [];
                for (let qi = 0; qi < queryVecs.length; qi++) {
                    const val = Number(cs[qi] || 0);
                    if (val > cov[qi])
                        cov[qi] = val;
                }
            }
            return cov.map(v => Number(v.toFixed(4)));
        };
        const topCheck = candidates.slice(0, Math.min(candidates.length, residualCheckK));
        const beforeCoverage = computeClauseCoverage(topCheck);
        let worstQi = 0;
        let worstSim = beforeCoverage[0] ?? 0;
        for (let qi = 1; qi < beforeCoverage.length; qi++) {
            if (beforeCoverage[qi] < worstSim) {
                worstSim = beforeCoverage[qi];
                worstQi = qi;
            }
        }
        residualHop.beforeClauseCoverage = beforeCoverage;
        residualHop.beforeMinClauseSim = worstSim;
        residualHop.afterClauseCoverage = [...beforeCoverage];
        residualHop.afterMinClauseSim = worstSim;
        if (worstSim >= residualClauseFloor) {
            residualHop.reason = "all_clauses_covered";
        }
        else {
            // Resolve sub-clause text corresponding to the worst-covered clause vector
            const sourceQueryStr = String(qAnchor || query || "").trim();
            const rawClauses = decomposeQueryClauses(sourceQueryStr, Math.max(5, queryVecs.length));
            const splitParts = sourceQueryStr
                .split(/[,;+]|(?:\s+(?:where|and|vs|with|but)\s+)/i)
                .map(s => s.trim())
                .filter(s => s.length >= 4);
            const pickLowestCoveredSplitPart = () => {
                if (!splitParts.length)
                    return sourceQueryStr;
                let bestPart = splitParts[splitParts.length - 1];
                let lowestCov = Infinity;
                for (const p of splitParts) {
                    const pToks = tokenizeQuery(p).origTokens;
                    if (!pToks.length)
                        continue;
                    let bestRatio = 0;
                    for (const c of topCheck) {
                        const bmPrep = prepItemBm25(c.it);
                        let matched = 0;
                        for (const t of pToks) {
                            if (bmPrep.titleWords.has(t) || bmPrep.qWords.has(t) || bmPrep.metaWords.has(t) || bmPrep.bodyWords.has(t)) {
                                matched++;
                            }
                        }
                        const r = matched / pToks.length;
                        if (r > bestRatio)
                            bestRatio = r;
                    }
                    if (bestRatio < lowestCov) {
                        lowestCov = bestRatio;
                        bestPart = p;
                    }
                }
                return bestPart;
            };
            let missingClauseText = sourceQueryStr;
            if (rawClauses.length === queryVecs.length) {
                missingClauseText = worstQi === 0 && splitParts.length >= 2
                    ? pickLowestCoveredSplitPart()
                    : (rawClauses[worstQi] || sourceQueryStr);
            }
            else if (splitParts.length === queryVecs.length) {
                missingClauseText = splitParts[worstQi] || sourceQueryStr;
            }
            else if (splitParts.length >= 2) {
                missingClauseText = pickLowestCoveredSplitPart();
            }
            else if (rawClauses[worstQi]) {
                missingClauseText = rawClauses[worstQi];
            }
            const missingClauseVec = queryVecs[worstQi];
            const missingClauseSign = qSignWords[worstQi];
            const resQTokObj = tokenizeQuery(missingClauseText.toLowerCase());
            const resQLow = normalizeCommaNumsJs(missingClauseText.toLowerCase());
            const resSessLex = computeSessionLexicalScores(sessions, resQTokObj);
            residualHop.triggered = true;
            residualHop.missingClauseIdx = worstQi;
            residualHop.missingClauseText = missingClauseText;
            const resStage1 = selectStage1Shards({
                allTopics,
                generalShards: allGenShards,
                fdeEntries: fdeRouter?.entries || [],
                fdeFacetIndexes: params.fdeFacetIndexes ?? fdeRouter?.facet_indexes ?? null,
                fdeTables,
                queryVecs: [missingClauseVec],
                qTokObj: resQTokObj,
                rawQ: resQLow,
                sessLexByTopic: resSessLex,
                topicGraph: catalog?.topic_graph || {},
                entityBridge: catalog?.entity_bridge || null,
                intent,
                facetWeights: params.facetWeights || null,
                activeExam,
                activeSearchSubj,
                activeSearchTopicKey: "",
                minTopics: Math.min(3, minTopics),
                maxTopics: Math.min(6, Math.max(3, maxTopics)),
                includeMisc,
                predicates,
                expandGraph: false,
                maxBridgeTopics: 2,
                maxBridgeGeneral: 1,
                qbatConfig: null,
            });
            const resDescriptors = [];
            const seenResPaths = new Set();
            for (const t of resStage1.targetTopics || []) {
                if (t?.idx_path && !seenResPaths.has(t.idx_path)) {
                    seenResPaths.add(t.idx_path);
                    resDescriptors.push({ idx_path: t.idx_path, vecs_path: t.vecs_path || null });
                }
            }
            for (const s of resStage1.targetGeneral || []) {
                if (s?.idx_path && !seenResPaths.has(s.idx_path)) {
                    seenResPaths.add(s.idx_path);
                    resDescriptors.push({ idx_path: s.idx_path, vecs_path: s.vecs_path || null });
                }
            }
            const toLoadInitialRes = resDescriptors.filter(d => !seenStage1Paths.has(d.idx_path));
            for (const d of toLoadInitialRes)
                seenStage1Paths.add(d.idx_path);
            if (toLoadInitialRes.length && typeof adapters.loadShards === "function") {
                await adapters.loadShards(toLoadInitialRes, { loadVecs: true, signal });
                checkAborted();
            }
            const resLoadedShards = resDescriptors.map(d => getShard(d.idx_path)).filter(Boolean);
            const resHopTopics = Math.max(1, effMaxHopTopics || 2);
            const resHopGeneral = Math.max(1, effMaxHopGeneral || 1);
            const resExpanded = expandStage1GraphHops({
                targetTopics: resStage1.targetTopics || [],
                targetGeneral: resStage1.targetGeneral || [],
                allTopics,
                generalShards: allGenShards,
                topicGraph: catalog?.topic_graph || {},
                loadedShards: resLoadedShards,
                activeExam,
                activeSearchSubj,
                activeSearchTopicKey: "",
                includeMisc,
                predicates,
                maxHopTopics: resHopTopics,
                maxHopGeneral: resHopGeneral,
            });
            const resExtraDescriptors = [];
            for (const t of resExpanded.targetTopics || []) {
                if (t?.idx_path && !seenStage1Paths.has(t.idx_path)) {
                    seenStage1Paths.add(t.idx_path);
                    resExtraDescriptors.push({ idx_path: t.idx_path, vecs_path: t.vecs_path || null });
                }
            }
            for (const s of resExpanded.targetGeneral || []) {
                if (s?.idx_path && !seenStage1Paths.has(s.idx_path)) {
                    seenStage1Paths.add(s.idx_path);
                    resExtraDescriptors.push({ idx_path: s.idx_path, vecs_path: s.vecs_path || null });
                }
            }
            if (resExtraDescriptors.length && typeof adapters.loadShards === "function") {
                await adapters.loadShards(resExtraDescriptors, { loadVecs: true, signal });
                checkAborted();
            }
            residualHop.extraShardsLoaded = toLoadInitialRes.length + resExtraDescriptors.length;
            residualHop.viaGraphTopics = [...(resExpanded.graphExpandedTopicKeys || [])];
            const resGraphTopicSet = new Set(resExpanded.graphExpandedTopicKeys || []);
            const resGraphGenSet = new Set(resExpanded.graphExpandedGeneralIds || []);
            const resBridgeTopicSet = new Set(resStage1.bridgeExpandedTopicKeys || []);
            const resBridgeGenSet = new Set(resStage1.bridgeExpandedGeneralIds || []);
            const resGraphReasons = resExpanded.graphEdgeReasons || {};
            const resBridgeReasons = resStage1.bridgeReasons || {};
            const existingPoolPaths = new Set(activePools.map(p => p.idxPath));
            const newResPools = [];
            const resLoadedPoolPaths = new Set();
            for (const t of resExpanded.targetTopics || []) {
                if (!t?.idx_path)
                    continue;
                resLoadedPoolPaths.add(t.idx_path);
                if (!existingPoolPaths.has(t.idx_path)) {
                    newResPools.push({
                        idxPath: t.idx_path,
                        vecsPath: t.vecs_path || null,
                        viaGraph: resGraphTopicSet.has(t.topic_key),
                        graphReason: resGraphReasons[t.topic_key] || "",
                        viaBridge: resBridgeTopicSet.has(t.topic_key),
                        bridgeReason: resBridgeReasons[t.topic_key] || "",
                    });
                }
            }
            for (const s of resExpanded.targetGeneral || []) {
                if (!s?.idx_path)
                    continue;
                resLoadedPoolPaths.add(s.idx_path);
                if (!existingPoolPaths.has(s.idx_path)) {
                    newResPools.push({
                        idxPath: s.idx_path,
                        vecsPath: s.vecs_path || null,
                        viaGraph: resGraphGenSet.has(s.shard_id),
                        graphReason: resGraphReasons[s.shard_id] || "",
                        viaBridge: resBridgeGenSet.has(s.shard_id),
                        bridgeReason: resBridgeReasons[s.shard_id] || "",
                    });
                }
            }
            const resTokens = resQTokObj.allTokens || [];
            const resIdfMap = {};
            const resNewRawItems = [];
            const seenNewResPaths = new Set();
            for (const pool of newResPools) {
                if (!pool.idxPath || seenNewResPaths.has(pool.idxPath))
                    continue;
                seenNewResPaths.add(pool.idxPath);
                const idxData = getShard(pool.idxPath);
                if (!idxData?.items)
                    continue;
                if (idxData._mvcc)
                    mvccShardsWithDeltas += 1;
                const vecData = pool.vecsPath ? getVecShard(pool.vecsPath) : null;
                const decodedVecs = vecData ? prepareShardDocVecs(vecData) : null;
                idxData.items.forEach((it, idx) => {
                    if (predicates.policy?.enforced) {
                        const pv = evaluateKbItemPolicy(it, predicates.policy);
                        if (!pv.allowed) {
                            recordPipelinePolicyBlock(pv, false);
                            return;
                        }
                    }
                    if (!itemMatchesSubjectPredicate(it, predicates.subjectSpec, includeMisc))
                        return;
                    const vecSlot = idxData._mvcc && !it._mvccEpoch && it.vecs_idx === undefined ? idx : ((it.vecs_idx !== undefined && it.vecs_idx !== null) ? it.vecs_idx : idx);
                    const liveKey = String(it.doc_id || it.url || "").trim();
                    const liveVec = liveKey && idxData._liveVecsByDocKey?.get(liveKey) || null;
                    resNewRawItems.push({
                        it,
                        vecSlot,
                        vecData: liveVec ? null : vecData,
                        decodedVecs: liveVec ? null : decodedVecs,
                        liveVec,
                        viaGraph: pool.viaGraph,
                        graphReason: pool.graphReason,
                        viaBridge: pool.viaBridge,
                        bridgeReason: pool.bridgeReason,
                    });
                });
            }
            totalScanned += resNewRawItems.length;
            // Also include Pass-1 batchEntries that are NOT already in `topCheck` (or belong to Pass-2 selected shards)
            // so docs previously suppressed by multi-clause downside penalty can be rescued for the missing clause.
            const topCheckKeySet = new Set(topCheck.map((c) => `${c.it?.url}::${c.it?.doc_id}`));
            const allResItemsForIdf = [
                ...resNewRawItems.map(r => r.it),
                ...batchEntries.map(e => e.it),
            ];
            let resAvgDocLen = 280;
            if (allResItemsForIdf.length && resTokens.length) {
                let sumLen = 0;
                const df = {};
                const nItems = Math.max(catalog?.total_units || 0, totalScanned, allResItemsForIdf.length);
                const globalDf = catalog?.global_df || {};
                for (const it of allResItemsForIdf) {
                    const bmPrep = prepItemBm25(it);
                    sumLen += bmPrep.docLen;
                    for (const t of resTokens) {
                        if (bmPrep.titleWords.has(t) || bmPrep.qWords.has(t) || bmPrep.metaWords.has(t) || bmPrep.bodyWords.has(t)) {
                            df[t] = (df[t] || 0) + 1;
                        }
                    }
                }
                resAvgDocLen = sumLen / allResItemsForIdf.length;
                for (const t of resTokens) {
                    const effDf = Math.max(globalDf[t] || 0, df[t] || 0);
                    resIdfMap[t] = Math.log((nItems + 1) / (effDf + 0.5)) + 0.5;
                }
            }
            const resBatchEntries = [];
            const seenResItemKeys = new Set();
            for (const r of resNewRawItems) {
                const ik = `${r.it?.url}::${r.it?.doc_id}`;
                if (seenResItemKeys.has(ik))
                    continue;
                seenResItemKeys.add(ik);
                const bm = bm25fScore(r.it, resQTokObj, resQLow, resIdfMap, resAvgDocLen);
                const docVecs = [];
                const vecIndices = [];
                if (hasVecs && r.liveVec) {
                    docVecs.push({
                        f: "live_delta",
                        o: String(r.it.outcome || ""),
                        d: r.liveVec,
                        b1: packBinarySignWords(r.liveVec, { rotate: shouldRotQuery, seed: rotSeed }),
                    });
                }
                else {
                    const rawSlotVecs = (r.vecData?.p2v?.[r.vecSlot] && r.decodedVecs) ? r.vecData.p2v[r.vecSlot] : [];
                    for (const vi of rawSlotVecs) {
                        const dv = r.decodedVecs?.[vi];
                        if (dv) {
                            docVecs.push(dv);
                            vecIndices.push(vi);
                        }
                    }
                }
                resBatchEntries.push({
                    it: r.it,
                    bm: bm.score,
                    resBm: bm.score,
                    lexClauseRisk: bm.lexClauseRisk || 0,
                    hits: bm.hits || [],
                    matchedQs: bm.matchedQs || [],
                    docVecs,
                    vecData: r.vecData || null,
                    vecIndices,
                    viaGraph: Boolean(r.viaGraph),
                    graphReason: r.graphReason || "",
                    viaBridge: Boolean(r.viaBridge),
                    bridgeReason: r.bridgeReason || "",
                    forceExact: bm.score > 0,
                });
            }
            for (const e of batchEntries) {
                const ik = `${e.it?.url}::${e.it?.doc_id}`;
                if (topCheckKeySet.has(ik) || seenResItemKeys.has(ik))
                    continue;
                seenResItemKeys.add(ik);
                const bm = resTokens.length
                    ? bm25fScore(e.it, resQTokObj, resQLow, resIdfMap, resAvgDocLen)
                    : { score: 0, hits: [], matchedQs: [] };
                resBatchEntries.push({
                    ...e,
                    resBm: bm.score,
                    resHits: bm.hits || [],
                    resMatchedQs: bm.matchedQs || [],
                    forceExact: bm.score > 0,
                });
            }
            const resPruneFloor = Math.min(effBasePruneFloor, Math.max(0.18, residualClauseFloor - 0.04));
            const resSiftOpts = {
                queryVecs: [missingClauseVec],
                qSignWords: [missingClauseSign],
                dim: 256,
                boundMargin: 0.24,
                conformalCurve,
                basePruneFloor: resPruneFloor,
                usePcaTree: params.usePcaTree ?? true,
                pcaThreshold: Math.min(params.pcaThreshold ?? effBasePruneFloor, resPruneFloor),
                predicates,
                topKCutoff: Math.max(8, Math.min(effTopKCutoff, 16)),
                maxRefinements: Math.min(120, effMaxRefinements),
                tailReserveRatio: params.tailReserveRatio ?? 0.12,
                tailTemp: params.tailTemp ?? 4.0,
                tailSeed: params.tailSeed,
                earlyTermination: resolvedEarlyTermination,
                qbatPolicy: qbatInfo?.policy || null,
                isForceExact: (entry) => entry.resBm > 0,
            };
            let resHydration = null;
            if (typeof adapters.loadVecSlabRanges === "function") {
                resHydration = await hydrateSplitVecSlabsForBatch(resBatchEntries, resSiftOpts, adapters, { signal });
                checkAborted();
                if (resHydration?.slabStats && siftBatch.stats) {
                    siftBatch.stats.slabRangeRequests = (siftBatch.stats.slabRangeRequests || 0) + (resHydration.slabStats.slabRangeRequests || 0);
                    siftBatch.stats.slabBytesFetched = (siftBatch.stats.slabBytesFetched || 0) + (resHydration.slabStats.slabBytesFetched || 0);
                    siftBatch.stats.slabVecsHydrated = (siftBatch.stats.slabVecsHydrated || 0) + (resHydration.slabStats.slabVecsHydrated || 0);
                }
            }
            const resBatch = siftMaxScoreBatch(resBatchEntries, {
                ...resSiftOpts,
                precomputedStageA: resHydration?.stageAInfo || null,
                preExactByEntryIdx: resHydration?.preExactByEntryIdx || null,
                slabStats: resHydration?.slabStats || null,
            });
            const resRawHits = resBatch.scored
                .filter((e) => {
                if (e.predicatePruned)
                    return false;
                if (predicates.hasHardPredicates && !matchesSearchPredicates(e.it, predicates))
                    return false;
                const passesVec = Number(e.chamfer || 0) >= residualClauseFloor;
                const passesLex = Number(e.resBm || 0) > 0 && (!e.docVecs?.length || Number(e.chamfer || 0) >= Math.min(0.22, residualClauseFloor * 0.65));
                return passesVec || passesLex;
            })
                .sort((a, b) => (Number(b.chamfer || 0) - Number(a.chamfer || 0)) ||
                (Number(b.resBm || 0) - Number(a.resBm || 0)));
            if (resRawHits.length > 0) {
                const candMap = new Map(candidates.map(c => [`${c.it?.url}::${c.it?.doc_id}`, c]));
                const top1Rrf = Number(candidates[0]?.rrf || 0.12);
                const topResSlotLimit = Math.max(1, Math.min(2, Math.floor(residualCheckK / 2)));
                let newlyAdded = 0;
                for (let rIdx = 0; rIdx < resRawHits.length; rIdx++) {
                    const rh = resRawHits[rIdx];
                    const rk = `${rh.it?.url}::${rh.it?.doc_id}`;
                    const resSim = Number(rh.chamfer || 0);
                    const existing = candMap.get(rk);
                    if (existing) {
                        const prevCs = Array.isArray(existing.clauseSims) && existing.clauseSims.length === queryVecs.length
                            ? [...existing.clauseSims]
                            : new Array(queryVecs.length).fill(0);
                        prevCs[worstQi] = Math.max(prevCs[worstQi] || 0, resSim);
                        existing.clauseSims = prevCs;
                        existing.minClauseSim = Math.min(...prevCs);
                        existing.viaResidualHop = true;
                        existing.residualClauseIdx = worstQi;
                        existing.residualClauseSim = Number(resSim.toFixed(4));
                        if (resSim >= residualClauseFloor) {
                            // Elevate corroborated Pass-1 tail hit so it surfaces inside topK / coherentUnits
                            const targetBand = top1Rrf * Math.max(0.76, 0.94 - rIdx * 0.05);
                            existing.rrf = Math.max(existing.rrf, targetBand);
                        }
                        if (!existing.hits.includes("Residual Clause Hop")) {
                            existing.hits = [...existing.hits, "Residual Clause Hop"];
                        }
                        continue;
                    }
                    // Compute exact multi-clause scores on winning residual docs when docVecs exist
                    const multiExact = rh.docVecs?.length
                        ? scoreChamferMultiVec(queryVecs, rh.docVecs, resolvedClauseWeights ? { clauseWeights: resolvedClauseWeights } : {})
                        : null;
                    const fullClauseSims = multiExact && multiExact.clauseSims?.length === queryVecs.length
                        ? multiExact.clauseSims.map((v, qi) => (qi === worstQi ? Math.max(v, resSim) : v))
                        : queryVecs.map((_, qi) => (qi === worstQi ? resSim : 0));
                    const mergedHits = Array.from(new Set([...(rh.hits || []), ...(rh.resHits || []), "Residual Clause Hop"]));
                    const mergedMatchedQs = (rh.matchedQs?.length ? rh.matchedQs : rh.resMatchedQs) || [];
                    const resRankBoost = rIdx < topResSlotLimit
                        ? top1Rrf * Math.max(0.82, 0.96 - rIdx * 0.05)
                        : top1Rrf * Math.max(0.45, 0.72 - rIdx * 0.04);
                    const fusedItem = {
                        it: rh.it,
                        bm: Math.max(Number(rh.bm || 0), Number(rh.resBm || 0)),
                        lexClauseRisk: rh.lexClauseRisk || 0,
                        chamfer: Math.max(Number(multiExact?.chamfer || 0), resSim * 0.85),
                        minClauseSim: Math.min(...fullClauseSims),
                        clauseRisk: Number(multiExact?.clauseRisk || 0),
                        clauseSims: fullClauseSims,
                        hits: mergedHits,
                        matchedQs: mergedMatchedQs,
                        bestFacet: rh.bestFacet || multiExact?.bestFacet || "",
                        vecReason: rh.vecReason || multiExact?.vecReason || "",
                        spikeFlagged: Boolean(multiExact?.spikeFlagged),
                        binEst: rh.binEst || 0,
                        binUpper: rh.binUpper || 0,
                        tailSampled: Boolean(rh.tailSampled),
                        inclusionProb: rh.inclusionProb ?? null,
                        htWeight: rh.htWeight ?? null,
                        viaGraph: Boolean(rh.viaGraph),
                        graphReason: rh.graphReason || "",
                        viaBridge: Boolean(rh.viaBridge),
                        bridgeReason: rh.bridgeReason || "",
                        viaResidualHop: true,
                        residualClauseIdx: worstQi,
                        residualClauseSim: Number(resSim.toFixed(4)),
                        rrf: Number(resRankBoost.toFixed(6)),
                        riskScore: 0,
                    };
                    candidates.push(fusedItem);
                    candMap.set(rk, fusedItem);
                    newlyAdded++;
                }
                candidates.sort((a, b) => b.rrf - a.rrf || b.bm - a.bm || (b.it?.date || "").localeCompare(a.it?.date || ""));
                const afterCoverage = computeClauseCoverage(candidates.slice(0, Math.min(candidates.length, residualCheckK)));
                residualHop.afterClauseCoverage = afterCoverage;
                residualHop.afterMinClauseSim = Math.min(...afterCoverage);
                residualHop.addedCandidates = newlyAdded;
                residualHop.reason = newlyAdded > 0 || residualHop.afterMinClauseSim >= residualClauseFloor
                    ? "missing_clause_rescued"
                    : "existing_candidates_updated";
            }
            else {
                residualHop.reason = "no_residual_hits";
            }
        }
    }
    let filterInfo = {
        used: false,
        reason: filterEnabled ? (hasVecs ? "not_requested" : "offline_bm25f") : "disabled_by_routing",
        model: filterEnabled ? "" : "off",
        kept: 0,
        dropped: 0,
    };
    if (filterEnabled && typeof adapters.filterCandidates === "function" && filterQuery && candidates.length >= 2) {
        const decision = selectCandidatesForFinalFilter(candidates, {
            query: filterQuery,
            useVectors: hasVecs,
            minPool: 2,
            maxPool: maxFilterPool,
            decisiveMargin: 0.25,
        });
        if (decision.required && decision.borderline.length >= 2) {
            try {
                const payloadCandidates = formatFilterBorderlinePayload(decision.borderline);
                const ff = await adapters.filterCandidates({
                    query: filterQuery,
                    intent,
                    candidates,
                    decision,
                    payloadCandidates,
                    useVectors: hasVecs,
                    signal,
                });
                checkAborted();
                if (ff && Array.isArray(ff.candidates)) {
                    const prevLen = candidates.length;
                    candidates = ff.candidates;
                    filterInfo = {
                        used: Boolean(ff.used),
                        debiasedConsensus: Boolean(ff.debiasedConsensus),
                        reason: ff.reason || decision.reason || "borderline",
                        model: ff.model || ff.modelUsed || FINAL_FILTER_MODEL,
                        thinkingLevel: ff.thinkingLevel || FINAL_FILTER_LEVEL,
                        kept: ff.kept ?? (ff.used ? ff.candidates.filter((c) => c.llmVerified).length : 0),
                        dropped: ff.dropped ?? (ff.used ? Math.max(0, prevLen - ff.candidates.length) : 0),
                    };
                }
                else if (ff && (Array.isArray(ff.keep_ids) || Array.isArray(ff.drop_ids) || ff.forward || ff.reverse)) {
                    const prevLen = candidates.length;
                    candidates = applyFinalFilterVerdicts(candidates, ff);
                    const dropCount = Array.isArray(ff.drop_ids) ? ff.drop_ids.length : Math.max(0, prevLen - candidates.length);
                    const keptCount = Math.max(0, decision.borderline.length - dropCount);
                    filterInfo = {
                        used: true,
                        debiasedConsensus: Boolean(ff.debiasedConsensus || (ff.forward && ff.reverse)),
                        reason: ff.reason || decision.reason || "borderline",
                        model: ff.modelUsed || ff.model || FINAL_FILTER_MODEL,
                        thinkingLevel: ff.thinkingLevel || FINAL_FILTER_LEVEL,
                        kept: keptCount,
                        dropped: dropCount,
                    };
                }
                else {
                    filterInfo = { used: false, reason: ff?.reason || "empty_filter_response", model: "", kept: 0, dropped: 0 };
                }
            }
            catch (err) {
                if (err?.name === "AbortError" || isAdapterAborted())
                    throw err;
                filterInfo = { used: false, reason: "filter_error", model: "", kept: 0, dropped: 0 };
            }
        }
        else {
            filterInfo = { used: false, reason: decision.reason || "decisive_top_match", model: "", kept: 0, dropped: 0 };
        }
    }
    const diverseCdusEnabled = params.diverse !== false;
    const effCduPoolN = diverseCdusEnabled ? Math.max(cduTopN, maxCdus * 3) : cduTopN;
    const coherentUnits = computeCdus && candidates.length
        ? stitchCoherentDocumentUnits(candidates.slice(0, effCduPoolN), candidates, {
            maxUnits: maxCdus,
            maxGroupParts,
            query,
            diverse: diverseCdusEnabled,
            diversityLambda: params.diversityLambda,
        })
        : [];
    const diversityStats = summarizeDiversityMetrics(coherentUnits.length ? coherentUnits : candidates.slice(0, maxCdus));
    const conflicts = computeConflicts && query && candidates.length >= 2
        ? detectCrossSourceContradictions(candidates.slice(0, cduTopN).map((c, idx) => ({
            id: c.it?.url || `${c.it?.doc_id || "res"}#${c.it?.part_idx || idx}`,
            docId: c.it?.doc_id || c.it?.url || "",
            title: c.it?.title || c.it?.session || "Study Unit",
            date: c.it?.date || "",
            matchedQs: c.matchedQs,
            it: c.it,
        })), query, { maxConflicts })
        : [];
    let finalQbatInfo = qbatInfo;
    if ((!finalQbatInfo || !finalQbatInfo.features?.valid) && qbatConfig) {
        const s2Scores = siftBatch.scored
            .map((e) => (hasVecs && e.chamfer > 0 ? e.chamfer : Math.max(e.bm || 0, e.chamfer || 0)))
            .filter((v) => Number.isFinite(v) && v > 0);
        if (s2Scores.length >= 2) {
            const s2Features = extractQueryHardnessFeatures(hasVecs && siftBatch.scored.some((e) => e.chamfer > 0)
                ? {
                    similarities: s2Scores,
                    pLow: qbatConfig.pLow,
                    pHigh: qbatConfig.pHigh,
                    initialCandidateN: qbatConfig.initialCandidateN,
                    filterSelectivity: combinedFilterSelectivity,
                    hasFilter: predicates.hasHardPredicates,
                    predicateCount: (predicates.activeFilters || []).length,
                }
                : {
                    lexicalScores: s2Scores,
                    pLow: qbatConfig.pLow,
                    pHigh: qbatConfig.pHigh,
                    initialCandidateN: qbatConfig.initialCandidateN,
                    filterSelectivity: combinedFilterSelectivity,
                    hasFilter: predicates.hasHardPredicates,
                    predicateCount: (predicates.activeFilters || []).length,
                });
            if (s2Features.valid) {
                finalQbatInfo = allocateSearchAndContextBudgets({
                    features: s2Features,
                    config: qbatConfig,
                    role: qbatRole,
                    baseSearchParams: {
                        minTopics: Math.max(1, Math.min(minTopics, expanded.targetTopics?.length || 1)),
                        maxTopics: Math.max(maxTopics, (expanded.targetTopics?.length || 0) + (expanded.targetGeneral?.length || 0)),
                        maxHopTopics,
                        maxHopGeneral,
                        maxRefinements,
                        topKCutoff,
                    },
                });
            }
        }
    }
    const finalQbatActive = Boolean(qbatConfig?.enabled && finalQbatInfo?.features?.valid);
    const retrievalLabel = hasVecs
        ? (filterInfo.used ? "MUVERA + SiftMax + Flash-Lite" : "MUVERA + SiftMax + RRF")
        : (filterInfo.used ? "BM25F + Flash-Lite" : "BM25F + Outcome RRF");
    const totalPolicyBlocked = stage1PolicyBlocked + stage2PolicyBlocked + (siftBatch?.stats?.policyPruned || 0);
    const policyStats = {
        enforced: Boolean(predicates.policy?.enforced),
        maxSensitivity: predicates.policy?.maxSensitivity || "internal",
        tenantId: predicates.policy?.tenantId || "",
        stage1Blocked: stage1PolicyBlocked,
        stage2Blocked: stage2PolicyBlocked,
        stageABlocked: siftBatch?.stats?.policyPruned || 0,
        blockedCount: totalPolicyBlocked,
        blockedByCode: policyBlockedByCode,
    };
    return {
        query,
        qAnchor,
        qTokObj,
        activeSearchSubj,
        activeSearchTopicKey,
        intent,
        intentProfile,
        outcomeFilter: outcomeTargets,
        policyStats,
        predicatePushdown: {
            activeFilters: predicates.activeFilters || [],
            outcomeFilter: outcomeTargets,
            subjectMode: predicates.subjectSpec?.mode || "all-study",
            subjects: predicates.subjectSpec?.subjects ? Array.from(predicates.subjectSpec.subjects) : null,
            minDateMs: predicates.minDateMs || 0,
            maxDateMs: predicates.maxDateMs || 0,
            recencyDays: predicates.recencyDays || 0,
            recencyBoost: predicates.recencyBoost || 0,
            recencyHalfLifeDays: predicates.recencyHalfLifeDays || 30,
            filterSelectivity: combinedFilterSelectivity,
            stage1: stage1.predicateStats || null,
            stage2PrunedByOutcome,
            stage2PrunedBySubject,
            stage2PrunedByTemporal,
            stage2PrunedByPolicy: stage2PolicyBlocked,
            stage2PrunedTotal,
            stageA: siftBatch?.stats
                ? {
                    predicatePruned: siftBatch.stats.predicatePruned || 0,
                    policyPruned: siftBatch.stats.policyPruned || 0,
                    filterSelectivity: siftBatch.stats.filterSelectivity ?? 1,
                    pcaPredicatePrunedLeaves: siftBatch.stats.pcaPredicatePrunedLeaves || 0,
                }
                : null,
        },
        hasVecs,
        allTopics,
        targetTopics: expanded.targetTopics || [],
        targetGeneral: expanded.targetGeneral || [],
        graphTopicSet,
        graphGenSet,
        graphEdgeReasons,
        bridgeTopicSet,
        bridgeGenSet,
        bridgeReasons,
        matchedBridgeKeys,
        bestFacetByTopic: stage1.bestFacetByTopic || {},
        facetProbeOrder: stage1.facetProbeOrder || FDE_FACET_BUCKETS,
        stage1FacetWeights: stage1.stage1FacetWeights || null,
        totalScanned,
        flixStats: {
            flixUsed: flixShardsUsed > 0,
            flixShardsUsed,
            flixPredPruned,
            flixLexSkipped,
            flixBytesTotal,
        },
        siftBatch,
        siftMaxStats: hasVecs ? siftBatch.stats : null,
        candidates,
        filterInfo,
        coherentUnits,
        hierarchyPrior,
        diversityStats,
        conflicts,
        residualHop,
        retrievalLabel,
        reusableState,
        mvcc: mvccSnap || mvccShardsWithDeltas > 0
            ? {
                version: mvccSnap?.version ?? null,
                shardsWithDeltas: mvccShardsWithDeltas,
            }
            : null,
        qbat: finalQbatInfo ? {
            active: finalQbatActive,
            role: finalQbatInfo.policy.role,
            modeUsed: finalQbatInfo.policy.modeUsed,
            modeConfigured: finalQbatInfo.policy.modeConfigured,
            tierLabel: finalQbatInfo.tierLabel,
            features: finalQbatInfo.features,
            prediction: finalQbatInfo.prediction,
            searchBudget: finalQbatInfo.searchBudget,
            earlyStopBudget: finalQbatInfo.earlyStopBudget || null,
            earlyTermination: hasVecs && siftBatch?.stats
                ? {
                    earlyTerminated: Boolean(siftBatch.stats.earlyTerminated),
                    reason: siftBatch.stats.earlyTerminationReason || "not_triggered",
                    probeWaves: siftBatch.stats.earlyProbeWaves || 0,
                    skipped: siftBatch.stats.earlyStoppedSkipped || 0,
                    filterSelectivity: combinedFilterSelectivity,
                }
                : null,
            contextBudget: finalQbatInfo.contextBudget,
        } : null,
    };
}
//# sourceMappingURL=pipeline.js.map