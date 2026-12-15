// Runtime-agnostic 4-tool KB execution engine (Browser, Node Express, Cloudflare Worker).
// Zero DOM or Node builtin dependencies.

import {
  getBaseDocumentKey,
  getCandidateChapterKey,
  mergeCoherentUnitTexts,
  runHybridSearchPipeline,
  sliceAnchorBlock,
} from "./search-core.mjs";
import { DEFAULT_QBAT_CONFIG, normalizeQbatConfig } from "./qbat-core.mjs";
import { mergeToolSources } from "./project-core.mjs";

function resolveToolQbatConfig(args = {}, ctx = {}, adapters = {}) {
  if (
    args?.qbatEnabled === false ||
    ctx?.qbatEnabled === false ||
    args?.qbatConfig === false ||
    ctx?.qbatConfig === false ||
    adapters?.qbatConfig === false
  ) {
    return null;
  }
  const raw = args?.qbatConfig ?? ctx?.qbatConfig ?? adapters?.qbatConfig ?? DEFAULT_QBAT_CONFIG;
  const norm = normalizeQbatConfig(raw);
  return norm.enabled ? norm : null;
}

function resolveToolQbatInfo(args = {}, ctx = {}, adapters = {}) {
  const candidate = args?.qbatInfo || args?.qbat || ctx?.qbatInfo || ctx?.qbat || adapters?.qbatInfo || null;
  if (!candidate || typeof candidate !== "object") return null;
  if (candidate.active === false) return null;
  return candidate.contextBudget ? candidate : null;
}

export function extractRelPathFromUrl(rawUrl = "", b2BaseUrl = "") {
  const s = String(rawUrl || "").trim();
  if (!s) return "";
  if (!/^https?:\/\//i.test(s)) return s.replace(/^\/+/, "");
  const bundleIdx = s.indexOf("/_ai_bundles/");
  if (bundleIdx !== -1) return s.slice(bundleIdx + 1);
  const b2 = String(b2BaseUrl || "").trim().replace(/\/+$/, "");
  if (b2 && s.startsWith(`${b2}/`)) return s.slice(b2.length + 1);
  return "";
}

export function getKbToolLayerHint(name = "") {
  if (name === "search_kb_hybrid") return "Stage-1/2/3 Hybrid";
  if (name === "read_topic_mastery") return "L1 Precache";
  if (name === "read_pack_section") return "CDU + Pack";
  if (name === "get_weak_radar_and_clusters") return "Semantic + Radar";
  return "KB Tool";
}

function getPackCategoryLabel(kind = "") {
  if (kind === "topic_rollup") return "L1 Mastery";
  if (kind === "distilled") return "L2 Digest";
  if (kind === "semantic") return "Semantic Cluster";
  if (kind === "core") return "Core Tracker";
  return "L3 Study Part";
}

function matchShardItemByRef(shard, urlOrDocId, b2BaseUrl = "") {
  if (!shard || !Array.isArray(shard.items) || !urlOrDocId) return null;
  const cleanRef = urlOrDocId.replace(/^\/+/, "");
  const cleanFile = cleanRef.split("/").pop() || "";
  return (
    shard.items.find((it) => {
      if (!it) return false;
      if (it.url === urlOrDocId || it.doc_id === urlOrDocId) return true;
      const rel = extractRelPathFromUrl(it.url || "", b2BaseUrl);
      if (rel && rel === cleanRef) return true;
      if (cleanFile && rel && (rel.endsWith(`/${cleanFile}`) || rel === cleanFile)) return true;
      return false;
    }) || null
  );
}

/**
 * Find up to `maxAdjacent` contiguous sibling parts (p+1 preferred, then p-1)
 * sharing the same base document and chapter key inside a shard.
 */
export function findAdjacentShardParts(shardItems = [], targetItem = null, maxAdjacent = 1) {
  if (!targetItem) return [];
  const items = Array.isArray(shardItems) ? shardItems : [];
  const totalParts = Number(targetItem.total_parts || 1);
  const baseKey = getBaseDocumentKey(targetItem);
  if (!baseKey || totalParts <= 1 || maxAdjacent <= 0) {
    return [targetItem];
  }

  const targetPartIdx = Number(targetItem.part_idx || 1);
  const targetChap = getCandidateChapterKey(targetItem);

  const siblings = items.filter((it) => {
    if (!it || it === targetItem) return false;
    if (getBaseDocumentKey(it) !== baseKey) return false;
    if (targetChap) {
      const otherChap = getCandidateChapterKey(it);
      if (otherChap && otherChap !== targetChap) return false;
    }
    return true;
  });

  // Prefer immediate next part (continuation of questions/solutions), then immediate previous part.
  const picked = [targetItem];
  const preferredOffsets = [1, -1, 2, -2];
  for (const offset of preferredOffsets) {
    if (picked.length >= maxAdjacent + 1) break;
    const desiredIdx = targetPartIdx + offset;
    if (desiredIdx < 1 || desiredIdx > totalParts) continue;
    const match = siblings.find((it) => Number(it.part_idx || 0) === desiredIdx && it.url);
    if (match && !picked.some((p) => p.url && p.url === match.url)) {
      picked.push(match);
    }
  }

  picked.sort((a, b) => Number(a.part_idx || 1) - Number(b.part_idx || 1));
  return picked;
}

/**
 * Extract recent [TRACK] logs and recurring weak topics from hot-core.md & Vault tracks
 * for serverless runtimes (such as Cloudflare Workers) that do not embed index.html DATA.
 */
export function extractWeakRadarFromHotCore(hotCoreMd = "", vaultTracks = [], subjectFilter = "") {
  const subjNeedle = String(subjectFilter || "").trim().toLowerCase();
  const lines = String(hotCoreMd || "").replace(/\r\n/g, "\n").split("\n");
  const topicCounts = new Map();
  const mistakes = [];
  const seenMistakes = new Set();

  const ingestTrackText = (rawText) => {
    const m = String(rawText || "").match(/\[TRACK\s*\|([^\]]+)\]/i);
    if (!m) return;
    const fields = {};
    for (const seg of m[1].split("|")) {
      const idx = seg.indexOf(":");
      if (idx === -1) continue;
      const k = seg.slice(0, idx).trim().toLowerCase();
      const v = seg.slice(idx + 1).trim();
      if (k && v) fields[k] = v;
    }
    const subject = fields.subject || "Study";
    const topic = fields.topic || "General";
    const error = fields.error || "Gap";
    const action = fields.action || "";
    const hay = `${subject} ${topic} ${error} ${action}`.toLowerCase();
    if (subjNeedle && !hay.includes(subjNeedle)) return;

    const sig = `${subject}::${topic}::${error}`.toLowerCase();
    if (!seenMistakes.has(sig)) {
      seenMistakes.add(sig);
      mistakes.push({ subject, topic, error, action });
    }
    const label = `${subject}: ${topic}`;
    topicCounts.set(label, (topicCounts.get(label) || 0) + 1);
  };

  for (const vt of Array.isArray(vaultTracks) ? vaultTracks : []) {
    ingestTrackText(typeof vt === "string" ? vt : vt?.tag || "");
  }

  for (const ln of lines) {
    if (/\[TRACK\s*\|/i.test(ln)) {
      ingestTrackText(ln);
      continue;
    }
    const bulletMatch = ln.match(/^[-*]\s+\*\*([^*]+)\*\*\s*(?:\((\d+)\))?\s*:?\s*(.*)$/);
    if (bulletMatch) {
      const label = bulletMatch[1].trim();
      const count = Number(bulletMatch[2] || 1);
      if (!subjNeedle || `${label} ${bulletMatch[3]}`.toLowerCase().includes(subjNeedle)) {
        topicCounts.set(label, Math.max(topicCounts.get(label) || 0, count));
      }
    }
  }

  const topTopics = [...topicCounts.entries()]
    .sort((a, b) => b[1] - a[1])
    .slice(0, 8);

  return {
    topTopics,
    mistakes: mistakes.slice(0, 10),
  };
}

export async function executeKbToolCore(name, args = {}, ctx = {}, adapters = {}) {
  const t0 = Date.now();
  const signal = ctx?.abortSignal || ctx?.signal || null;
  const existingSources = Array.isArray(ctx.citedSources) ? ctx.citedSources : [];
  const b2BaseUrl = String(adapters.b2BaseUrl || "");
  const extractRel =
    typeof adapters.extractRelPath === "function"
      ? adapters.extractRelPath
      : (u) => extractRelPathFromUrl(u, b2BaseUrl);

  if (typeof adapters.ensureReady === "function") {
    await adapters.ensureReady(signal);
  }

  if (name === "search_kb_hybrid") {
    const query = String(args?.query || "").trim();
    const topicKeyFilter = String(args?.topicKey || ctx?.topicScope || "").trim();
    const intent = String(args?.intent || ctx?.defaultIntent || "tutor").trim() || "tutor";
    const subject = String(args?.subject || "all-study").trim() || "all-study";
    const subjectFilter = args?.subjectFilter ?? (args?.subject ? args.subject : null);
    const outcomeFilter = String(args?.outcomeFilter || "").trim();
    const dateFrom = String(args?.dateFrom || args?.afterDate || "").trim();
    const dateTo = String(args?.dateTo || args?.beforeDate || "").trim();
    const recencyDaysRaw = Number(args?.recencyDays ?? args?.maxAgeDays ?? 0);
    const recencyDays = Number.isFinite(recencyDaysRaw) && recencyDaysRaw > 0 ? recencyDaysRaw : 0;
    const recencyBoost = args?.recencyBoost;
    const recencyHalfLifeDays = args?.recencyHalfLifeDays;
    const referenceDate = args?.referenceDate;
    const hasExplicitTopK = Number.isFinite(Number(args?.topK)) && Number(args.topK) > 0;
    const requestedTopK = hasExplicitTopK ? Math.max(1, Math.min(8, Number(args.topK))) : 5;
    const qbatConfig = resolveToolQbatConfig(args, ctx, adapters);
    const qbatRole = String(args?.qbatRole || ctx?.qbatRole || (intent === "side" ? "side" : intent) || "tutor")
      .trim()
      .toLowerCase();

    const out = await runHybridSearchPipeline(
      {
        query,
        activeExam: adapters.activeExam ?? "",
        activeSearchSubj: subject,
        activeSearchTopicKey: topicKeyFilter,
        includeMisc: false,
        intent,
        outcomeFilter,
        subjectFilter,
        dateFrom,
        dateTo,
        recencyDays,
        recencyBoost,
        recencyHalfLifeDays,
        referenceDate,
        minTopics: 5,
        maxTopics: 12,
        maxHopTopics: 3,
        maxHopGeneral: 2,
        topKCutoff: Math.max(16, requestedTopK * 3),
        maxRefinements: 220,
        cduTopN: hasExplicitTopK ? requestedTopK : 6,
        maxCdus: hasExplicitTopK ? requestedTopK : 6,
        maxGroupParts: 3,
        maxConflicts: 4,
        keepEmptyTokenCandidates: true,
        filterEnabled: ctx?.filterEnabled !== false && Boolean(query),
        enableResidualHop: args?.enableResidualHop !== false,
        residualTopK: hasExplicitTopK ? requestedTopK : undefined,
        qbatConfig,
        qbatRole,
        earlyTermination: args?.earlyTermination,
        signal,
      },
      adapters.pipelineAdapters
    );

    if (ctx && typeof ctx === "object" && out.qbat) {
      ctx.qbatInfo = out.qbat;
      ctx.qbat = out.qbat;
      if (typeof ctx.qbatUsedChars !== "number") ctx.qbatUsedChars = 0;
    }

    const qbatBudget = out.qbat?.active ? out.qbat?.contextBudget : null;
    let effectiveTopK = requestedTopK;
    if (qbatBudget?.maxRetrievedPacks) {
      const budgetPacks = Math.max(1, Math.min(8, Number(qbatBudget.maxRetrievedPacks) || 5));
      if (!hasExplicitTopK) {
        effectiveTopK = budgetPacks;
      } else if (out.qbat?.tierLabel === "qbat_lean" || out.qbat?.tierLabel === "side_compact") {
        effectiveTopK = Math.min(requestedTopK, budgetPacks);
      }
    }

    let pooledTop = out.candidates;
    if (qbatBudget && !hasExplicitTopK && pooledTop.length > 1) {
      const minRel = Math.max(0, Math.min(0.6, Number(qbatBudget.minRelativeScore || 0)));
      const getSc = c => Number(c?.rrf || c?.score || c?.bm || c?.chamfer || 0);
      const topSc = getSc(pooledTop[0]);
      if (minRel > 0 && topSc > 0) {
        const filtered = [];
        for (let i = 0; i < pooledTop.length && filtered.length < effectiveTopK; i++) {
          const c = pooledTop[i];
          if (i === 0 || c?.llmVerified || c?.viaResidualHop || c?.viaBridge || getSc(c) >= topSc * minRel) {
            filtered.push(c);
          }
        }
        pooledTop = filtered;
      }
    }

    const topFused = pooledTop.slice(0, effectiveTopK);
    const coherentUnits = out.coherentUnits.slice(0, effectiveTopK).map((u) => ({
      cduId: u.cduId,
      title: u.title,
      isCoherentUnit: u.isCoherentUnit,
      partRange: u.partRange,
      partCount: u.partCount,
      urls: u.urls,
      bestFacet: u.bestFacet || "",
      vecReason: u.vecReason || "",
      outcome: u.outcome || "",
      viaGraph: Boolean(u.viaGraph),
      graphReason: u.graphReason || "",
      viaBridge: Boolean(u.viaBridge),
      bridgeReason: u.bridgeReason || "",
      viaResidualHop: Boolean(u.viaResidualHop),
      residualClauseIdx: u.residualClauseIdx ?? null,
      residualClauseSim: u.residualClauseSim ?? 0,
      matchedQuestions: (u.matchedQs || []).slice(0, 4).map((m) => m.q),
    }));
    const results = topFused.map((c, idx) => ({
      id: c.it?.url || `${c.it?.doc_id || "res"}#${c.it?.part_idx || idx}`,
      docId: c.it?.doc_id || c.it?.url || "",
      url: c.it?.url || "",
      relPath: extractRel(c.it?.url || ""),
      title: c.it?.title || c.it?.session || "Study Unit",
      subject: c.it?.subject || "",
      topicKey: c.it?.topic_key || "",
      category: getPackCategoryLabel(c.it?.kind),
      outcome: c.it?.outcome || "",
      date: c.it?.date || "",
      score: Number((c.rrf || c.bm || c.chamfer || 0).toFixed(4)),
      chamfer: Number((c.chamfer || 0).toFixed(4)),
      riskScore: Number((c.riskScore || 0).toFixed(4)),
      clauseRisk: Number((c.clauseRisk || 0).toFixed(4)),
      bestFacet: c.bestFacet || "",
      vecReason: c.vecReason || "",
      spikeFlagged: Boolean(c.spikeFlagged),
      viaGraph: Boolean(c.viaGraph),
      graphReason: c.graphReason || "",
      viaBridge: Boolean(c.viaBridge),
      bridgeReason: c.bridgeReason || "",
      viaResidualHop: Boolean(c.viaResidualHop),
      residualClauseIdx: c.residualClauseIdx ?? null,
      residualClauseSim: c.residualClauseSim ?? 0,
      llmVerified: Boolean(c.llmVerified),
      retrievalLayer: out.retrievalLabel,
      hits: (c.hits || []).slice(0, 6),
      hooks: (c.it?.hooks || []).slice(0, 4),
      archetypes: (c.it?.archetypes || []).slice(0, 4),
      matchedQuestions: (c.matchedQs || []).slice(0, 3).map((mq) => mq.q),
      summary: String(c.it?.summary || "").slice(0, 260),
    }));

    return {
      toolResult: {
        query,
        topicKey: topicKeyFilter,
        intent: out.intent || intent,
        subject,
        outcomeFilter,
        dateFrom,
        dateTo,
        recencyDays,
        predicatePushdown: out.predicatePushdown || null,
        effectiveTopK,
        totalScanned: out.totalScanned,
        graphExpandedShards: out.graphTopicSet.size + out.graphGenSet.size,
        graphEdgeReasons: out.graphEdgeReasons || {},
        bridgeExpandedShards: (out.bridgeTopicSet?.size || 0) + (out.bridgeGenSet?.size || 0),
        bridgeReasons: out.bridgeReasons || {},
        residualHop: out.residualHop || null,
        qbat: out.qbat || null,
        siftMaxStats: out.siftMaxStats,
        finalFilter: {
          used: Boolean(out.filterInfo.used),
          reason: out.filterInfo.reason || "offline",
          kept: Number(out.filterInfo.kept || 0),
          dropped: Number(out.filterInfo.dropped || 0),
        },
        coherentUnits,
        conflicts: out.conflicts,
        results,
      },
      addedSources: [],
      summary: `${results.length} hit${results.length === 1 ? "" : "s"} for "${query.slice(0, 40)}"`,
      layerLabel: out.retrievalLabel,
      durationMs: Date.now() - t0,
    };
  }

  if (name === "read_topic_mastery") {
    const topicKey = String(args?.topicKey || "").trim();
    const topics = (await adapters.getTopics?.(signal)) || [];
    const matched = topicKey
      ? topics.find(
          (t) =>
            t.topic_key === topicKey ||
            t.topic_slug === topicKey ||
            String(t.title || "").toLowerCase() === topicKey.toLowerCase()
        )
      : null;

    if (!matched) {
      return {
        toolResult: {
          found: false,
          requestedTopicKey: topicKey,
          availableTopics: topics.slice(0, 25).map((t) => ({
            topic_key: t.topic_key,
            title: t.title,
            subject: t.subject,
          })),
        },
        addedSources: [],
        summary: topicKey ? `Topic "${topicKey}" not found` : `Listed ${topics.length} KB topics`,
        layerLabel: "L1 Catalog",
        durationMs: Date.now() - t0,
      };
    }

    let md = (await adapters.loadMasteryMarkdown?.(matched, { signal })) || "";
    if (!md && typeof adapters.loadPackText === "function") {
      md = await adapters.loadPackText(matched.l1_url || matched.l1_rel_path || "", { signal });
    }
    if (!md) {
      return {
        toolResult: {
          found: false,
          topicKey: matched.topic_key,
          error: "L1 Mastery document unavailable",
        },
        addedSources: [],
        summary: `L1 Mastery missing for ${matched.title}`,
        layerLabel: "L1 Precache",
        durationMs: Date.now() - t0,
      };
    }

    const qbatInfo = resolveToolQbatInfo(args, ctx, adapters);
    const hasExplicitMasteryCap = Number.isFinite(Number(args?.maxChars)) && Number(args.maxChars) > 0;
    const qbatRollupCap = Number(qbatInfo?.contextBudget?.perTopicRollupChars || 0);
    const masteryMaxChars = hasExplicitMasteryCap
      ? Math.max(1000, Math.min(12000, Number(args.maxChars)))
      : qbatRollupCap > 0
        ? Math.max(2000, Math.min(8500, Math.round(qbatRollupCap)))
        : 8500;

    const masteryQuery = String(args?.query || "").trim();
    const excerpt =
      masteryQuery && md.length > masteryMaxChars
        ? sliceAnchorBlock(md, masteryQuery, masteryMaxChars)
        : md.slice(0, masteryMaxChars);

    const merged = mergeToolSources(existingSources, [
      {
        id: `tool-l1-${matched.topic_key}`,
        title: `L1 Mastery: ${matched.title}`,
        category: "L1 Mastery",
        url: matched.l1_url || "",
        relPath: matched.l1_rel_path || "",
        text: excerpt,
      },
    ]);
    ctx.citedSources = merged.allSources;
    const assigned =
      merged.addedSources[0] ||
      merged.allSources.find((s) => s.id === `tool-l1-${matched.topic_key}`);

    return {
      toolResult: {
        found: true,
        citeKey: assigned?.citeKey || "",
        topicKey: matched.topic_key,
        title: matched.title,
        chars: excerpt.length,
        maxCharsBudget: masteryMaxChars,
        qbatTier: qbatInfo?.tierLabel || "",
        content: excerpt,
      },
      addedSources: merged.addedSources,
      summary: `Loaded L1 Mastery: ${matched.title}${assigned?.citeKey ? ` [${assigned.citeKey}]` : ""}`,
      layerLabel: "L1 Precache",
      durationMs: Date.now() - t0,
    };
  }

  if (name === "read_pack_section") {
    const urlOrDocId = String(args?.urlOrDocId || "").trim();
    const query = String(args?.query || "").trim();
    const qbatInfo = resolveToolQbatInfo(args, ctx, adapters);
    const hasExplicitMaxChars = Number.isFinite(Number(args?.maxChars)) && Number(args.maxChars) > 0;
    const qbatDocCap = Number(qbatInfo?.contextBudget?.perDocChars || 0);
    const qbatTurnMaxChars = Number(qbatInfo?.contextBudget?.maxChars || 0);
    const qbatUsedChars = Number(ctx?.qbatUsedChars || 0);
    let resolvedMaxChars = 4800;
    if (hasExplicitMaxChars) {
      resolvedMaxChars = Number(args.maxChars);
    } else if (qbatDocCap > 0) {
      resolvedMaxChars = qbatDocCap;
      if (qbatTurnMaxChars > 0 && qbatUsedChars > 0) {
        const remaining = Math.max(1200, qbatTurnMaxChars - qbatUsedChars);
        resolvedMaxChars = Math.min(resolvedMaxChars, remaining);
      }
    }
    const maxChars = Math.max(800, Math.min(9000, Math.round(resolvedMaxChars)));

    if (!urlOrDocId) {
      return {
        toolResult: { found: false, error: "urlOrDocId is required" },
        addedSources: [],
        summary: "Missing pack identifier",
        layerLabel: "CDU + Pack",
        durationMs: Date.now() - t0,
      };
    }

    let matchedItem = null;
    let matchedShard = null;

    if (typeof adapters.findShardHit === "function") {
      const hitObj = await adapters.findShardHit(urlOrDocId, { signal });
      if (hitObj?.item) {
        matchedItem = hitObj.item;
        matchedShard = hitObj.shard || null;
      }
    }

    if (!matchedItem && typeof adapters.getLoadedShards === "function") {
      for (const sh of adapters.getLoadedShards() || []) {
        const hit = matchShardItemByRef(sh, urlOrDocId, b2BaseUrl);
        if (hit) {
          matchedItem = hit;
          matchedShard = sh;
          break;
        }
      }
    }

    if (!matchedItem && typeof adapters.loadShardsForLookup === "function") {
      const extraShards = await adapters.loadShardsForLookup(urlOrDocId, { signal });
      for (const sh of extraShards || []) {
        const hit = matchShardItemByRef(sh, urlOrDocId, b2BaseUrl);
        if (hit) {
          matchedItem = hit;
          matchedShard = sh;
          break;
        }
      }
    }

    const resolvedUrl = matchedItem?.url || urlOrDocId;
    const primaryMd = await adapters.loadPackText(resolvedUrl, { signal });
    if (!primaryMd) {
      return {
        toolResult: {
          found: false,
          urlOrDocId,
          error: "Pack content unreachable across local, GitHub Pages, or Backblaze B2",
        },
        addedSources: [],
        summary: `Pack unreachable: ${urlOrDocId.slice(0, 38)}`,
        layerLabel: "CDU + Pack",
        durationMs: Date.now() - t0,
      };
    }

    const allowSiblings = args?.includeSiblings !== false;
    const siblingCandidates =
      allowSiblings && matchedItem && matchedShard?.items?.length
        ? findAdjacentShardParts(matchedShard.items, matchedItem, 1)
        : matchedItem
        ? [matchedItem]
        : [];

    let excerpt = "";
    let isCoherentUnit = false;
    let partRange = null;
    let partCount = 1;
    let cduId = "";

    if (siblingCandidates.length > 1) {
      const loadedParts = await Promise.all(
        siblingCandidates.map(async (part) => {
          const text =
            part === matchedItem
              ? primaryMd
              : await adapters.loadPackText(part.url, { signal }).catch(() => "");
          if (!text) return null;
          return {
            partIdx: Number(part.part_idx || 1),
            totalParts: Number(part.total_parts || siblingCandidates.length),
            text,
          };
        })
      );
      const validParts = loadedParts.filter(Boolean);
      if (validParts.length > 1) {
        excerpt = mergeCoherentUnitTexts(validParts, query, maxChars);
        const nums = validParts.map((p) => p.partIdx);
        partRange = [Math.min(...nums), Math.max(...nums)];
        partCount = validParts.length;
        isCoherentUnit = true;
        const baseKey = getBaseDocumentKey(matchedItem);
        cduId = baseKey ? `cdu-${baseKey}-p${partRange[0]}-${partRange[1]}` : "";
      }
    }

    if (!excerpt) {
      excerpt = sliceAnchorBlock(primaryMd, query, maxChars);
    }

    const relPath = extractRel(resolvedUrl);
    const rawTitle =
      matchedItem?.title ||
      matchedItem?.session ||
      relPath.split("/").pop()?.replace(/\.md$/i, "") ||
      "Study Pack";
    const resolvedCategory = matchedItem ? getPackCategoryLabel(matchedItem.kind) : "L3 Study Part";
    const cleanedBaseTitle = isCoherentUnit
      ? `${String(rawTitle).replace(/\s*\[Part\s+\d+\/\d+([^\]]*)\]\s*$/i, "").trim()} [Parts ${partRange[0]}–${partRange[1]}]`
      : rawTitle;
    const itemOutcome = String(
      matchedItem?.outcome || siblingCandidates.find((p) => p?.outcome)?.outcome || ""
    ).toUpperCase();
    const itemTopicKey = String(matchedItem?.topic_key || "");
    const itemSubject = String(matchedItem?.subject || "");
    const itemHooks = Array.from(
      new Set(siblingCandidates.flatMap((p) => (Array.isArray(p?.hooks) ? p.hooks : [])))
    ).slice(0, 6);
    const itemArchetypes = Array.from(
      new Set(siblingCandidates.flatMap((p) => (Array.isArray(p?.archetypes) ? p.archetypes : [])))
    ).slice(0, 6);
    const itemQuestions = Array.from(
      new Set(siblingCandidates.flatMap((p) => (Array.isArray(p?.questions) ? p.questions : [])))
    ).slice(0, 6);

    const merged = mergeToolSources(existingSources, [
      {
        id: `tool-pack-${relPath || resolvedUrl}`,
        title: cleanedBaseTitle,
        category: resolvedCategory,
        url: /^https?:\/\//i.test(resolvedUrl) ? resolvedUrl : "",
        relPath,
        outcome: itemOutcome,
        topicKey: itemTopicKey,
        subject: itemSubject,
        hooks: itemHooks,
        archetypes: itemArchetypes,
        matchedQuestions: itemQuestions,
        ...(cduId ? { cduId } : {}),
        ...(isCoherentUnit ? { isCoherentUnit: true, partRange, partCount } : {}),
        text: excerpt,
      },
    ]);
    ctx.citedSources = merged.allSources;
    if (ctx && typeof ctx === "object") {
      ctx.qbatUsedChars = (Number(ctx.qbatUsedChars) || 0) + excerpt.length;
    }
    const assigned =
      merged.addedSources[0] ||
      merged.allSources.find(
        (s) => (relPath && s.relPath === relPath) || s.title === cleanedBaseTitle
      );

    return {
      toolResult: {
        found: true,
        citeKey: assigned?.citeKey || "",
        title: cleanedBaseTitle,
        category: resolvedCategory,
        subject: itemSubject,
        topicKey: itemTopicKey,
        outcome: itemOutcome,
        hooks: itemHooks,
        archetypes: itemArchetypes,
        matchedQuestions: itemQuestions,
        url: /^https?:\/\//i.test(resolvedUrl) ? resolvedUrl : "",
        relPath,
        isCoherentUnit,
        partRange,
        partCount,
        cduId,
        chars: excerpt.length,
        maxCharsBudget: maxChars,
        qbatTier: qbatInfo?.tierLabel || "",
        excerpt,
      },
      addedSources: merged.addedSources,
      summary: `Read "${cleanedBaseTitle.slice(0, 36)}" (${excerpt.length} chars)${isCoherentUnit ? " · CDU" : ""}${assigned?.citeKey ? ` [${assigned.citeKey}]` : ""}`,
      layerLabel: isCoherentUnit ? "CDU + Sibling Pack" : "B2 + Shard Pack",
      durationMs: Date.now() - t0,
    };
  }

  if (name === "get_weak_radar_and_clusters") {
    const subjectFilter = String(args?.subject || "").trim().toLowerCase();
    const radarData = (await adapters.getRadarData?.({ subjectFilter, signal })) || {};
    const topTopics = Array.isArray(radarData.topTopics) ? radarData.topTopics.slice(0, 8) : [];
    const mistakes = Array.isArray(radarData.mistakes) ? radarData.mistakes.slice(0, 10) : [];
    const filteredClusters = Array.isArray(radarData.semanticClusters)
      ? radarData.semanticClusters.slice(0, 6)
      : [];

    const summaryLines = [
      "# Weak Areas & Semantic Cluster Radar",
      topTopics.length
        ? `Top Recurring Topics: ${topTopics.map(([k, v]) => `${k} (${v})`).join(", ")}`
        : "Top Recurring Topics: None logged yet",
      ...(mistakes.length
        ? [
            "## Recent Mistakes",
            ...mistakes.map(
              (m) => `- [${m.subject || "Study"} / ${m.topic || "General"}] ${m.error || "Gap"}: ${m.action || ""}`
            ),
          ]
        : []),
      ...(filteredClusters.length
        ? [
            "## Semantic Clusters",
            ...filteredClusters.map((c) => `- ${c.label}: ${(c.concepts || []).slice(0, 4).join("; ")}`),
          ]
        : []),
    ];

    const summaryMd = summaryLines.join("\n");
    const merged = mergeToolSources(existingSources, [
      {
        id: `tool-radar-${subjectFilter || "all"}`,
        title: `Weak Radar & Semantic Clusters${subjectFilter ? ` (${subjectFilter})` : ""}`,
        category: "Tracker + Semantic",
        relPath: "_ai_bundles/hot-core.md",
        text: summaryMd,
      },
    ]);
    ctx.citedSources = merged.allSources;
    const assigned =
      merged.addedSources[0] ||
      merged.allSources.find((s) => s.id === `tool-radar-${subjectFilter || "all"}`);

    return {
      toolResult: {
        citeKey: assigned?.citeKey || "",
        recurringWeakTopics: topTopics,
        recentMistakes: mistakes,
        semanticClusters: filteredClusters,
      },
      addedSources: merged.addedSources,
      summary: `Radar: ${topTopics.length} weak topics, ${filteredClusters.length} clusters${assigned?.citeKey ? ` [${assigned.citeKey}]` : ""}`,
      layerLabel: "Semantic + Radar",
      durationMs: Date.now() - t0,
    };
  }

  return {
    toolResult: { error: `Unknown KB tool: ${name}` },
    addedSources: [],
    summary: `Unknown tool: ${name}`,
    layerLabel: "Unknown",
    durationMs: Date.now() - t0,
  };
}
