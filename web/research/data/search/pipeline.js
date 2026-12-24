import { DEFAULT_QBAT_CONFIG, allocateSearchAndContextBudgets, extractQueryHardnessFeatures, normalizeQbatConfig, } from "../qbat.js";
import { evaluateKbItemPolicy } from "../../security/security-core.js";
import { FINAL_FILTER_LEVEL, FINAL_FILTER_MODEL, SEARCH_STOPWORDS, bm25fScore, decomposeQueryClauses, decomposeQueryClausesDetailed, extractLexicalSubClauses, extractRm3ExpansionTerms, normalizeCommaNumsJs, prepItemBm25, scoreRm3ExpansionOnItem, simpleStem, splitLexWords, tokenizeQuery, } from "./lexical.js";
import { FDE_FACET_BUCKETS, RABITQ_ROT_SEED, computeTemporalRecencyScore, computeVectorRocchioShift, decodeInt8B64, dotFloat, itemMatchesSubjectPredicate, matchesSearchPredicates, normalizeFdeFacetGroup, normalizeSearchPredicates, packBinarySignWords, parseIsoDateMs, prepareShardDocVecs, projectQueryVecRae, } from "./vectors-predicates.js";
import { matchesCurriculumPredicates, normalizeCurriculumExam } from "./curriculum.js";
import { QuadRankBitVec, buildQueryMuveraFDE, dotSparseFde, hydrateFdeRouterBinarySlab, queryFlixShard, } from "./succinct-flix.js";
import { classifyQueryGranularityIntent, computeEntropyGatedGranularityPrior, inferItemHierarchyProfile, resolveRetrievalIntentProfile, } from "./hierarchy.js";
import { hydrateSplitVecSlabsForBatch, scoreChamferMultiVec, siftMaxScoreBatch } from "./siftmax.js";
import { applyFinalFilterVerdicts, computeFilterCandidateIds, detectCrossSourceContradictions, rrfFuseCandidates, selectCandidatesForFinalFilter, stitchCoherentDocumentUnits, summarizeDiversityMetrics, } from "./rerank-cdu.js";
import { buildBipartiteEntityPassageGraph, classifyHippoQueryMode, extractSeedEntitiesFromInputs, runHippoRagPpr, scoreItemAgainstPprEntities, } from "./hipporag-ppr.js";
// ============================================================================
// Consolidated from src/research/data/search/fde-stage1.ts
// ============================================================================
// Stage-1 shard router: Multi-facet MUVERA FDE, O(1) Entity Bridge, k-truss 1-hop graph expansion, and QBAT budget sizing.
export function expandStage1GraphHops({ targetTopics = [], targetGeneral = [], allTopics = [], generalShards = [], topicGraph = {}, loadedShards = [], activeExam = "", activeSearchSubj = "all-study", activeSearchTopicKey = "", includeMisc = false, predicates = null, outcomeFilter = "", subjectFilter = null, dateFrom = "", dateTo = "", recencyDays = 0, referenceDate = null, exam = "", examFilter = null, stage = "", stages = null, stageFilter = null, stageMask = 0, syllabusNode = "", syllabusNodes = null, syllabusMask = 0, curriculumStrict = false, maxHopTopics = 3, maxHopGeneral = 2, minEdgeScore = 0.50, entityBridge = null, bipartiteGraph = null, seedEntities = null, promptPrfEntities = null, query = "", rawQ = "", qTokObj = null, intent = "", enablePpr = true, pprAlpha = undefined, pprMaxIterations = 24, pprChainTransitionShare = undefined, } = {}) {
    const emptyPprMeta = {
        active: false,
        mode: "exact_lookup",
        alpha: 0.68,
        iterations: 0,
        converged: true,
        l1Delta: 0,
        seedEntities: [],
        seedPassages: [],
        multiHopCount: 0,
        graphEntityCount: 0,
        graphPassageCount: 0,
        graphEdgeCount: 0,
        topEntitiesByTarget: {},
    };
    if (activeSearchTopicKey) {
        return {
            targetTopics: [...targetTopics],
            targetGeneral: [...targetGeneral],
            graphExpandedTopicKeys: [],
            graphExpandedGeneralIds: [],
            graphEdgeReasons: {},
            graphCorroborationByKey: {},
            pprScoresByKey: {},
            pprTraceByKey: {},
            pprEntityScores: {},
            pprMeta: emptyPprMeta,
        };
    }
    const effPredicates = predicates || (outcomeFilter || subjectFilter || dateFrom || dateTo || Number(recencyDays || 0) > 0 ||
        exam || examFilter || activeExam || stage || stages || stageFilter || Number(stageMask || 0) > 0 ||
        syllabusNode || syllabusNodes || Number(syllabusMask || 0) > 0 || curriculumStrict
        ? normalizeSearchPredicates({
            outcomeFilter,
            subjectFilter,
            activeSearchSubj,
            includeMisc,
            dateFrom,
            dateTo,
            recencyDays,
            referenceDate,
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
        : null);
    const effIncludeMisc = effPredicates ? effPredicates.includeMisc : includeMisc;
    const normActiveExam = normalizeCurriculumExam(activeExam);
    const topicByKey = new Map();
    for (const t of allTopics) {
        if (t?.exam && normActiveExam && normalizeCurriculumExam(t.exam) !== normActiveExam)
            continue;
        if (effPredicates) {
            if (!matchesSearchPredicates(t, effPredicates, { isShardMeta: true }))
                continue;
        }
        else if (activeSearchSubj !== "all" && activeSearchSubj !== "all-study" && t?.subject !== activeSearchSubj) {
            continue;
        }
        if (t?.topic_key)
            topicByKey.set(t.topic_key, t);
    }
    const generalById = new Map();
    for (const s of generalShards) {
        if (!effIncludeMisc && s?.shard_id === "misc")
            continue;
        if (effPredicates) {
            if (!matchesSearchPredicates(s, effPredicates, { isShardMeta: true }))
                continue;
        }
        else if (activeSearchSubj !== "all" && activeSearchSubj !== "all-study" && !(s?.subjects || []).includes(activeSearchSubj)) {
            continue;
        }
        if (s?.shard_id)
            generalById.set(s.shard_id, s);
    }
    // Symmetric adjacency over topicGraph for query-time triangle corroboration between Stage-1 seeds
    const graphAdj = new Map();
    const addAdj = (a, b) => {
        if (!a || !b || a === b)
            return;
        if (!graphAdj.has(a))
            graphAdj.set(a, new Set());
        if (!graphAdj.has(b))
            graphAdj.set(b, new Set());
        graphAdj.get(a).add(b);
        graphAdj.get(b).add(a);
    };
    for (const [srcNode, edgeList] of Object.entries(topicGraph || {})) {
        const bareSrc = srcNode.startsWith("__general__::") ? srcNode.slice("__general__::".length) : srcNode;
        if (!Array.isArray(edgeList))
            continue;
        for (const edge of edgeList) {
            const sc = Number(edge?.score || 0);
            if (sc < minEdgeScore)
                continue;
            const bareTgt = edge?.topic_key || edge?.shard_id || "";
            if (bareTgt)
                addAdj(bareSrc, bareTgt);
        }
    }
    const seenTopics = new Set(targetTopics.map((t) => t?.topic_key).filter(Boolean));
    const seenGeneral = new Set(targetGeneral.map((s) => s?.shard_id).filter(Boolean));
    const scoredNeighborTopics = new Map();
    const scoredNeighborGeneral = new Map();
    const graphEdgeReasons = {};
    const graphCorroborationByKey = {};
    const recordCandidateEdge = (targetMap, targetObj, targetId, score, viaLabel, meta = {}) => {
        if (!targetObj || !targetId || score < minEdgeScore)
            return;
        const seedId = String(meta.seedId || `via:${viaLabel || "seed"}`);
        const bareNode = String(meta.bareNode || "");
        const isTopicSeed = Boolean(meta.isTopicSeed);
        const edgeTruss = Math.max(2, Number(meta.truss || 2) || 2);
        const edgeTriangles = Math.max(0, Number(meta.triangles || 0) || 0);
        let rec = targetMap.get(targetId);
        if (!rec) {
            rec = {
                targetObj,
                targetId,
                seedEdges: new Map(),
                maxScore: 0,
                maxTruss: 2,
                maxGraphTriangles: 0,
                bestVia: viaLabel || targetId,
            };
            targetMap.set(targetId, rec);
        }
        const prevSeed = rec.seedEdges.get(seedId);
        if (!prevSeed || score > prevSeed.score || (score === prevSeed.score && edgeTruss > prevSeed.truss)) {
            rec.seedEdges.set(seedId, {
                score,
                truss: edgeTruss,
                triangles: edgeTriangles,
                via: viaLabel || targetId,
                bareNode,
                isTopicSeed,
            });
        }
        if (score > rec.maxScore) {
            rec.maxScore = score;
            rec.bestVia = viaLabel || targetId;
        }
        if (edgeTruss > rec.maxTruss)
            rec.maxTruss = edgeTruss;
        if (edgeTriangles > rec.maxGraphTriangles)
            rec.maxGraphTriangles = edgeTriangles;
    };
    const addTopicHop = (tkey, score, viaLabel, meta = {}) => {
        if (!tkey || seenTopics.has(tkey) || !topicByKey.has(tkey))
            return;
        recordCandidateEdge(scoredNeighborTopics, topicByKey.get(tkey), tkey, score, viaLabel, meta);
    };
    const addGeneralHop = (sid, score, viaLabel, meta = {}) => {
        if (!sid || seenGeneral.has(sid) || !generalById.has(sid))
            return;
        recordCandidateEdge(scoredNeighborGeneral, generalById.get(sid), sid, score, viaLabel, meta);
    };
    // Edge source 1: Catalog topicGraph / generalGraph
    for (const t of targetTopics) {
        const tKey = t?.topic_key;
        const edges = topicGraph?.[tKey] || [];
        const viaLabel = `${t.title || tKey}`;
        for (const edge of edges) {
            const sc = Number(edge?.score || 0);
            const meta = {
                seedId: `t:${tKey}`,
                bareNode: tKey,
                isTopicSeed: true,
                truss: edge?.truss,
                triangles: edge?.triangles,
            };
            if (edge?.topic_key) {
                addTopicHop(edge.topic_key, sc, viaLabel, meta);
            }
            else if (edge?.shard_id) {
                addGeneralHop(edge.shard_id, sc, viaLabel, meta);
            }
        }
    }
    for (const sh of targetGeneral) {
        const shId = sh?.shard_id || sh?.shard_key || "";
        const edges = topicGraph?.[sh?.shard_key] || topicGraph?.[sh?.shard_id] || [];
        const viaLabel = `${sh.title || shId}`;
        for (const edge of edges) {
            const sc = Number(edge?.score || 0);
            const meta = {
                seedId: `g:${shId}`,
                bareNode: shId,
                isTopicSeed: false,
                truss: edge?.truss,
                triangles: edge?.triangles,
            };
            if (edge?.topic_key) {
                addTopicHop(edge.topic_key, sc, viaLabel, meta);
            }
            else if (edge?.shard_id) {
                addGeneralHop(edge.shard_id, sc, viaLabel, meta);
            }
        }
    }
    // Edge source 2: Cross-links inside already loaded shard items (`related`)
    const urlToTopicKey = new Map();
    for (const [k, t] of topicByKey.entries()) {
        if (t.l1_url)
            urlToTopicKey.set(t.l1_url, k);
        for (const u of t.l2_urls || [])
            urlToTopicKey.set(u, k);
    }
    for (const shard of loadedShards) {
        for (const it of shard?.items || []) {
            const srcTopic = String(it.topic_key || "");
            const srcSubj = String(it.subject || "");
            const isPattern = Boolean(it.is_kb_pattern);
            const isCompendium = Boolean(it.is_compendium);
            const srcSeedId = srcTopic && topicByKey.has(srcTopic)
                ? `t:${srcTopic}`
                : isPattern
                    ? "g:patterns"
                    : isCompendium
                        ? "g:compendiums"
                        : `item:${it.doc_id || it.url || srcSubj || "seed"}`;
            const srcBareNode = srcTopic && topicByKey.has(srcTopic)
                ? srcTopic
                : isPattern
                    ? "patterns"
                    : isCompendium
                        ? "compendiums"
                        : "";
            const srcIsTopic = srcSeedId.startsWith("t:");
            for (const rel of it.related || []) {
                const relTitle = String(rel?.title || "");
                const relUrl = String(rel?.url || "");
                const relSc = Number(rel?.score || 0.72);
                const relMeta = {
                    seedId: srcSeedId,
                    bareNode: srcBareNode,
                    isTopicSeed: srcIsTopic,
                    truss: rel?.truss,
                    triangles: rel?.triangles,
                };
                if (relTitle.includes("Examiner Pattern")) {
                    addGeneralHop("patterns", Math.max(relSc, 0.76), it.title || srcTopic || "Pattern link", relMeta);
                }
                if (relTitle.includes("Compendium Chapter") || relUrl.includes("document-bf3f-ch")) {
                    addGeneralHop("compendiums", Math.max(relSc, 0.76), it.title || "Compendium link", relMeta);
                }
                const linkedTopic = urlToTopicKey.get(relUrl) || (rel?.topic_key && topicByKey.has(rel.topic_key) ? rel.topic_key : "");
                if (linkedTopic && linkedTopic !== srcTopic) {
                    addTopicHop(linkedTopic, relSc, it.title || srcSubj || "1-hop link", relMeta);
                }
                if (isPattern && relUrl.includes("distilled")) {
                    addGeneralHop("distilled", Math.max(relSc, 0.72), it.title || "Pattern digest", relMeta);
                }
            }
        }
    }
    // HippoRAG 2 (arXiv:2502.14802): Personalized PageRank over bipartite entity–passage graph
    // seeded from PromptPRF entities & Stage-1 seed passages.
    const explicitSeedArr = Array.isArray(seedEntities)
        ? seedEntities.map((v) => String(v || "").trim()).filter(Boolean)
        : [];
    const prfSeedArr = Array.isArray(promptPrfEntities)
        ? promptPrfEntities.map((v) => String(v || "").trim()).filter(Boolean)
        : [];
    const qOrigTokens = Array.isArray(qTokObj?.origTokens)
        ? qTokObj.origTokens.map((v) => String(v || "").trim()).filter(Boolean)
        : [];
    const hasBipartiteInput = Boolean(bipartiteGraph &&
        typeof bipartiteGraph === "object" &&
        (Object.keys(bipartiteGraph.entity_to_passages || {}).length > 0 ||
            Object.keys(bipartiteGraph.passage_to_entities || {}).length > 0));
    const combinedSeedEntities = extractSeedEntitiesFromInputs({
        seedEntities: explicitSeedArr,
        promptPrfEntities: prfSeedArr,
        queryTokens: qOrigTokens,
        rawQ: String(rawQ || query || ""),
    });
    const shouldRunPpr = Boolean(enablePpr !== false &&
        (explicitSeedArr.length > 0 || prfSeedArr.length > 0 || hasBipartiteInput) &&
        combinedSeedEntities.length > 0);
    let pprMeta = emptyPprMeta;
    const pprScoresByKey = {};
    const pprTraceByKey = {};
    let pprEntityScores = {};
    if (shouldRunPpr) {
        const pprMode = classifyHippoQueryMode({
            query: String(query || ""),
            rawQ: String(rawQ || ""),
            intent: String(intent || ""),
            seedEntities: combinedSeedEntities.map(se => se.term),
        });
        const mergedBipartite = buildBipartiteEntityPassageGraph({
            existingGraph: hasBipartiteInput ? bipartiteGraph : null,
            entityBridge,
            topicGraph,
            loadedShards,
            allTopics,
            generalShards,
            includeDefaultChains: true,
        });
        const seedPassageIds = [
            ...targetTopics.map((t) => (t?.topic_key ? `t:${t.topic_key}` : "")).filter(Boolean),
            ...targetGeneral.map((s) => (s?.shard_id ? `g:${s.shard_id}` : "")).filter(Boolean),
        ];
        const pprOut = runHippoRagPpr({
            graph: mergedBipartite,
            seedEntities: combinedSeedEntities,
            seedPassages: seedPassageIds,
            mode: pprMode,
            alpha: typeof pprAlpha === "number" && Number.isFinite(pprAlpha) ? pprAlpha : undefined,
            maxIterations: Math.max(4, Number(pprMaxIterations) || 24),
            topK: Math.max(12, (maxHopTopics + maxHopGeneral) * 4),
            chainTransitionShare: typeof pprChainTransitionShare === "number" && Number.isFinite(pprChainTransitionShare)
                ? pprChainTransitionShare
                : undefined,
        });
        pprMeta = pprOut.meta;
        if (pprOut.meta.active) {
            pprEntityScores = pprOut.entityScores || {};
            let maxCandPpr = 0;
            for (const hit of pprOut.rankedPassages) {
                if (hit.isTopic && !seenTopics.has(hit.rawId) && topicByKey.has(hit.rawId)) {
                    if (hit.pprScore > maxCandPpr)
                        maxCandPpr = hit.pprScore;
                }
                else if (hit.isGeneral && !seenGeneral.has(hit.rawId) && generalById.has(hit.rawId)) {
                    if (hit.pprScore > maxCandPpr)
                        maxCandPpr = hit.pprScore;
                }
            }
            const normDenom = Math.max(1e-6, maxCandPpr);
            const scaleFloor = 0.22 / Math.max(1, pprOut.meta.graphPassageCount + pprOut.meta.graphEntityCount);
            const minRelAdmit = pprMode === "multi_hop" ? 0.14 : 0.48;
            const minAbsAdmit = pprMode === "multi_hop"
                ? Math.min(0.003, Math.max(0.0005, scaleFloor * 0.5))
                : Math.min(0.018, Math.max(0.004, scaleFloor * 2.0));
            for (const hit of pprOut.rankedPassages) {
                const isTopicCand = hit.isTopic && !seenTopics.has(hit.rawId) && topicByKey.has(hit.rawId);
                const isGenCand = hit.isGeneral && !seenGeneral.has(hit.rawId) && generalById.has(hit.rawId);
                if (!isTopicCand && !isGenCand)
                    continue;
                pprScoresByKey[hit.rawId] = hit.pprScore;
                pprTraceByKey[hit.rawId] = hit;
                const targetMap = isTopicCand ? scoredNeighborTopics : scoredNeighborGeneral;
                const targetObj = isTopicCand ? topicByKey.get(hit.rawId) : generalById.get(hit.rawId);
                const existingRec = targetMap.get(hit.rawId);
                const normPpr = hit.pprScore / normDenom;
                if (existingRec) {
                    existingRec.pprScore = hit.pprScore;
                    existingRec.pprNorm = normPpr;
                    existingRec.pprTrace = hit;
                }
                else if (targetObj &&
                    (hit.pprScore >= minAbsAdmit && normPpr >= minRelAdmit) &&
                    (pprMode === "multi_hop" || hit.hopDepth <= 1)) {
                    targetMap.set(hit.rawId, {
                        targetObj,
                        targetId: hit.rawId,
                        seedEdges: new Map(),
                        maxScore: Number(Math.min(0.85, 0.50 + normPpr * 0.25).toFixed(4)),
                        maxTruss: 2,
                        maxGraphTriangles: 0,
                        bestVia: hit.viaEntities.slice(0, 2).join(" → ") || "PPR",
                        pprScore: hit.pprScore,
                        pprNorm: normPpr,
                        pprTrace: hit,
                        pprOnly: true,
                    });
                }
            }
        }
    }
    const pprBoostScale = pprMeta.mode === "multi_hop" ? 0.58 : 0.08;
    const finalizeHopCandidate = (rec) => {
        const seedEntries = Array.from(rec.seedEdges.values());
        const totalSeedCount = seedEntries.length;
        const topicSeedCount = seedEntries.filter(e => e.isTopicSeed).length;
        const bareNodes = Array.from(new Set(seedEntries.map(e => e.bareNode).filter(Boolean)));
        let seedPairTriangles = 0;
        for (let i = 0; i < bareNodes.length; i++) {
            const nbsI = graphAdj.get(bareNodes[i]);
            if (!nbsI)
                continue;
            for (let j = i + 1; j < bareNodes.length; j++) {
                if (nbsI.has(bareNodes[j]))
                    seedPairTriangles++;
            }
        }
        const sumScore = seedEntries.reduce((acc, e) => acc + e.score, 0);
        const meanScore = sumScore / Math.max(1, totalSeedCount);
        const extraTopicSeeds = Math.max(0, topicSeedCount - 1);
        const extraGenSeeds = Math.max(0, (totalSeedCount - topicSeedCount) - (topicSeedCount === 0 ? 1 : 0));
        const corrBonus = 0.22 * Math.min(3, extraTopicSeeds) + 0.10 * Math.min(2, extraGenSeeds);
        const effTruss = Math.max(2, rec.maxTruss, seedPairTriangles > 0 ? 3 : 2);
        const effTriangles = Math.max(rec.maxGraphTriangles, seedPairTriangles) +
            (seedPairTriangles > 0 && rec.maxGraphTriangles > 0 ? Math.min(seedPairTriangles, 2) : 0);
        const trussBonus = 0.08 * Math.min(4, effTriangles) +
            0.05 * Math.max(0, Math.min(4, effTruss - 2));
        const pprNorm = Number(rec.pprNorm || 0);
        const pprScore = Number(rec.pprScore || 0);
        const pprBonus = pprMeta.active ? pprBoostScale * pprNorm : 0;
        const baseCorroborated = rec.pprOnly
            ? 0.42 + pprBonus
            : rec.maxScore +
                corrBonus +
                trussBonus +
                0.05 * Math.max(0, totalSeedCount - 1) * meanScore +
                pprBonus;
        const orderedVias = seedEntries
            .slice()
            .sort((a, b) => b.score - a.score)
            .map(e => e.via)
            .filter(Boolean);
        return {
            targetObj: rec.targetObj,
            targetId: rec.targetId,
            maxScore: rec.maxScore,
            corroboratedScore: Number(baseCorroborated.toFixed(4)),
            supportCount: totalSeedCount,
            topicSupportCount: topicSeedCount,
            sharedTriangles: effTriangles,
            seedPairTriangles,
            truss: effTruss,
            via: rec.bestVia,
            vias: Array.from(new Set(orderedVias)),
            pprScore: Number(pprScore.toFixed(6)),
            pprNorm: Number(pprNorm.toFixed(4)),
            pprOnly: Boolean(rec.pprOnly),
            pprTrace: rec.pprTrace || null,
        };
    };
    const sortHop = (a, b) => b.corroboratedScore - a.corroboratedScore ||
        b.pprScore - a.pprScore ||
        b.topicSupportCount - a.topicSupportCount ||
        b.sharedTriangles - a.sharedTriangles ||
        b.truss - a.truss ||
        b.maxScore - a.maxScore;
    const hopTopics = [...scoredNeighborTopics.values()]
        .map(finalizeHopCandidate)
        .sort(sortHop)
        .slice(0, maxHopTopics);
    const hopGeneral = [...scoredNeighborGeneral.values()]
        .map(finalizeHopCandidate)
        .sort(sortHop)
        .slice(0, maxHopGeneral);
    for (const h of [...hopTopics, ...hopGeneral]) {
        if (h.pprOnly && h.pprTrace) {
            graphEdgeReasons[h.targetId] = h.pprTrace.reason;
        }
        else if (h.supportCount > 1 || h.sharedTriangles > 0 || h.truss >= 3) {
            const viaJoined = h.vias.slice(0, 2).join(" + ") || h.via;
            const pprTag = h.pprScore > 0 ? ` · ${h.pprTrace?.reason || `PPR=${h.pprScore.toFixed(3)}`}` : "";
            graphEdgeReasons[h.targetId] = `1-hop ${h.truss}-truss (${h.supportCount} seeds, ${h.sharedTriangles} tri) via ${viaJoined}${pprTag}`;
        }
        else if (h.pprTrace && h.pprScore > 0) {
            graphEdgeReasons[h.targetId] = `1-hop graph via ${h.via} · ${h.pprTrace.reason}`;
        }
        else {
            graphEdgeReasons[h.targetId] = `1-hop graph via ${h.via}`;
        }
        graphCorroborationByKey[h.targetId] = {
            supportCount: h.supportCount,
            topicSupportCount: h.topicSupportCount,
            sharedTriangles: h.sharedTriangles,
            seedPairTriangles: h.seedPairTriangles,
            truss: h.truss,
            maxScore: h.maxScore,
            corroboratedScore: h.corroboratedScore,
            ...(h.pprScore > 0 ? { pprScore: h.pprScore, pprHopDepth: h.pprTrace?.hopDepth ?? 1, viaEntities: h.pprTrace?.viaEntities || [] } : {}),
        };
    }
    return {
        targetTopics: [...targetTopics, ...hopTopics.map(h => h.targetObj)],
        targetGeneral: [...targetGeneral, ...hopGeneral.map(h => h.targetObj)],
        graphExpandedTopicKeys: hopTopics.map(h => h.targetId),
        graphExpandedGeneralIds: hopGeneral.map(h => h.targetId),
        graphEdgeReasons,
        graphCorroborationByKey,
        pprScoresByKey,
        pprTraceByKey,
        pprEntityScores,
        pprMeta,
    };
}
function getEntityBridgeMap(entityBridge) {
    if (!entityBridge || !entityBridge.entries || typeof entityBridge.entries !== "object")
        return null;
    if (entityBridge._entryMap instanceof Map && entityBridge._entrySource === entityBridge.entries) {
        return entityBridge._entryMap;
    }
    const map = new Map();
    for (const [k, v] of Object.entries(entityBridge.entries)) {
        if (k && Array.isArray(v) && v.length) {
            map.set(String(k).toLowerCase(), v);
        }
    }
    entityBridge._entryMap = map;
    entityBridge._entrySource = entityBridge.entries;
    return map;
}
/**
 * O(1) Entity-to-Shard Bridge lookup (Bridge-RAG / hashed recall pointer pattern).
 * Probes query tokens, stems, currency variants, and adjacent hyphen/underscore bigrams
 * against catalog.entity_bridge to rescue shards missed by coarse FDE/title cutoffs.
 */
export function lookupEntityBridge({ entityBridge = null, qTokObj = { origTokens: [], synTokens: [], allTokens: [] }, rawQ = "", allTopics = [], eligibleGen = [], existingTopicKeys = new Set(), existingGeneralIds = new Set(), activeExam = "", activeSearchSubj = "all-study", activeSearchTopicKey = "", includeMisc = false, predicates = null, outcomeFilter = "", subjectFilter = null, dateFrom = "", dateTo = "", recencyDays = 0, referenceDate = null, exam = "", examFilter = null, stage = "", stages = null, stageFilter = null, stageMask = 0, syllabusNode = "", syllabusNodes = null, syllabusMask = 0, curriculumStrict = false, maxBridgeTopics = 3, maxBridgeGeneral = 2, } = {}) {
    const empty = {
        bridgeTopics: [],
        bridgeGeneral: [],
        bridgeExpandedTopicKeys: [],
        bridgeExpandedGeneralIds: [],
        bridgeReasons: {},
        bridgeTokensByTarget: {},
        matchedBridgeKeys: [],
    };
    if (activeSearchTopicKey)
        return empty;
    const entryMap = getEntityBridgeMap(entityBridge);
    const shards = Array.isArray(entityBridge?.shards) ? entityBridge.shards : null;
    if (!entryMap || !entryMap.size || !shards || !shards.length)
        return empty;
    const effPredicates = predicates || (outcomeFilter || subjectFilter || dateFrom || dateTo || Number(recencyDays || 0) > 0 ||
        exam || examFilter || activeExam || stage || stages || stageFilter || Number(stageMask || 0) > 0 ||
        syllabusNode || syllabusNodes || Number(syllabusMask || 0) > 0 || curriculumStrict
        ? normalizeSearchPredicates({
            outcomeFilter,
            subjectFilter,
            activeSearchSubj,
            includeMisc,
            dateFrom,
            dateTo,
            recencyDays,
            referenceDate,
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
        : null);
    const effIncludeMisc = effPredicates ? effPredicates.includeMisc : includeMisc;
    const normActiveExam = normalizeCurriculumExam(activeExam);
    const topicByKey = new Map();
    for (const t of allTopics || []) {
        if (t?.exam && normActiveExam && normalizeCurriculumExam(t.exam) !== normActiveExam)
            continue;
        if (effPredicates) {
            if (!matchesSearchPredicates(t, effPredicates, { isShardMeta: true }))
                continue;
        }
        else if (activeSearchSubj !== "all" && activeSearchSubj !== "all-study" && t?.subject !== activeSearchSubj) {
            continue;
        }
        if (t?.topic_key)
            topicByKey.set(t.topic_key, t);
    }
    const generalById = new Map();
    for (const s of eligibleGen || []) {
        if (!effIncludeMisc && s?.shard_id === "misc")
            continue;
        if (effPredicates) {
            if (!matchesSearchPredicates(s, effPredicates, { isShardMeta: true }))
                continue;
        }
        else if (activeSearchSubj !== "all" && activeSearchSubj !== "all-study" && !(s?.subjects || []).includes(activeSearchSubj)) {
            continue;
        }
        if (s?.shard_id)
            generalById.set(s.shard_id, s);
    }
    const probes = new Map();
    const addProbe = (tok, weight) => {
        const clean = String(tok || "").trim().toLowerCase();
        if (!clean)
            return;
        const prev = probes.get(clean) || 0;
        if (weight > prev)
            probes.set(clean, weight);
    };
    const origTokens = qTokObj?.origTokens || [];
    for (const t of origTokens) {
        addProbe(t, 1.0);
        const stem = simpleStem(t);
        if (stem && stem !== t)
            addProbe(stem, 0.85);
    }
    const normRaw = normalizeCommaNumsJs(rawQ).toLowerCase();
    const currMatches = normRaw.match(/(?:₹|rs\.?\s*)\d+(?:\.\d+)?/gi) || [];
    for (const cm of currMatches) {
        const digits = cm.replace(/^(?:₹|rs\.?\s*)/i, "").trim();
        if (digits)
            addProbe(`rs${digits}`, 1.1);
    }
    const rawWords = splitLexWords(normRaw).filter(w => !SEARCH_STOPWORDS.has(w) && (w.length >= 2 || /\d/.test(w)));
    for (const w of rawWords) {
        addProbe(w, 0.95);
    }
    for (let i = 0; i < rawWords.length - 1; i++) {
        const a = rawWords[i];
        const b = rawWords[i + 1];
        if (a.includes("-") || b.includes("-"))
            continue;
        addProbe(`${a}-${b}`, 1.35);
        addProbe(`${a}_${b}`, 1.25);
    }
    if (!probes.size)
        return empty;
    const targetHits = new Map();
    const matchedKeySet = new Set();
    for (const [probeTok, weight] of probes.entries()) {
        const shardIdxs = entryMap.get(probeTok);
        if (!Array.isArray(shardIdxs) || !shardIdxs.length)
            continue;
        const rarity = 1 + 1 / Math.max(1, shardIdxs.length);
        for (const sIdx of shardIdxs) {
            const code = shards[sIdx];
            if (!code || typeof code !== "string")
                continue;
            let kind = "";
            let key = "";
            if (code.startsWith("t:")) {
                kind = "topic";
                key = code.slice(2);
                if (!topicByKey.has(key))
                    continue;
            }
            else if (code.startsWith("g:")) {
                kind = "general";
                key = code.slice(2);
                if (!generalById.has(key))
                    continue;
            }
            else {
                continue;
            }
            matchedKeySet.add(probeTok);
            let rec = targetHits.get(code);
            if (!rec) {
                rec = { code, kind, key, score: 0, tokens: new Map() };
                targetHits.set(code, rec);
            }
            const contrib = weight * rarity;
            const prevTokSc = rec.tokens.get(probeTok) || 0;
            if (contrib > prevTokSc) {
                rec.score += contrib - prevTokSc;
                rec.tokens.set(probeTok, contrib);
            }
        }
    }
    if (!targetHits.size)
        return empty;
    const newTopics = [];
    const newGeneral = [];
    const bridgeTokensByTarget = {};
    const bridgeReasons = {};
    for (const rec of targetHits.values()) {
        const orderedTokens = [...rec.tokens.entries()]
            .sort((a, b) => b[1] - a[1] || b[0].length - a[0].length || a[0].localeCompare(b[0]))
            .map(([tok]) => tok);
        bridgeTokensByTarget[rec.code] = orderedTokens;
        const reasonText = `O(1) bridge: ${orderedTokens.slice(0, 3).join(", ")}`;
        bridgeReasons[rec.key] = reasonText;
        if (rec.kind === "topic" && !existingTopicKeys.has(rec.key)) {
            newTopics.push({ rec, topic: topicByKey.get(rec.key), tokenCount: orderedTokens.length });
        }
        else if (rec.kind === "general" && !existingGeneralIds.has(rec.key)) {
            newGeneral.push({ rec, shard: generalById.get(rec.key), tokenCount: orderedTokens.length });
        }
    }
    newTopics.sort((a, b) => b.tokenCount - a.tokenCount || b.rec.score - a.rec.score || a.rec.key.localeCompare(b.rec.key));
    newGeneral.sort((a, b) => b.tokenCount - a.tokenCount || b.rec.score - a.rec.score || a.rec.key.localeCompare(b.rec.key));
    const pickedTopics = newTopics.slice(0, Math.max(0, maxBridgeTopics));
    const pickedGeneral = newGeneral.slice(0, Math.max(0, maxBridgeGeneral));
    return {
        bridgeTopics: pickedTopics.map(x => x.topic),
        bridgeGeneral: pickedGeneral.map(x => x.shard),
        bridgeExpandedTopicKeys: pickedTopics.map(x => x.rec.key),
        bridgeExpandedGeneralIds: pickedGeneral.map(x => x.rec.key),
        bridgeReasons,
        bridgeTokensByTarget,
        matchedBridgeKeys: Array.from(matchedKeySet),
    };
}
const STAGE1_INTENT_FACET_WEIGHTS = {
    search: { concept: 1.0, trap: 1.0, problems: 1.0 },
    tutor: { concept: 1.0, trap: 1.12, problems: 1.02 },
    drill: { concept: 0.96, trap: 1.14, problems: 1.12 },
    studio_remediate: { concept: 0.96, trap: 1.18, problems: 1.04 },
    studio_problems: { concept: 0.96, trap: 1.08, problems: 1.18 },
    studio_verify_ga: { concept: 1.08, trap: 1.0, problems: 1.0 },
    synth_verify: { concept: 1.08, trap: 1.04, problems: 1.0 },
};
const TRAP_INTENT_RE = /\b(?:trap|traps|mistake|mistakes|wrong|error|errors|pitfall|pitfalls|confus\w*|habit|bottleneck|catch|why fail|thought shift|weak area)\b/i;
const PROBLEM_INTENT_RE = /\b(?:q\d+|problem|problems|question|questions|solve|solved|calculate|compute|numerical|drill|pyq|installment|cistern|mixture|profit|discount|ratio)\b/i;
const CONCEPT_INTENT_RE = /\b(?:concept|concepts|rule|rules|formula|theorem|chapter|definition|circular|section|guideline|guidelines|policy|norm|norms|framework)\b/i;
export function resolveStage1FacetWeights({ intent = "search", rawQ = "", qTokObj = null, facetWeights = null, } = {}) {
    const normIntent = String(intent || "search").trim().toLowerCase();
    const baseKey = normIntent === "side" ? "tutor" : normIntent;
    const base = STAGE1_INTENT_FACET_WEIGHTS[baseKey] || STAGE1_INTENT_FACET_WEIGHTS.search;
    const weights = {
        concept: Number(base.concept ?? 1.0),
        trap: Number(base.trap ?? 1.0),
        problems: Number(base.problems ?? 1.0),
    };
    const probeText = [
        String(rawQ || ""),
        ...(qTokObj?.origTokens || []),
    ].join(" ");
    const hasTrap = TRAP_INTENT_RE.test(probeText);
    const hasProblems = PROBLEM_INTENT_RE.test(probeText) || /\d+%|\brs\d+/i.test(probeText);
    const hasConcept = CONCEPT_INTENT_RE.test(probeText);
    if (hasTrap) {
        weights.trap = Math.min(1.25, Math.max(weights.trap, 1.16));
    }
    if (hasProblems) {
        weights.problems = Math.min(1.25, Math.max(weights.problems, hasTrap ? 1.06 : 1.14));
    }
    if (hasConcept) {
        weights.concept = Math.min(1.25, Math.max(weights.concept, 1.08));
    }
    if (facetWeights && typeof facetWeights === "object") {
        for (const f of FDE_FACET_BUCKETS) {
            const ov = Number(facetWeights[f]);
            if (Number.isFinite(ov) && ov > 0)
                weights[f] = ov;
        }
    }
    const tieOrder = { concept: 0, trap: 1, problems: 2 };
    const probeOrder = [...FDE_FACET_BUCKETS].sort((a, b) => weights[b] - weights[a] || tieOrder[a] - tieOrder[b]);
    return { weights, probeOrder };
}
/**
 * Wide, borderline-aware Stage-1 shard router (prevents truncated rerank-count misses) + multi-facet FDE decoupling + O(1) entity bridge + 1-hop graph expansion.
 * Keeps top `minTopics` and dynamically expands up to `maxTopics` whenever FDE / lexical tail stays competitive.
 */
export function selectStage1Shards({ allTopics = [], generalShards = [], fdeEntries = [], fdeFacetIndexes = null, fdeTables = null, queryVecs = null, qTokObj = { origTokens: [], synTokens: [], allTokens: [] }, rawQ = "", sessLexByTopic = {}, topicGraph = null, entityBridge = null, intent = "search", facetWeights = null, activeExam = "", activeSearchSubj = "all-study", activeSearchTopicKey = "", minTopics = 5, maxTopics = 12, includeMisc = true, predicates = null, policy = undefined, outcomeFilter = "", subjectFilter = null, dateFrom = "", dateTo = "", recencyDays = 0, recencyBoost = undefined, recencyHalfLifeDays = undefined, referenceDate = null, exam = "", examFilter = null, stage = "", stages = null, stageFilter = null, stageMask = 0, syllabusNode = "", syllabusNodes = null, syllabusMask = 0, curriculumStrict = false, expandGraph = true, maxHopTopics = 3, maxHopGeneral = 2, maxBridgeTopics = 3, maxBridgeGeneral = 2, decodeEntryFde = null, clauseWeights = null, qbatConfig = null, qbatRole = "search", query = "", bipartiteGraph = null, seedEntities = null, promptPrfEntities = null, enablePpr = true, pprAlpha = undefined, } = {}) {
    const origTokens = qTokObj?.origTokens || [];
    const synTokens = qTokObj?.synTokens || [];
    const hasQuery = origTokens.length > 0 || Boolean(queryVecs?.length);
    const effPredicates = predicates || normalizeSearchPredicates({
        query: rawQ,
        intent,
        outcomeFilter,
        subjectFilter,
        activeSearchSubj,
        includeMisc,
        dateFrom,
        dateTo,
        recencyDays,
        recencyBoost,
        recencyHalfLifeDays,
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
    });
    const effIncludeMisc = effPredicates.includeMisc;
    let policyPrunedTopics = 0;
    let policyPrunedGeneral = 0;
    let curriculumPrunedTopics = 0;
    let curriculumPrunedGeneral = 0;
    const policyBlockedByCode = {};
    const recordPolicyBlock = (verdict) => {
        if (!verdict || verdict.allowed)
            return;
        policyBlockedByCode[verdict.code] = (policyBlockedByCode[verdict.code] || 0) + 1;
    };
    const normActiveExam = normalizeCurriculumExam(activeExam);
    const preTopics = (allTopics || []).filter((t) => {
        if (!t)
            return false;
        if (t.exam && normActiveExam && normalizeCurriculumExam(t.exam) !== normActiveExam) {
            curriculumPrunedTopics++;
            return false;
        }
        if (effPredicates.policy?.enforced) {
            const pv = evaluateKbItemPolicy(t, effPredicates.policy, { isShardMeta: true });
            if (!pv.allowed) {
                policyPrunedTopics++;
                recordPolicyBlock(pv);
                return false;
            }
        }
        if (effPredicates.hasCurriculumPredicates && !matchesCurriculumPredicates(t, effPredicates, { isShardMeta: true })) {
            curriculumPrunedTopics++;
            return false;
        }
        return matchesSearchPredicates(t, effPredicates, { isShardMeta: true });
    });
    const preGeneral = (generalShards || []).filter((sh) => {
        if (!sh)
            return false;
        if (!effIncludeMisc && sh.shard_id === "misc")
            return false;
        if (effPredicates.policy?.enforced) {
            const pv = evaluateKbItemPolicy(sh, effPredicates.policy, { isShardMeta: true });
            if (!pv.allowed) {
                policyPrunedGeneral++;
                recordPolicyBlock(pv);
                return false;
            }
        }
        if (effPredicates.hasCurriculumPredicates && !matchesCurriculumPredicates(sh, effPredicates, { isShardMeta: true })) {
            curriculumPrunedGeneral++;
            return false;
        }
        return matchesSearchPredicates(sh, effPredicates, { isShardMeta: true });
    });
    const preTopicKeySet = new Set(preTopics.map((t) => t?.topic_key).filter(Boolean));
    const preGenKeySet = new Set();
    for (const sh of preGeneral) {
        if (sh?.shard_key)
            preGenKeySet.add(sh.shard_key);
        if (sh?.shard_id)
            preGenKeySet.add(`__general__::${sh.shard_id}`);
    }
    const hasGeneralCatalogList = Array.isArray(generalShards) && generalShards.length > 0;
    const shardTotalBefore = (allTopics?.length || 0) + (generalShards?.length || 0);
    const shardTotalAfter = preTopics.length + preGeneral.length;
    const shardSel = shardTotalBefore > 0 ? shardTotalAfter / shardTotalBefore : 1;
    const stage1Selectivity = (effPredicates.hasHardPredicates || policyPrunedTopics + policyPrunedGeneral > 0)
        ? Number(shardSel.toFixed(4))
        : 1;
    const predicateStats = {
        topicsBefore: Array.isArray(allTopics) ? allTopics.length : 0,
        topicsAfter: preTopics.length,
        generalBefore: Array.isArray(generalShards) ? generalShards.length : 0,
        generalAfter: preGeneral.length,
        prunedTopics: Math.max(0, (allTopics?.length || 0) - preTopics.length),
        prunedGeneral: Math.max(0, (generalShards?.length || 0) - preGeneral.length),
        prunedShards: Math.max(0, (allTopics?.length || 0) - preTopics.length) +
            Math.max(0, (generalShards?.length || 0) - preGeneral.length),
        policyPrunedShards: policyPrunedTopics + policyPrunedGeneral,
        curriculumPrunedTopics,
        curriculumPrunedGeneral,
        curriculumPrunedShards: curriculumPrunedTopics + curriculumPrunedGeneral,
        policyBlockedByCode,
        fdeEntriesSkipped: 0,
        filterSelectivity: stage1Selectivity,
        hasFilter: Boolean(effPredicates.hasHardPredicates || policyPrunedTopics + policyPrunedGeneral > 0),
        activeFilters: effPredicates.activeFilters || [],
    };
    const { weights: stage1FacetWeights, probeOrder: facetProbeOrder } = resolveStage1FacetWeights({
        intent,
        rawQ,
        qTokObj,
        facetWeights,
    });
    const fdeTopic = {};
    const fdeGeneral = {};
    const bestClusterByTopic = {};
    const bestFacetByTopic = {};
    const qbatMaxSimById = new Map();
    let fdeTotalSeen = 0;
    const scoreFdeEntry = (fq, e) => {
        if (decodeEntryFde) {
            const fdeVec = decodeEntryFde(e);
            return fdeVec ? dotFloat(fq, fdeVec) : null;
        }
        if (e.sf || e.si || e.sp_i || Number.isInteger(e.fv)) {
            return dotSparseFde(fq, e);
        }
        if (!e._decoded && e.b)
            e._decoded = decodeInt8B64(e.b, e.s);
        return e._decoded ? dotFloat(fq, e._decoded) : null;
    };
    if (queryVecs?.length && fdeTables) {
        const fq = buildQueryMuveraFDE(queryVecs, fdeTables, clauseWeights);
        const scoreEntryList = (list, weightMultiplier, facetLabelOverride = "") => {
            if (!Array.isArray(list) || !list.length)
                return false;
            let scoredAny = false;
            for (const e of list) {
                if (!e)
                    continue;
                if (e.exam && normActiveExam && normalizeCurriculumExam(e.exam) !== normActiveExam) {
                    predicateStats.fdeEntriesSkipped++;
                    continue;
                }
                fdeTotalSeen++;
                if (!matchesSearchPredicates(e, effPredicates, { isShardMeta: true })) {
                    predicateStats.fdeEntriesSkipped++;
                    continue;
                }
                const tkey = String(e.topic_key || "");
                const isGen = tkey === "__general__" || tkey.startsWith("__general__::");
                if (isGen) {
                    if (hasGeneralCatalogList && tkey.startsWith("__general__::") && !preGenKeySet.has(tkey)) {
                        predicateStats.fdeEntriesSkipped++;
                        continue;
                    }
                    const rawSim = scoreFdeEntry(fq, e);
                    if (rawSim === null)
                        continue;
                    scoredAny = true;
                    let sim = rawSim * weightMultiplier;
                    if (effPredicates.recencyBoost > 0) {
                        const rDate = e.max_date || e.date || e.min_date || "";
                        if (rDate) {
                            const rSc = computeTemporalRecencyScore(rDate, {
                                referenceDateMs: effPredicates.referenceDateMs,
                                halfLifeDays: effPredicates.recencyHalfLifeDays,
                            });
                            sim *= 1 + Math.min(0.18, effPredicates.recencyBoost * 0.6) * rSc;
                        }
                    }
                    const gk = tkey.startsWith("__general__::") ? tkey : "__general__";
                    fdeGeneral[gk] = gk in fdeGeneral ? Math.max(fdeGeneral[gk], sim) : sim;
                }
                else {
                    if (allTopics?.length && tkey && !preTopicKeySet.has(tkey)) {
                        predicateStats.fdeEntriesSkipped++;
                        continue;
                    }
                    const rawSim = scoreFdeEntry(fq, e);
                    if (rawSim === null)
                        continue;
                    scoredAny = true;
                    let sim = rawSim * weightMultiplier;
                    if (effPredicates.recencyBoost > 0) {
                        const rDate = e.max_date || e.date || e.min_date || "";
                        if (rDate) {
                            const rSc = computeTemporalRecencyScore(rDate, {
                                referenceDateMs: effPredicates.referenceDateMs,
                                halfLifeDays: effPredicates.recencyHalfLifeDays,
                            });
                            sim *= 1 + Math.min(0.18, effPredicates.recencyBoost * 0.6) * rSc;
                        }
                    }
                    const facetName = facetLabelOverride || (e.facet ? normalizeFdeFacetGroup(e.facet) : "pooled");
                    const qbatKey = String(e.id || tkey);
                    if (qbatKey) {
                        const prevQ = qbatMaxSimById.get(qbatKey);
                        if (prevQ === undefined || sim > prevQ)
                            qbatMaxSimById.set(qbatKey, sim);
                    }
                    if (e.kind === "topic_cluster" && tkey) {
                        const prevC = bestClusterByTopic[tkey];
                        if (!prevC || sim > prevC.score) {
                            bestClusterByTopic[tkey] = {
                                label: e.label || "",
                                url: e.cluster_url || "",
                                score: sim,
                                facet: facetName,
                            };
                        }
                    }
                    if (tkey) {
                        if (!(tkey in fdeTopic) || sim > fdeTopic[tkey]) {
                            fdeTopic[tkey] = sim;
                            bestFacetByTopic[tkey] = facetName;
                        }
                    }
                }
            }
            return scoredAny;
        };
        let usedFacetIndexes = false;
        if (fdeFacetIndexes && typeof fdeFacetIndexes === "object") {
            for (const fName of facetProbeOrder) {
                const list = fdeFacetIndexes[fName];
                if (!Array.isArray(list) || !list.length)
                    continue;
                if (scoreEntryList(list, stage1FacetWeights[fName] ?? 1.0, fName)) {
                    usedFacetIndexes = true;
                }
            }
        }
        if (fdeEntries?.length) {
            // Pooled FDE baseline serves as a slight damped fallback when decoupled facet indexes exist,
            // and as full 1.0 primary router when facet_indexes is omitted.
            scoreEntryList(fdeEntries, usedFacetIndexes ? 0.95 : 1.0, "");
        }
    }
    const fdeAllTopicSims = Array.from(qbatMaxSimById.values());
    const fdeSel = fdeTotalSeen > 0 ? Math.max(0, (fdeTotalSeen - predicateStats.fdeEntriesSkipped) / fdeTotalSeen) : 1;
    const effStage1Selectivity = effPredicates.hasHardPredicates
        ? Number(Math.min(shardSel, fdeSel).toFixed(4))
        : 1;
    predicateStats.filterSelectivity = effStage1Selectivity;
    const effQbatCfg = qbatConfig ? normalizeQbatConfig(qbatConfig) : null;
    let qbatInfo = null;
    if (activeSearchTopicKey) {
        return {
            targetTopics: preTopics.filter((t) => t.topic_key === activeSearchTopicKey),
            targetGeneral: [],
            bestClusterByTopic,
            fdeTopicScores: fdeTopic,
            bestFacetByTopic,
            facetProbeOrder,
            stage1FacetWeights,
            graphExpandedTopicKeys: [],
            graphExpandedGeneralIds: [],
            graphEdgeReasons: {},
            bridgeExpandedTopicKeys: [],
            bridgeExpandedGeneralIds: [],
            bridgeReasons: {},
            bridgeTokensByTarget: {},
            matchedBridgeKeys: [],
            predicateStats,
            qbat: null,
        };
    }
    let targetTopics = [];
    let effMinTopics = minTopics;
    let effMaxTopics = maxTopics;
    let effHopTopics = maxHopTopics;
    let effCutFactor = 0.52;
    if (hasQuery) {
        const scoredTopics = preTopics
            .map((t) => {
            const hay = `${t.title || ""} ${t.subject || ""} ${(t.keywords || []).join(" ")}`.toLowerCase();
            let lexHits = sessLexByTopic[t.topic_key] || 0;
            origTokens.forEach((tok) => { if (hay.includes(tok))
                lexHits++; });
            synTokens.forEach((tok) => { if (hay.includes(tok))
                lexHits += 0.5; });
            const fSc = Math.max(0, fdeTopic[t.topic_key] || 0);
            const tDate = t.max_date || t.date || t.min_date || "";
            const recFactor = (effPredicates.recencyBoost > 0 && tDate)
                ? 1 + Math.min(0.18, effPredicates.recencyBoost * 0.5) * computeTemporalRecencyScore(tDate, {
                    referenceDateMs: effPredicates.referenceDateMs,
                    halfLifeDays: effPredicates.recencyHalfLifeDays,
                })
                : 1;
            const sc = (queryVecs?.length ? fSc + lexHits * 0.08 : lexHits) * recFactor;
            return { t, sc, fSc, lexHits };
        })
            .sort((a, b) => b.sc - a.sc || b.lexHits - a.lexHits);
        const cfgForFeatures = effQbatCfg || DEFAULT_QBAT_CONFIG;
        const fdeTopicVals = Object.values(fdeTopic);
        const centroidSims = fdeAllTopicSims.length >= 3 ? fdeAllTopicSims : fdeTopicVals;
        const lexScores = scoredTopics.map((x) => x.sc).filter((v) => v > 0);
        const qbatFeatures = (queryVecs?.length && centroidSims.length >= 2)
            ? extractQueryHardnessFeatures({
                similarities: centroidSims,
                pLow: cfgForFeatures.pLow,
                pHigh: cfgForFeatures.pHigh,
                initialCandidateN: cfgForFeatures.initialCandidateN,
                filterSelectivity: effStage1Selectivity,
                hasFilter: effPredicates.hasHardPredicates,
                predicateCount: (effPredicates.activeFilters || []).length,
            })
            : (lexScores.length >= 2
                ? extractQueryHardnessFeatures({
                    lexicalScores: lexScores,
                    pLow: cfgForFeatures.pLow,
                    pHigh: cfgForFeatures.pHigh,
                    initialCandidateN: cfgForFeatures.initialCandidateN,
                    filterSelectivity: effStage1Selectivity,
                    hasFilter: effPredicates.hasHardPredicates,
                    predicateCount: (effPredicates.activeFilters || []).length,
                })
                : null);
        if (qbatFeatures?.valid) {
            qbatInfo = allocateSearchAndContextBudgets({
                features: qbatFeatures,
                config: cfgForFeatures,
                role: qbatRole,
                baseSearchParams: { minTopics, maxTopics, maxHopTopics },
            });
            if (effQbatCfg?.enabled) {
                effMinTopics = Math.min(preTopics.length || qbatInfo.searchBudget.minTopics, qbatInfo.searchBudget.minTopics);
                effMaxTopics = Math.max(effMinTopics, qbatInfo.searchBudget.maxTopics);
                effHopTopics = qbatInfo.searchBudget.maxHopTopics;
                effCutFactor = qbatInfo.searchBudget.minCutFactor;
            }
        }
        const bestSc = scoredTopics[0]?.sc || 0;
        const minCut = queryVecs?.length ? Math.max(0.14, bestSc * effCutFactor) : Math.max(0.8, bestSc * Math.min(0.55, effCutFactor * 0.85));
        targetTopics = scoredTopics
            .filter((x, i) => i < effMinTopics || (i < effMaxTopics && (x.sc >= minCut || x.lexHits > 0)))
            .map((x) => x.t);
    }
    else {
        targetTopics = preTopics.slice(0, Math.min(3, minTopics));
    }
    const eligibleGen = preGeneral;
    let targetGeneral = eligibleGen.filter((sh) => {
        if (sh.shard_id !== "misc")
            return true;
        if (effPredicates.subjectSpec?.subjects?.has("miscellaneous") || effPredicates.subjectSpec?.mode === "all")
            return true;
        return (fdeGeneral[sh.shard_key] || 0) >= 0.25;
    });
    const bridgeOut = (entityBridge && hasQuery)
        ? lookupEntityBridge({
            entityBridge,
            qTokObj,
            rawQ,
            allTopics: preTopics,
            eligibleGen,
            existingTopicKeys: new Set(targetTopics.map((t) => t?.topic_key).filter(Boolean)),
            existingGeneralIds: new Set(targetGeneral.map((s) => s?.shard_id).filter(Boolean)),
            activeExam,
            activeSearchSubj,
            activeSearchTopicKey,
            includeMisc: effIncludeMisc,
            predicates: effPredicates,
            maxBridgeTopics,
            maxBridgeGeneral,
        })
        : {
            bridgeTopics: [],
            bridgeGeneral: [],
            bridgeExpandedTopicKeys: [],
            bridgeExpandedGeneralIds: [],
            bridgeReasons: {},
            bridgeTokensByTarget: {},
            matchedBridgeKeys: [],
        };
    if (bridgeOut.bridgeTopics.length) {
        targetTopics = [...targetTopics, ...bridgeOut.bridgeTopics];
    }
    if (bridgeOut.bridgeGeneral.length) {
        targetGeneral = [...targetGeneral, ...bridgeOut.bridgeGeneral];
    }
    if (expandGraph && ((topicGraph && Object.keys(topicGraph).length) || bipartiteGraph || (Array.isArray(seedEntities) && seedEntities.length) || (Array.isArray(promptPrfEntities) && promptPrfEntities.length)) && hasQuery) {
        const expanded = expandStage1GraphHops({
            targetTopics,
            targetGeneral,
            allTopics: preTopics,
            generalShards: preGeneral,
            topicGraph: topicGraph || {},
            entityBridge,
            bipartiteGraph,
            seedEntities,
            promptPrfEntities,
            query: query || rawQ,
            rawQ,
            qTokObj,
            intent,
            enablePpr,
            pprAlpha,
            activeExam,
            activeSearchSubj,
            activeSearchTopicKey,
            includeMisc: effIncludeMisc,
            predicates: effPredicates,
            maxHopTopics: effHopTopics,
            maxHopGeneral,
        });
        return {
            targetTopics: expanded.targetTopics,
            targetGeneral: expanded.targetGeneral,
            bestClusterByTopic,
            fdeTopicScores: fdeTopic,
            bestFacetByTopic,
            facetProbeOrder,
            stage1FacetWeights,
            graphExpandedTopicKeys: expanded.graphExpandedTopicKeys,
            graphExpandedGeneralIds: expanded.graphExpandedGeneralIds,
            graphEdgeReasons: expanded.graphEdgeReasons,
            pprScoresByKey: expanded.pprScoresByKey,
            pprEntityScores: expanded.pprEntityScores,
            pprMeta: expanded.pprMeta,
            bridgeExpandedTopicKeys: bridgeOut.bridgeExpandedTopicKeys,
            bridgeExpandedGeneralIds: bridgeOut.bridgeExpandedGeneralIds,
            bridgeReasons: bridgeOut.bridgeReasons,
            bridgeTokensByTarget: bridgeOut.bridgeTokensByTarget,
            matchedBridgeKeys: bridgeOut.matchedBridgeKeys,
            predicateStats,
            qbat: qbatInfo,
        };
    }
    return {
        targetTopics,
        targetGeneral,
        bestClusterByTopic,
        fdeTopicScores: fdeTopic,
        bestFacetByTopic,
        facetProbeOrder,
        stage1FacetWeights,
        graphExpandedTopicKeys: [],
        graphExpandedGeneralIds: [],
        graphEdgeReasons: {},
        bridgeExpandedTopicKeys: bridgeOut.bridgeExpandedTopicKeys,
        bridgeExpandedGeneralIds: bridgeOut.bridgeExpandedGeneralIds,
        bridgeReasons: bridgeOut.bridgeReasons,
        bridgeTokensByTarget: bridgeOut.bridgeTokensByTarget,
        matchedBridgeKeys: bridgeOut.matchedBridgeKeys,
        predicateStats,
        qbat: qbatInfo,
    };
}
// End-to-end async hybrid search pipeline orchestrator (Stage-1 FDE + Entity Bridge + Graph Hops + FliX + SiftMax + Q-RAG Residual Hop + Flash-Lite Filter + CDU + Contradictions).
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
    const list = Array.isArray(borderline) ? borderline : [];
    const ids = computeFilterCandidateIds(list);
    return list.map((c, idx) => {
        const it = c?.it || c || {};
        return {
            id: ids[idx],
            title: it.title || it.session || "Pack",
            subject: it.subject || "study",
            outcome: it.outcome || "-",
            chamfer: Number(c?.chamfer || 0),
            bm25f: Number(c?.bm ?? c?.bm25f ?? 0),
            ...(c?.ccScore != null && Number.isFinite(Number(c.ccScore)) ? { ccScore: Number(c.ccScore) } : {}),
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
        exam: params.exam,
        exams: params.exams,
        examFilter: params.examFilter,
        examMask: params.examMask,
        activeExam,
        stage: params.stage,
        stages: params.stages,
        stageFilter: params.stageFilter,
        stageMask: params.stageMask,
        syllabusNode: params.syllabusNode,
        syllabusNodes: params.syllabusNodes,
        syllabusMask: params.syllabusMask,
        curriculumStrict: params.curriculumStrict,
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
    const normActiveExam = normalizeCurriculumExam(activeExam);
    const allTopics = rawTopics.filter((t) => {
        if (t?.exam && normActiveExam && normalizeCurriculumExam(t.exam) !== normActiveExam)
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
    const resolvedClauseSigns = Array.isArray(params.clauseSigns) && params.clauseSigns.length === (queryVecs?.length || 0)
        ? params.clauseSigns
        : Array.isArray(queryVecs?.clauseSigns) && queryVecs.clauseSigns.length === (queryVecs?.length || 0)
            ? queryVecs.clauseSigns
            : (decompMeta && decompMeta.hasNegation && decompMeta.signs.length === (queryVecs?.length || 0) ? decompMeta.signs : null);
    const minPositiveClauseSim = (sims) => {
        if (!Array.isArray(sims) || !sims.length)
            return 0;
        let best = Infinity;
        for (let qi = 0; qi < sims.length; qi++) {
            if (resolvedClauseSigns?.[qi] === -1)
                continue;
            const v = Number(sims[qi] || 0);
            if (v < best)
                best = v;
        }
        return best === Infinity ? 0 : best;
    };
    const rotSeed = Number(fdeRouter?.b1_rot_seed ?? fdeRouter?.b1_conformal?.rot_seed) || RABITQ_ROT_SEED;
    const shouldRotQuery = (fdeRouter?.b1_rot ?? fdeRouter?.b1_conformal?.rotation) !== "none";
    const qSignWords = hasVecs ? queryVecs.map((v) => packBinarySignWords(v, { rotate: shouldRotQuery, seed: rotSeed })) : null;
    const qbatConfig = params.qbatConfig ? normalizeQbatConfig(params.qbatConfig) : null;
    const qbatRole = String(params.qbatRole || intent || "search").trim().toLowerCase();
    // Stage 1: Exclude negated clauses from MUVERA FDE lookup so excluded concepts do not attract shards.
    const stage1PosIndices = hasVecs && resolvedClauseSigns
        ? queryVecs.map((_, qi) => (resolvedClauseSigns[qi] === -1 ? -1 : qi)).filter((qi) => qi >= 0)
        : null;
    const stage1QueryVecs = stage1PosIndices && stage1PosIndices.length > 0
        ? stage1PosIndices.map((qi) => queryVecs[qi])
        : queryVecs;
    const stage1ClauseWeights = stage1PosIndices && stage1PosIndices.length > 0 && resolvedClauseWeights
        ? stage1PosIndices.map((qi) => resolvedClauseWeights[qi])
        : resolvedClauseWeights;
    // Stage 1: Wide shard selection with predicate pushdown + decoupled multi-facet FDE + QBAT query-hardness sizing + O(1) Entity Bridge
    const stage1 = selectStage1Shards({
        allTopics,
        generalShards: allGenShards,
        fdeEntries: fdeRouter?.entries || [],
        fdeFacetIndexes: params.fdeFacetIndexes ?? fdeRouter?.facet_indexes ?? null,
        fdeTables: hasVecs ? fdeTables : null,
        queryVecs: stage1QueryVecs,
        clauseWeights: stage1ClauseWeights,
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
            stage1Descriptors.push({ idx_path: s.idx_path, vecs_path: s.vecs_path || null, shard_id: s.shard_id });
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
    const loadedStage1Shards = stage1Descriptors
        .map(d => {
        const sh = getShard(d.idx_path);
        if (!sh)
            return null;
        return d.shard_id && !sh.shard_id && !sh.shardId ? { ...sh, shard_id: d.shard_id } : sh;
    })
        .filter(Boolean);
    const catalogBipartiteGraph = params.bipartiteGraph ?? catalog?.entity_passage_graph ?? catalog?.bipartite_graph ?? null;
    const pipelineSeedEntities = Array.isArray(params.seedEntities) ? params.seedEntities : [];
    const pipelinePrfEntities = Array.isArray(params.promptPrfEntities) ? params.promptPrfEntities : [];
    const pipelineEnablePpr = params.enablePpr !== false;
    const pipelinePprAlpha = typeof params.pprAlpha === "number" && Number.isFinite(params.pprAlpha) ? params.pprAlpha : undefined;
    const hasQuerySignal = (qTokObj.origTokens?.length || 0) > 0 || hasVecs;
    const expanded = (hasQuerySignal && !activeSearchTopicKey && (effMaxHopTopics > 0 || effMaxHopGeneral > 0))
        ? expandStage1GraphHops({
            targetTopics: stage1.targetTopics,
            targetGeneral: stage1.targetGeneral,
            allTopics,
            generalShards: allGenShards,
            topicGraph: catalog?.topic_graph || {},
            entityBridge: catalog?.entity_bridge || null,
            bipartiteGraph: catalogBipartiteGraph,
            seedEntities: pipelineSeedEntities,
            promptPrfEntities: pipelinePrfEntities,
            query: qAnchor || query,
            rawQ: qLow,
            qTokObj,
            intent,
            enablePpr: pipelineEnablePpr,
            pprAlpha: pipelinePprAlpha,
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
            pprScoresByKey: {},
            pprTraceByKey: {},
            pprEntityScores: {},
            pprMeta: null,
        };
    const graphTopicSet = new Set(expanded.graphExpandedTopicKeys || []);
    const graphGenSet = new Set(expanded.graphExpandedGeneralIds || []);
    const graphEdgeReasons = { ...(expanded.graphEdgeReasons || {}) };
    let pprMeta = expanded.pprMeta || null;
    const pprScoresByKey = { ...(expanded.pprScoresByKey || {}) };
    const pprEntityScores = { ...(expanded.pprEntityScores || {}) };
    const computeMaxPprEntScore = (scores) => {
        let best = 0;
        for (const v of Object.values(scores)) {
            const n = Number(v || 0);
            if (n > best)
                best = n;
        }
        return best;
    };
    let maxPprEntityScore = computeMaxPprEntScore(pprEntityScores);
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
    let stage2PrunedByCurriculum = 0;
    let stage2AvgDocLen = 280;
    let stage2IdfMap = {};
    if (canReuseLexical) {
        totalScanned = reuseState.itemRecords.length;
        stage2AvgDocLen = Number(reuseState.avgDocLen) || 280;
        stage2IdfMap = reuseState.idfMap || {};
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
            if (!itemMatchesSubjectPredicate(rec?.it, predicates.subjectSpec, includeMisc)) {
                continue;
            }
            if (predicates.hasCurriculumPredicates && !matchesCurriculumPredicates(rec?.it, predicates)) {
                stage2PrunedByCurriculum++;
                continue;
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
            const pprItemMatch = (pprMeta?.active && maxPprEntityScore > 0)
                ? scoreItemAgainstPprEntities(rec?.it, pprEntityScores, maxPprEntityScore)
                : { score: 0, matchedEntities: [] };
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
                pprItemScore: pprItemMatch.score,
                pprMatchedEntities: pprItemMatch.matchedEntities,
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
                if (flixRes && !flixRes.predMask.test(idx)) {
                    flixPredPruned++;
                    if (predicates.hasCurriculumPredicates &&
                        ((flixRes.examMask && !flixRes.examMask.test(idx)) ||
                            (flixRes.stageMask && !flixRes.stageMask.test(idx)) ||
                            (flixRes.syllabusMask && !flixRes.syllabusMask.test(idx)))) {
                        stage2PrunedByCurriculum++;
                    }
                    return;
                }
                if (predicates.policy?.enforced) {
                    const pv = evaluateKbItemPolicy(it, predicates.policy);
                    if (!pv.allowed) {
                        recordPipelinePolicyBlock(pv, false);
                        return;
                    }
                }
                if (!flixRes &&
                    (!itemMatchesSubjectPredicate(it, predicates.subjectSpec, includeMisc) ||
                        (predicates.hasCurriculumPredicates && !matchesCurriculumPredicates(it, predicates)))) {
                    if (predicates.hasCurriculumPredicates && !matchesCurriculumPredicates(it, predicates)) {
                        stage2PrunedByCurriculum++;
                    }
                    return;
                }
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
                    flixIdx: idx,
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
        stage2AvgDocLen = avgDocLen;
        stage2IdfMap = idfMap;
        const qSubClauses = extractLexicalSubClauses(qLow);
        batchEntries = rawItems.map(({ it, idx, vecSlot, vecsPath, vecData, decodedVecs, liveVec, viaGraph, graphReason, viaBridge, bridgeReason, bridgeTokens, flixRes, flixIdx, flixLexHit }) => {
            let bm;
            if (flixRes && !flixLexHit && tokens.length > 0) {
                bm = { score: 0, hits: [], matchedQs: [], lexClauseRisk: 0, lexMinCov: 1 };
                flixLexSkipped++;
            }
            else {
                bm = bm25fScore(it, qTokObj, qLow, idfMap, avgDocLen, qSubClauses);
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
            const pprItemMatch = (pprMeta?.active && maxPprEntityScore > 0)
                ? scoreItemAgainstPprEntities(it, pprEntityScores, maxPprEntityScore)
                : { score: 0, matchedEntities: [] };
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
                pprItemScore: pprItemMatch.score,
                pprMatchedEntities: pprItemMatch.matchedEntities,
                _flixRes: flixRes || null,
                _flixIdx: Number.isInteger(flixIdx) ? flixIdx : -1,
                _flixLexHit: Boolean(flixLexHit),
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
                if (predicates.hasCurriculumPredicates && !matchesCurriculumPredicates(it, predicates))
                    stage2PrunedByCurriculum++;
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
        chamferOpts: {
            ...(resolvedClauseWeights ? { clauseWeights: resolvedClauseWeights } : {}),
            ...(resolvedClauseSigns ? { clauseSigns: resolvedClauseSigns } : {}),
            ...(params.signedMaxSim !== undefined ? { signedMaxSim: params.signedMaxSim } : {}),
            ...(params.negLambda !== undefined ? { negLambda: params.negLambda } : {}),
            ...(params.negMargin !== undefined ? { negMargin: params.negMargin } : {}),
            ...(params.hubPenalty !== undefined ? { hubPenalty: params.hubPenalty } : {}),
            ...(params.hubLambda !== undefined ? { hubLambda: params.hubLambda } : {}),
        },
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
    // Classical RM3 / Rocchio Pseudo-Relevance Lexical Expansion (arXiv:2511.19349):
    // Runs once after Stage-2 Pass-1 scoring to extract consensus domain vocabulary across top
    // feedback documents, boosting/rescuing related items before fusion without touching non-matching FliX docs.
    const rm3Enabled = params.rm3Expansion !== false && tokens.length > 0;
    let rm3Summary = {
        active: false,
        fbDocCount: 0,
        lambda: Number(params.rm3Lambda ?? 0.65),
        terms: [],
        boostedCount: 0,
        rescuedCount: 0,
    };
    if (rm3Enabled && siftBatch.scored.length >= 2) {
        const rm3MaxTriggerBm = Number.isFinite(Number(params.rm3MaxTriggerBm))
            ? Number(params.rm3MaxTriggerBm)
            : 1.5;
        let maxGenuineBm = 0;
        for (const e of siftBatch.scored) {
            if (e.predicatePruned)
                continue;
            const b = Number(e.bm || 0);
            if (b > maxGenuineBm)
                maxGenuineBm = b;
        }
        if (params.rm3Expansion !== true && maxGenuineBm >= rm3MaxTriggerBm) {
            rm3Summary.skippedReason = "sufficient_lexical_recall";
        }
        else {
            const rm3MinFbBm = Number.isFinite(Number(params.rm3MinFbBm)) ? Number(params.rm3MinFbBm) : 0.8;
            const rm3MinFbChamfer = Number.isFinite(Number(params.rm3MinFbChamfer))
                ? Number(params.rm3MinFbChamfer)
                : Math.max(0.45, minChamfer);
            const rm3FeedbackPool = siftBatch.scored.filter((e) => !e.predicatePruned &&
                (Number(e.bm || 0) >= rm3MinFbBm || Number(e.chamfer || 0) >= rm3MinFbChamfer));
            const rm3Res = extractRm3ExpansionTerms(rm3FeedbackPool, qTokObj, {
                fbDocs: params.rm3FbDocs ?? 5,
                maxTerms: params.rm3MaxTerms ?? 6,
                lambda: params.rm3Lambda ?? 0.65,
                idfMap: stage2IdfMap,
                globalDf: catalog?.global_df || {},
                totalDocs: Math.max(catalog?.total_units || 0, rm3FeedbackPool.length),
            });
            rm3Summary.fbDocCount = rm3Res.fbDocCount;
            rm3Summary.lambda = rm3Res.lambda;
            if (rm3Res.terms.length > 0) {
                const minRescueMatches = Math.min(2, rm3Res.terms.length);
                let boostedCount = 0;
                let rescuedCount = 0;
                for (const e of siftBatch.scored) {
                    if (e.predicatePruned)
                        continue;
                    const alreadyActive = e.bm > 0 || e.chamfer >= minChamfer;
                    if (!alreadyActive && e._flixRes && !e._flixLexHit && e._flixIdx >= 0) {
                        let flixRm3Count = 0;
                        for (const rt of rm3Res.terms) {
                            const tm = e._flixRes.termMaskForToken(rt.term);
                            if (tm && tm.test(e._flixIdx))
                                flixRm3Count++;
                        }
                        if (flixRm3Count < minRescueMatches)
                            continue;
                    }
                    const rm3Hit = scoreRm3ExpansionOnItem(e.it, rm3Res, {
                        avgDocLen: stage2AvgDocLen,
                        maxBoost: Number(params.rm3MaxBoost ?? 8.5),
                        expansionGain: Number(params.rm3Gain ?? 2.2),
                    });
                    if (rm3Hit.boost <= 0)
                        continue;
                    if (alreadyActive) {
                        e.bm = Number((e.bm + rm3Hit.boost).toFixed(6));
                        e.hits = [...(e.hits || []), `RM3: ${rm3Hit.hits.slice(0, 3).join(", ")}`];
                        boostedCount++;
                    }
                    else if (rm3Hit.matchedTerms >= minRescueMatches) {
                        e.bm = rm3Hit.boost;
                        e.rm3Rescued = true;
                        e.hits = [...(e.hits || []), `RM3 Rescue: ${rm3Hit.hits.slice(0, 3).join(", ")}`];
                        rescuedCount++;
                    }
                }
                rm3Summary = {
                    active: true,
                    fbDocCount: rm3Res.fbDocCount,
                    lambda: rm3Res.lambda,
                    terms: rm3Res.terms.map(t => t.term),
                    boostedCount,
                    rescuedCount,
                };
            }
        }
    }
    // Training-free Vector PRF / Rocchio Query Shift (arXiv:2504.01448, arXiv:2503.14887):
    // Default-on inside the Q-RAG residual hop (single query vector shift, zero extra Pass-1 Chamfer).
    // Global Pass-1 re-scoring is strictly opt-in (`vectorPrfPass1: true` or `vectorPrf: true`).
    const vectorPrfEnabled = params.vectorPrf !== false && hasVecs;
    const vectorPrfPass1Enabled = vectorPrfEnabled && (params.vectorPrfPass1 === true || params.vectorPrf === true);
    let vectorPrfSummary = {
        active: false,
        shiftedClauses: 0,
        fbDocCount: 0,
        boostedCount: 0,
        rescuedCount: 0,
    };
    const isDecisiveExactPass1 = (() => {
        if (params.vectorPrf === true || params.vectorPrfPass1 === true)
            return false;
        let top1 = null;
        let top2Chamfer = 0;
        for (const e of siftBatch.scored) {
            if (e.predicatePruned || !e.refined)
                continue;
            const ch = Number(e.chamfer || 0);
            if (!top1 || ch > Number(top1.chamfer || 0)) {
                if (top1)
                    top2Chamfer = Math.max(top2Chamfer, Number(top1.chamfer || 0));
                top1 = e;
            }
            else if (ch > top2Chamfer) {
                top2Chamfer = ch;
            }
        }
        if (!top1)
            return false;
        return (!top1.rm3Rescued &&
            Number(top1.bm || 0) >= 4.0 &&
            Number(top1.chamfer || 0) >= 0.72 &&
            Number(top1.chamfer || 0) - top2Chamfer >= 0.12 &&
            Number(top1.minClauseSim || 0) >= 0.55);
    })();
    if (vectorPrfPass1Enabled && !isDecisiveExactPass1 && siftBatch.scored.length >= 2) {
        const vecFbPool = siftBatch.scored
            .filter((e) => !e.predicatePruned &&
            e.refined &&
            e.docVecs?.length &&
            (e.chamfer >= Math.max(0.32, minChamfer * 0.9) || (e.bm > 0 && !e.rm3Rescued)))
            .sort((a, b) => (Number(b.chamfer || 0) * 3 + (b.bm > 0 ? Math.log1p(b.bm) : 0)) -
            (Number(a.chamfer || 0) * 3 + (a.bm > 0 ? Math.log1p(a.bm) : 0)))
            .slice(0, Math.max(2, Number(params.vectorPrfFbDocs ?? 5)));
        if (vecFbPool.length >= Math.max(1, Number(params.vectorPrfMinDocs ?? 2))) {
            const fbInputs = vecFbPool.map((e) => ({
                docVecs: e.docVecs,
                weight: Math.max(0.2, Number(e.chamfer || 0) + (e.bm > 0 ? 0.15 * Math.log1p(e.bm) : 0)),
            }));
            let shiftedClauses = 0;
            const prfQueryVecs = queryVecs.map((qv, qi) => {
                if (resolvedClauseSigns?.[qi] === -1)
                    return qv;
                const shift = computeVectorRocchioShift(qv, fbInputs, {
                    alpha: params.vectorPrfAlpha ?? 0.75,
                    beta: params.vectorPrfBeta ?? 0.25,
                    gamma: 0,
                    minFeedbackCos: params.vectorPrfMinCos ?? 0.25,
                    minFeedbackVecs: params.vectorPrfMinDocs ?? 2,
                    maxFeedback: params.vectorPrfFbDocs ?? 5,
                });
                if (shift.shifted) {
                    shiftedClauses++;
                    return shift.vec;
                }
                return qv;
            });
            if (shiftedClauses > 0) {
                let boostedCount = 0;
                let rescuedCount = 0;
                for (const e of siftBatch.scored) {
                    if (e.predicatePruned || !e.refined || !e.docVecs?.length)
                        continue;
                    const prfExact = scoreChamferMultiVec(prfQueryVecs, e.docVecs, siftOptsPass1.chamferOpts);
                    const prevChamfer = Number(e.chamfer || 0);
                    const blended = Number((0.55 * prevChamfer + 0.45 * Number(prfExact.chamfer || 0)).toFixed(6));
                    if (blended > prevChamfer + 1e-6) {
                        e.chamfer = blended;
                        if (Array.isArray(e.clauseSims) && Array.isArray(prfExact.clauseSims) && e.clauseSims.length === prfExact.clauseSims.length) {
                            e.clauseSims = e.clauseSims.map((v, qi) => Number(Math.max(Number(v || 0), 0.55 * Number(v || 0) + 0.45 * Number(prfExact.clauseSims[qi] || 0)).toFixed(6)));
                            e.minClauseSim = minPositiveClauseSim(e.clauseSims);
                        }
                        if (Number.isFinite(Number(prfExact.clauseRisk))) {
                            e.clauseRisk = Number((0.55 * Number(e.clauseRisk || 0) + 0.45 * Number(prfExact.clauseRisk)).toFixed(6));
                        }
                        if (!e.bestFacet && prfExact.bestFacet) {
                            e.bestFacet = prfExact.bestFacet;
                        }
                        if (!e.vecReason && prfExact.vecReason) {
                            e.vecReason = prfExact.vecReason;
                        }
                        boostedCount++;
                        if (prevChamfer < minChamfer && blended >= minChamfer && e.bm <= 0) {
                            rescuedCount++;
                            e.hits = [...(e.hits || []), "Vector PRF Rescue"];
                        }
                    }
                }
                vectorPrfSummary = {
                    active: true,
                    shiftedClauses,
                    fbDocCount: vecFbPool.length,
                    boostedCount,
                    rescuedCount,
                };
            }
        }
    }
    const rawCandidates = siftBatch.scored
        .filter((e) => {
        if (e.predicatePruned)
            return false;
        if (predicates.hasHardPredicates && !matchesSearchPredicates(e.it, predicates))
            return false;
        const pprAdmit = Boolean(pprMeta?.active &&
            pprMeta.mode === "multi_hop" &&
            e.viaGraph &&
            Number(e.pprItemScore || 0) > 0);
        const hasScore = (keepEmptyTokenCandidates && !tokens.length) || e.bm > 0 || e.chamfer >= minChamfer || pprAdmit;
        return hasScore;
    })
        .map((e) => ({
        it: e.it,
        bm: e.bm,
        rm3Rescued: Boolean(e.rm3Rescued),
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
        pprItemScore: Number(e.pprItemScore || 0),
        pprMatchedEntities: Array.isArray(e.pprMatchedEntities) ? e.pprMatchedEntities : [],
    }));
    const fusionMeta = {
        degradedChannel: null,
        hierarchyPrior: null,
    };
    let candidates = rrfFuseCandidates(rawCandidates, hasVecs, {
        intent,
        query: qAnchor || query,
        hierarchyPrior,
        applyHierarchyPrior: params.applyHierarchyPrior !== false,
        entropyGranularityGate: params.entropyGranularityGate,
        overrideExplicitIntent: params.overrideExplicitIntent,
        weakestLinkGuard: params.weakestLinkGuard,
        recencyBoost: predicates.recencyBoost,
        recencyHalfLifeDays: predicates.recencyHalfLifeDays,
        referenceDateMs: predicates.referenceDateMs,
        pprActive: Boolean(pprMeta?.active),
        pprMode: pprMeta?.mode || "exact_lookup",
        metaOut: fusionMeta,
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
        const posClauseIndices = [];
        for (let qi = 0; qi < queryVecs.length; qi++) {
            if (resolvedClauseSigns?.[qi] !== -1)
                posClauseIndices.push(qi);
        }
        const topCheck = candidates.slice(0, Math.min(candidates.length, residualCheckK));
        const beforeCoverage = computeClauseCoverage(topCheck);
        let worstQi = posClauseIndices.length ? posClauseIndices[0] : 0;
        let worstSim = posClauseIndices.length ? (beforeCoverage[worstQi] ?? 0) : 1;
        for (let p = 1; p < posClauseIndices.length; p++) {
            const qi = posClauseIndices[p];
            if (beforeCoverage[qi] < worstSim) {
                worstSim = beforeCoverage[qi];
                worstQi = qi;
            }
        }
        residualHop.beforeClauseCoverage = beforeCoverage;
        residualHop.beforeMinClauseSim = posClauseIndices.length ? worstSim : 0;
        residualHop.afterClauseCoverage = [...beforeCoverage];
        residualHop.afterMinClauseSim = posClauseIndices.length ? worstSim : 0;
        if (!posClauseIndices.length || worstSim >= residualClauseFloor) {
            residualHop.reason = posClauseIndices.length ? "all_clauses_covered" : "all_clauses_negated";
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
            let missingClauseVec = queryVecs[worstQi];
            let missingClauseSign = qSignWords[worstQi];
            const resQTokObj = tokenizeQuery(missingClauseText.toLowerCase());
            const resQLow = normalizeCommaNumsJs(missingClauseText.toLowerCase());
            const resSessLex = computeSessionLexicalScores(sessions, resQTokObj);
            if (vectorPrfEnabled && resolvedClauseSigns?.[worstQi] !== -1) {
                const resPrfMinChamfer = Number.isFinite(Number(params.vectorPrfResMinChamfer))
                    ? Number(params.vectorPrfResMinChamfer)
                    : Math.max(0.32, minChamfer * 0.9);
                const resPrfFb = siftBatch.scored
                    .filter((e) => !e.predicatePruned &&
                    e.refined &&
                    e.docVecs?.length &&
                    (Number(e.chamfer || 0) >= resPrfMinChamfer || (Number(e.bm || 0) > 0 && !e.rm3Rescued)))
                    .map((e) => ({
                    docVecs: e.docVecs,
                    weight: Math.max(0.2, Number(e.chamfer || 0) + (e.bm > 0 ? 0.15 * Math.log1p(e.bm) : 0)),
                }));
                if (resPrfFb.length >= 2) {
                    const resShift = computeVectorRocchioShift(missingClauseVec, resPrfFb, {
                        alpha: params.vectorPrfAlpha ?? 0.75,
                        beta: params.vectorPrfBeta ?? 0.25,
                        gamma: 0,
                        minFeedbackCos: 0.20,
                        minFeedbackVecs: 2,
                        maxFeedback: 4,
                    });
                    if (resShift.shifted) {
                        missingClauseVec = resShift.vec;
                        missingClauseSign = packBinarySignWords(missingClauseVec, { rotate: shouldRotQuery, seed: rotSeed });
                        residualHop.vectorPrfShifted = true;
                        residualHop.vectorPrfUsedCount = resShift.usedCount;
                    }
                }
            }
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
                    resDescriptors.push({ idx_path: s.idx_path, vecs_path: s.vecs_path || null, shard_id: s.shard_id });
                }
            }
            const toLoadInitialRes = resDescriptors.filter(d => !seenStage1Paths.has(d.idx_path));
            for (const d of toLoadInitialRes)
                seenStage1Paths.add(d.idx_path);
            if (toLoadInitialRes.length && typeof adapters.loadShards === "function") {
                await adapters.loadShards(toLoadInitialRes, { loadVecs: true, signal });
                checkAborted();
            }
            const resLoadedShards = resDescriptors
                .map(d => {
                const sh = getShard(d.idx_path);
                if (!sh)
                    return null;
                return d.shard_id && !sh.shard_id && !sh.shardId ? { ...sh, shard_id: d.shard_id } : sh;
            })
                .filter(Boolean);
            const resHopTopics = Math.max(1, effMaxHopTopics || 2);
            const resHopGeneral = Math.max(1, effMaxHopGeneral || 1);
            const resExpanded = expandStage1GraphHops({
                targetTopics: resStage1.targetTopics || [],
                targetGeneral: resStage1.targetGeneral || [],
                allTopics,
                generalShards: allGenShards,
                topicGraph: catalog?.topic_graph || {},
                entityBridge: catalog?.entity_bridge || null,
                bipartiteGraph: catalogBipartiteGraph,
                seedEntities: pipelineSeedEntities,
                promptPrfEntities: pipelinePrfEntities,
                query: qAnchor || query,
                rawQ: qLow,
                qTokObj,
                intent,
                enablePpr: pipelineEnablePpr,
                pprAlpha: pipelinePprAlpha,
                loadedShards: resLoadedShards,
                activeExam,
                activeSearchSubj,
                activeSearchTopicKey: "",
                includeMisc,
                predicates,
                maxHopTopics: resHopTopics,
                maxHopGeneral: resHopGeneral,
            });
            for (const [pk, pVal] of Object.entries(resExpanded.pprScoresByKey || {})) {
                const num = Number(pVal || 0);
                if (num > Number(pprScoresByKey[pk] || 0))
                    pprScoresByKey[pk] = num;
            }
            for (const [ek, eVal] of Object.entries(resExpanded.pprEntityScores || {})) {
                const num = Number(eVal || 0);
                if (num > Number(pprEntityScores[ek] || 0))
                    pprEntityScores[ek] = num;
            }
            maxPprEntityScore = computeMaxPprEntScore(pprEntityScores);
            if ((!pprMeta || !pprMeta.active) && resExpanded.pprMeta?.active) {
                pprMeta = resExpanded.pprMeta;
            }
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
            for (const tk of resGraphTopicSet)
                graphTopicSet.add(tk);
            for (const gk of resGraphGenSet)
                graphGenSet.add(gk);
            for (const [rk, rv] of Object.entries(resGraphReasons)) {
                if (rv && !graphEdgeReasons[rk])
                    graphEdgeReasons[rk] = rv;
            }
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
                    if (predicates.hasCurriculumPredicates && !matchesCurriculumPredicates(it, predicates)) {
                        stage2PrunedByCurriculum++;
                        return;
                    }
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
            const resSubClauses = extractLexicalSubClauses(resQLow);
            for (const r of resNewRawItems) {
                const ik = `${r.it?.url}::${r.it?.doc_id}`;
                if (seenResItemKeys.has(ik))
                    continue;
                seenResItemKeys.add(ik);
                const bm = bm25fScore(r.it, resQTokObj, resQLow, resIdfMap, resAvgDocLen, resSubClauses);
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
                const pprItemMatch = (pprMeta?.active && maxPprEntityScore > 0)
                    ? scoreItemAgainstPprEntities(r.it, pprEntityScores, maxPprEntityScore)
                    : { score: 0, matchedEntities: [] };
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
                    pprItemScore: pprItemMatch.score,
                    pprMatchedEntities: pprItemMatch.matchedEntities,
                    forceExact: bm.score > 0,
                });
            }
            for (const e of batchEntries) {
                const ik = `${e.it?.url}::${e.it?.doc_id}`;
                if (topCheckKeySet.has(ik) || seenResItemKeys.has(ik))
                    continue;
                seenResItemKeys.add(ik);
                const bm = resTokens.length
                    ? bm25fScore(e.it, resQTokObj, resQLow, resIdfMap, resAvgDocLen, resSubClauses)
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
                const passesPpr = Boolean(pprMeta?.active && pprMeta.mode === "multi_hop" && e.viaGraph && Number(e.pprItemScore || 0) > 0);
                return passesVec || passesLex || passesPpr;
            })
                .sort((a, b) => (Number(b.chamfer || 0) - Number(a.chamfer || 0)) ||
                (Number(b.pprItemScore || 0) - Number(a.pprItemScore || 0)) ||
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
                        existing.minClauseSim = minPositiveClauseSim(prevCs);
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
                        ? scoreChamferMultiVec(queryVecs, rh.docVecs, {
                            ...(resolvedClauseWeights ? { clauseWeights: resolvedClauseWeights } : {}),
                            ...(resolvedClauseSigns ? { clauseSigns: resolvedClauseSigns } : {}),
                            ...(params.signedMaxSim !== undefined ? { signedMaxSim: params.signedMaxSim } : {}),
                            ...(params.negLambda !== undefined ? { negLambda: params.negLambda } : {}),
                            ...(params.negMargin !== undefined ? { negMargin: params.negMargin } : {}),
                            ...(params.hubPenalty !== undefined ? { hubPenalty: params.hubPenalty } : {}),
                            ...(params.hubLambda !== undefined ? { hubLambda: params.hubLambda } : {}),
                        })
                        : null;
                    const fullClauseSims = multiExact && multiExact.clauseSims?.length === queryVecs.length
                        ? multiExact.clauseSims.map((v, qi) => (qi === worstQi ? Math.max(v, resSim) : v))
                        : queryVecs.map((_, qi) => (qi === worstQi ? resSim : 0));
                    const mergedHits = Array.from(new Set([...(rh.hits || []), ...(rh.resHits || []), "Residual Clause Hop"]));
                    const mergedMatchedQs = (rh.matchedQs?.length ? rh.matchedQs : rh.resMatchedQs) || [];
                    const resRankBoost = rIdx < topResSlotLimit
                        ? top1Rrf * Math.max(0.82, 0.96 - rIdx * 0.05)
                        : top1Rrf * Math.max(0.45, 0.72 - rIdx * 0.04);
                    const resHier = inferItemHierarchyProfile(rh);
                    const fusedItem = {
                        it: rh.it,
                        bm: Math.max(Number(rh.bm || 0), Number(rh.resBm || 0)),
                        lexClauseRisk: rh.lexClauseRisk || 0,
                        chamfer: Math.max(Number(multiExact?.chamfer || 0), resSim * 0.85),
                        minClauseSim: minPositiveClauseSim(fullClauseSims),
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
                        pprItemScore: Number(rh.pprItemScore || 0),
                        pprMatchedEntities: Array.isArray(rh.pprMatchedEntities) ? rh.pprMatchedEntities : [],
                        docType: resHier.docType,
                        granularity: resHier.granularity,
                        diversityBucket: resHier.colorKey,
                        ccScore: Number((resRankBoost / Math.max(top1Rrf, 1e-6)).toFixed(6)),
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
                residualHop.afterMinClauseSim = minPositiveClauseSim(afterCoverage);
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
                        ...(ff.selectionMode ? { selectionMode: ff.selectionMode } : {}),
                        reason: ff.reason || decision.reason || "borderline",
                        model: ff.model || ff.modelUsed || FINAL_FILTER_MODEL,
                        thinkingLevel: ff.thinkingLevel || FINAL_FILTER_LEVEL,
                        kept: ff.kept ?? (ff.used ? ff.candidates.filter((c) => c.llmVerified).length : 0),
                        dropped: ff.dropped ?? (ff.used ? Math.max(0, prevLen - ff.candidates.length) : 0),
                    };
                }
                else if (ff &&
                    (Array.isArray(ff.keep_ids) ||
                        Array.isArray(ff.drop_ids) ||
                        Array.isArray(ff.best_ids) ||
                        Array.isArray(ff.worst_drop_ids) ||
                        ff.forward ||
                        ff.reverse)) {
                    const prevLen = candidates.length;
                    candidates = applyFinalFilterVerdicts(candidates, ff);
                    const dropCount = Math.max(0, prevLen - candidates.length);
                    const keptCount = Math.max(0, decision.borderline.length - dropCount);
                    const isDualOrderVerdict = Boolean(ff.forward && ff.reverse);
                    const isDualEnd = !isDualOrderVerdict &&
                        (ff.selectionMode === "dual_end" || Array.isArray(ff.best_ids) || Array.isArray(ff.worst_drop_ids));
                    filterInfo = {
                        used: true,
                        debiasedConsensus: Boolean(ff.debiasedConsensus || isDualOrderVerdict),
                        selectionMode: isDualEnd ? "dual_end" : "listwise",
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
            packUShaped: params.packUShaped === true,
            ...(params.uShapedMinItems !== undefined ? { uShapedMinItems: params.uShapedMinItems } : {}),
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
            exam: predicates.examTargets || null,
            examMask: predicates.examMask || 0,
            stage: predicates.stageTargets || null,
            stageMask: predicates.stageMask || 0,
            syllabusNodes: predicates.syllabusNodes || null,
            syllabusMask: predicates.syllabusMask || 0,
            curriculumStrict: Boolean(predicates.curriculumStrict),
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
            stage2PrunedByCurriculum,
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
        pprScoresByKey,
        pprMeta,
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
        hierarchyPrior: fusionMeta.hierarchyPrior ||
            computeEntropyGatedGranularityPrior(hierarchyPrior, [], { enabled: false }),
        diversityStats,
        conflicts,
        residualHop,
        degradedChannel: fusionMeta.degradedChannel ??
            (candidates.find((c) => c?.degradedChannel === "lex" || c?.degradedChannel === "vec")?.degradedChannel ?? null),
        rm3Expansion: rm3Summary,
        vectorPrf: vectorPrfSummary,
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