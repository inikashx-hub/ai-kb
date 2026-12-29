// Stage-1 shard router: Multi-facet MUVERA FDE, O(1) Entity Bridge, k-truss + HippoRAG PPR graph expansion, and QBAT budget sizing.
import { DEFAULT_QBAT_CONFIG, allocateSearchAndContextBudgets, extractQueryHardnessFeatures, normalizeQbatConfig, } from "../qbat.js";
import { evaluateKbItemPolicy } from "../../security/security-core.js";
import { SEARCH_STOPWORDS, normalizeCommaNumsJs, simpleStem, splitLexWords, } from "./lexical.js";
import { FDE_FACET_BUCKETS, computeTemporalRecencyScore, decodeInt8B64, dotFloat, matchesSearchPredicates, normalizeFdeFacetGroup, normalizeSearchPredicates, } from "./vectors-predicates.js";
import { matchesCurriculumPredicates, normalizeCurriculumExam } from "./curriculum.js";
import { buildQueryMuveraFDE, dotSparseFde, } from "./succinct-flix.js";
import { type HippoPprMeta, type HippoPprPassageScore, buildBipartiteEntityPassageGraph, classifyHippoQueryMode, extractSeedEntitiesFromInputs, runHippoRagPpr, } from "./hipporag-ppr.js";
export function expandStage1GraphHops({ targetTopics = [], targetGeneral = [], allTopics = [], generalShards = [], topicGraph = {}, loadedShards = [], activeExam = "", activeSearchSubj = "all-study", activeSearchTopicKey = "", includeMisc = false, predicates = null, outcomeFilter = "", subjectFilter = null, dateFrom = "", dateTo = "", recencyDays = 0, referenceDate = null, exam = "", examFilter = null, stage = "", stages = null, stageFilter = null, stageMask = 0, syllabusNode = "", syllabusNodes = null, syllabusMask = 0, curriculumStrict = false, maxHopTopics = 3, maxHopGeneral = 2, minEdgeScore = 0.50, entityBridge = null, bipartiteGraph = null, seedEntities = null, promptPrfEntities = null, query = "", rawQ = "", qTokObj = null, intent = "", enablePpr = true, pprAlpha = undefined, pprMaxIterations = 24, pprChainTransitionShare = undefined, }: Record<string, any> = {}) {
    const emptyPprMeta: HippoPprMeta = {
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
    const topicByKey = new Map<string, any>();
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
    const generalById = new Map<string, any>();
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
    const graphAdj = new Map<string, Set<string>>();
    const addAdj = (a: string, b: string) => {
        if (!a || !b || a === b)
            return;
        if (!graphAdj.has(a))
            graphAdj.set(a, new Set());
        if (!graphAdj.has(b))
            graphAdj.set(b, new Set());
        graphAdj.get(a)!.add(b);
        graphAdj.get(b)!.add(a);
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
    const seenTopics = new Set(targetTopics.map((t: any) => t?.topic_key).filter(Boolean));
    const seenGeneral = new Set(targetGeneral.map((s: any) => s?.shard_id).filter(Boolean));
    const scoredNeighborTopics = new Map<string, any>();
    const scoredNeighborGeneral = new Map<string, any>();
    const graphEdgeReasons: Record<string, string> = {};
    const graphCorroborationByKey: Record<string, any> = {};
    const recordCandidateEdge = (targetMap: Map<string, any>, targetObj: any, targetId: string, score: number, viaLabel: string, meta: Record<string, any> = {}) => {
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
    const addTopicHop = (tkey: string, score: number, viaLabel: string, meta: Record<string, any> = {}) => {
        if (!tkey || seenTopics.has(tkey) || !topicByKey.has(tkey))
            return;
        recordCandidateEdge(scoredNeighborTopics, topicByKey.get(tkey), tkey, score, viaLabel, meta);
    };
    const addGeneralHop = (sid: string, score: number, viaLabel: string, meta: Record<string, any> = {}) => {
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
        ? qTokObj.origTokens.map((v: any) => String(v || "").trim()).filter(Boolean)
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
    let pprMeta: HippoPprMeta = emptyPprMeta;
    const pprScoresByKey: Record<string, number> = {};
    const pprTraceByKey: Record<string, HippoPprPassageScore> = {};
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
            ...targetTopics.map((t: any) => (t?.topic_key ? `t:${t.topic_key}` : "")).filter(Boolean),
            ...targetGeneral.map((s: any) => (s?.shard_id ? `g:${s.shard_id}` : "")).filter(Boolean),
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
                ? Math.min(0.0001, Math.max(0.00004, scaleFloor * 0.05))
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
    const finalizeHopCandidate = (rec: any) => {
        const seedEntries: any[] = Array.from(rec.seedEdges.values());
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
            .sort((a: any, b: any) => b.score - a.score)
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
    const sortHop = (a: any, b: any) => b.corroboratedScore - a.corroboratedScore ||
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
        const pprReasonText = h.pprTrace?.reason ||
            (h.pprTrace
                ? `PPR ${h.pprTrace.hopDepth}-hop via ${(h.pprTrace.viaEntities || []).slice(0, 2).join(", ") || h.via || "entities"} (PPR=${h.pprScore.toFixed(3)})`
                : "");
        if (h.pprOnly && h.pprTrace) {
            graphEdgeReasons[h.targetId] = pprReasonText;
        }
        else if (h.supportCount > 1 || h.sharedTriangles > 0 || h.truss >= 3) {
            const viaJoined = h.vias.slice(0, 2).join(" + ") || h.via;
            const pprTag = h.pprScore > 0 ? ` · ${pprReasonText}` : "";
            graphEdgeReasons[h.targetId] = `1-hop ${h.truss}-truss (${h.supportCount} seeds, ${h.sharedTriangles} tri) via ${viaJoined}${pprTag}`;
        }
        else if (h.pprTrace && h.pprScore > 0) {
            graphEdgeReasons[h.targetId] = `1-hop graph via ${h.via} · ${pprReasonText}`;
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
function getEntityBridgeMap(entityBridge: any): Record<string, any> | null {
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
export function lookupEntityBridge({ entityBridge = null, qTokObj = { origTokens: [], synTokens: [], allTokens: [] }, rawQ = "", allTopics = [], eligibleGen = [], existingTopicKeys = new Set(), existingGeneralIds = new Set(), activeExam = "", activeSearchSubj = "all-study", activeSearchTopicKey = "", includeMisc = false, predicates = null, outcomeFilter = "", subjectFilter = null, dateFrom = "", dateTo = "", recencyDays = 0, referenceDate = null, exam = "", examFilter = null, stage = "", stages = null, stageFilter = null, stageMask = 0, syllabusNode = "", syllabusNodes = null, syllabusMask = 0, curriculumStrict = false, maxBridgeTopics = 3, maxBridgeGeneral = 2, }: Record<string, any> = {}) {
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
    const addProbe = (tok: string, weight: number) => {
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
    const bridgeTokensByTarget: Record<string, string[]> = {};
    const bridgeReasons: Record<string, string> = {};
    for (const rec of targetHits.values()) {
        const orderedTokens = [...rec.tokens.entries()]
            .sort((a: any, b: any) => b[1] - a[1] || b[0].length - a[0].length || a[0].localeCompare(b[0]))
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
    newTopics.sort((a: any, b: any) => b.tokenCount - a.tokenCount || b.rec.score - a.rec.score || a.rec.key.localeCompare(b.rec.key));
    newGeneral.sort((a: any, b: any) => b.tokenCount - a.tokenCount || b.rec.score - a.rec.score || a.rec.key.localeCompare(b.rec.key));
    const pickedTopics = newTopics.slice(0, Math.max(0, maxBridgeTopics));
    const pickedGeneral = newGeneral.slice(0, Math.max(0, maxBridgeGeneral));
    return {
        bridgeTopics: pickedTopics.map(x => x.topic),
        bridgeGeneral: pickedGeneral.map(x => x.shard),
        bridgeExpandedTopicKeys: pickedTopics.map(x => x.rec.key),
        bridgeExpandedGeneralIds: pickedGeneral.map(x => x.rec.key),
        bridgeReasons,
        bridgeTokensByTarget,
        matchedBridgeKeys: Array.from(matchedKeySet) as string[],
    };
}
const STAGE1_INTENT_FACET_WEIGHTS: Record<string, Record<string, number>> = {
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
export function resolveStage1FacetWeights({ intent = "search", rawQ = "", qTokObj = null, facetWeights = null, }: Record<string, any> = {}) {
    const normIntent = String(intent || "search").trim().toLowerCase();
    const baseKey = normIntent === "side" ? "tutor" : normIntent;
    const base = STAGE1_INTENT_FACET_WEIGHTS[baseKey] || STAGE1_INTENT_FACET_WEIGHTS.search;
    const weights: Record<string, number> = {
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
    const tieOrder: Record<string, number> = { concept: 0, trap: 1, problems: 2 };
    const probeOrder = [...FDE_FACET_BUCKETS].sort((a: any, b: any) => weights[b] - weights[a] || tieOrder[a] - tieOrder[b]);
    return { weights, probeOrder };
}
/**
 * Wide, borderline-aware Stage-1 shard router (prevents truncated rerank-count misses) + multi-facet FDE decoupling + O(1) entity bridge + 1-hop graph expansion.
 * Keeps top `minTopics` and dynamically expands up to `maxTopics` whenever FDE / lexical tail stays competitive.
 */
export function selectStage1Shards({ allTopics = [], generalShards = [], fdeEntries = [], fdeFacetIndexes = null, fdeTables = null, queryVecs = null, qTokObj = { origTokens: [], synTokens: [], allTokens: [] }, rawQ = "", sessLexByTopic = {}, topicGraph = null, entityBridge = null, intent = "search", facetWeights = null, activeExam = "", activeSearchSubj = "all-study", activeSearchTopicKey = "", minTopics = 5, maxTopics = 12, includeMisc = true, predicates = null, policy = undefined, outcomeFilter = "", subjectFilter = null, dateFrom = "", dateTo = "", recencyDays = 0, recencyBoost = undefined, recencyHalfLifeDays = undefined, referenceDate = null, exam = "", examFilter = null, stage = "", stages = null, stageFilter = null, stageMask = 0, syllabusNode = "", syllabusNodes = null, syllabusMask = 0, curriculumStrict = false, expandGraph = true, maxHopTopics = 3, maxHopGeneral = 2, maxBridgeTopics = 3, maxBridgeGeneral = 2, decodeEntryFde = null, clauseWeights = null, qbatConfig = null, qbatRole = "search", query = "", bipartiteGraph = null, seedEntities = null, promptPrfEntities = null, enablePpr = true, pprAlpha = undefined, }: Record<string, any> = {}) {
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
    const policyBlockedByCode: Record<string, number> = {};
    const recordPolicyBlock = (verdict: any) => {
        if (!verdict || verdict.allowed)
            return;
        policyBlockedByCode[verdict.code] = (policyBlockedByCode[verdict.code] || 0) + 1;
    };
    const normActiveExam = normalizeCurriculumExam(activeExam);
    const preTopics = (allTopics || []).filter((t: any) => {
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
    const preGeneral = (generalShards || []).filter((sh: any) => {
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
    const preTopicKeySet = new Set(preTopics.map((t: any) => t?.topic_key).filter(Boolean));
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
    const fdeTopic: Record<string, number> = {};
    const fdeGeneral: Record<string, number> = {};
    const bestClusterByTopic: Record<string, any> = {};
    const bestFacetByTopic: Record<string, string> = {};
    const qbatMaxSimById = new Map();
    let fdeTotalSeen = 0;
    const scoreFdeEntry = (fq: any, e: any) => {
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
        const scoreEntryList = (list: any[], weightMultiplier: number, facetLabelOverride = "") => {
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
    let qbatInfo: any = null;
    if (activeSearchTopicKey) {
        return {
            targetTopics: preTopics.filter((t: any) => t.topic_key === activeSearchTopicKey),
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
    let targetTopics: any[] = [];
    let effMinTopics = minTopics;
    let effMaxTopics = maxTopics;
    let effHopTopics = maxHopTopics;
    let effCutFactor = 0.52;
    if (hasQuery) {
        const scoredTopics = preTopics
            .map((t: any) => {
            const hay = `${t.title || ""} ${t.subject || ""} ${(t.keywords || []).join(" ")}`.toLowerCase();
            let lexHits = sessLexByTopic[t.topic_key] || 0;
            origTokens.forEach((tok: string) => { if (hay.includes(tok))
                lexHits++; });
            synTokens.forEach((tok: string) => { if (hay.includes(tok))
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
            .sort((a: any, b: any) => b.sc - a.sc || b.lexHits - a.lexHits);
        const cfgForFeatures = effQbatCfg || DEFAULT_QBAT_CONFIG;
        const fdeTopicVals = Object.values(fdeTopic);
        const centroidSims = fdeAllTopicSims.length >= 3 ? fdeAllTopicSims : fdeTopicVals;
        const lexScores = scoredTopics.map((x: any) => x.sc).filter((v: any) => v > 0);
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
            .filter((x: any, i: number) => i < effMinTopics || (i < effMaxTopics && (x.sc >= minCut || x.lexHits > 0)))
            .map((x: any) => x.t);
    }
    else {
        targetTopics = preTopics.slice(0, Math.min(3, minTopics));
    }
    const eligibleGen = preGeneral;
    let targetGeneral = eligibleGen.filter((sh: any) => {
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
            existingTopicKeys: new Set(targetTopics.map((t: any) => t?.topic_key).filter(Boolean)),
            existingGeneralIds: new Set(targetGeneral.map((s: any) => s?.shard_id).filter(Boolean)),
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
