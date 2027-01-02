import fs from "fs";
import path from "path";
import zlib from "node:zlib";
import { GoogleGenAI } from "@google/genai";
import {
  applyServerKbShardDelta,
  consolidateServerKbDeltas,
  executeServerKbTool,
  getServerLiveBankingIndexMeta,
  getServerMuveraProjectionTables,
  ingestServerBankingWebHits,
  promoteVerifiedServerWebPassages,
  promoteVerifiedServerWebPassagesAsync,
  recordServerBiTemporalSupersessions,
  recordServerMisconceptionTraps,
} from "./server-kb-tools.mjs";
import {
  collectGeminiApiKeys,
  isKeyAuthOrDisabledError,
  isVertexExpressKey,
  shouldRotateGeminiKey,
  unwrapGeminiError,
} from "./server-keys.mjs";
import {
  detectBrowserCapability,
  fetchPublicHtmlWithRedirectGuard,
  fetchShadowApiWithRedirectGuard,
  runWebBrowseExtract,
  sharedShadowRouteGraph,
} from "./server-browser.mjs";
import { resolveAndValidatePublicHost } from "./server-egress-proxy.mjs";
import {
  validatePublicWebUrl,
} from "./web/lib/web-runner-core.mjs";
import {
  formatShadowJsonToMarkdown,
  planShadowApiExecution,
} from "./web/lib/shadow-api-core.mjs";
import {
  FINAL_FILTER_MODEL,
  buildDualOrderFilterPayloads,
  buildKnowledgeTracingState,
  buildMuveraProjectionTables,
  decomposeQueryClausesDetailed,
  evaluateQueryKnowledgeTracing,
  extractWebTrapPatterns,
  rankProactiveWatchDeltaQueue,
} from "./web/lib/search-core.mjs";
import {
  allocateSearchAndContextBudgets,
  extractQueryHardnessFeatures,
} from "./web/lib/qbat-core.mjs";
import {
  BANKING_AUTHORITY_FEEDS,
  BUILTIN_WEB_SEARCH_CONNECTOR_ID,
  BUILTIN_WEB_SEARCH_CONNECTOR_NAME,
  BUILTIN_WEB_SEARCH_ENDPOINT_PATH,
  LIVE_BANKING_WEB_SHARD_ID,
  LIVE_BANKING_WEB_SHARD_PATH,
  REALTIME_WEB_SEARCH_RESOURCES,
  REALTIME_WEB_SEARCH_TOOLS,
  WEB_CLAIM_VERIFICATION_RESPONSE_SCHEMA,
  WEB_SEARCH_RESOURCES_LIST_TTL_MS,
  WEB_SEARCH_STATUS_RESOURCE_URI,
  WEB_SEARCH_TOOLS_LIST_TTL_MS,
  applyWebAmbiguityFilterResults,
  assessWebSearchSaturation,
  assignWebCiteKeys,
  auditClaimsAgainstEvidence,
  auditToolSchemaQuality2602,
  buildBiTemporalSupersessionPlan,
  buildBiTemporalSupersessionShardItems,
  buildGroundedSearchPrompt,
  buildRealtimeWebSearchResourcesListResult,
  buildRealtimeWebSearchToolsListResult,
  buildWebClaimVerificationPrompt,
  buildWebFilterCandidatePool,
  canonicalizeWebSearchUrl,
  chunkWebMarkdownBlocks,
  classifyWebUrlStaticityTier,
  collectPromptPrfFeatureContext,
  computeContentFingerprint,
  detectWebSourceContradictions,
  extractBiTemporalFactsFromText,
  extractDomainFromUrl,
  extractGeminiInteractionSearchResult,
  extractKbCatalogPrfAnchors,
  extractLayoutAwareHtmlDocument,
  extractLayoutAwarePdfDocument,
  extractPromptPrfFeatures,
  filterSafePublicWebHits,
  formatPassageMcpResult,
  formatRealtimeSearchMcpResult,
  formatVerifyClaimsMcpResult,
  formatWatchDeltaMcpResult,
  inferTemporalWebSearchPolicy,
  isLikelyEmptySpaHtml,
  locateVerbatimQuoteSpan,
  mergeParallelSearchResults,
  normalizeKbHybridSearchHits,
  normalizePassageArgs,
  normalizeSearchArgs,
  normalizeSerpSearchHits,
  formatExaDateBounds,
  normalizeVerifyArgs,
  normalizeWatchDeltaArgs,
  planParallelWebSearchQueries,
  planPublicFallbackBackends,
  planResidualWebSearchQueries,
  planVerifiedWebPassagePromotion,
  prunePassageWithHybridEvidence,
  rerankAndPruneWebHits,
  resolvePassageStaticityPolicy,
  resolveWebSearchScope,
  sanitizeWebEvidenceField,
  selectRelevantCachedPassagesForClaims,
  PYQ_DAILY_CA_EXCLUDED_DOMAINS,
  annotateHitsWithPyqBlueprint,
  buildPyqCurrentAffairsPlan,
  buildPyqDailyCaCoverageReport,
  filterAndDiversifyPyqDailyCaHits,
  formatPyqCurrentAffairsSection,
  isHitRelevantToPyqQuery,
  isPyqDailyCaNoisyHit,
  matchHitsToProvidedHeadlines,
  shouldConsolidateWebDeltas,
  stripSearchOperatorsForPublicApis,
} from "./web/lib/web-search-mcp-core.mjs";
import {
  SEARCH_MODEL,
  buildDefaultAiClient,
  buildDefaultOrderedKeyEntries,
  createTimedLruCache,
} from "./lib/web-search-helpers.mjs";
import { createWebSearchKbBridge } from "./lib/web-search-kb-bridge.mjs";
import { createWebSearchProviders } from "./lib/web-search-providers.mjs";
import { createWebSearchPassageReader } from "./lib/web-search-read-passage.mjs";
import { createWebSearchVerifyWatch } from "./lib/web-search-verify-watch.mjs";


export function createRealtimeWebSearchExecutor({
  getGeminiApiKeys = null,
  getOrderedKeyEntries = null,
  getServerAiClient = null,
  getCooldownTracker = null,
  embedTextsImpl = null,
  env = process.env,
  fetchImpl = globalThis.fetch,
  fetchPublicHtmlImpl = fetchPublicHtmlWithRedirectGuard,
  fetchShadowApiImpl = fetchShadowApiWithRedirectGuard,
  resolvePublicHostImpl = null,
  browseExtractImpl = runWebBrowseExtract,
  detectBrowserCapabilityImpl = detectBrowserCapability,
  allowLoopbackForTest = false,
  shadowRouteGraph = sharedShadowRouteGraph,
  workspaceId = "default",
  rootDir = process.cwd(),
  loadKbCatalogImpl = null,
  searchKbHybridImpl = null,
  ingestBankingHitsImpl = null,
  applyKbShardDeltaImpl = null,
  consolidateKbDeltasImpl = null,
  promoteVerifiedPassagesImpl = null,
  recordBiTemporalSupersessionsImpl = null,
  promotionPolicy = null,
  enableKbHybrid = true,
  enableAutoIndexBanking = true,
  enableAutoConsolidate = true,
  enableCache = true,
  enableSpeculativePrefetch = true,
  enableBrowserFallback = true,
  enableAmbiguityFilter = true,
  enablePublicFallback = true,
  enableResidualSearch = true,
  enableAuthorityFeedsInLiveSearch = fetchImpl === globalThis.fetch && enablePublicFallback && enableResidualSearch,
  enableKnowledgeTracing = true,
  knowledgeTracingRadarMarkdown = "",
  knowledgeTracingState = null,
  nowFn = () => Date.now(),
} = {}) {
  const effectiveResolvePublicHost =
    typeof resolvePublicHostImpl === "function"
      ? resolvePublicHostImpl
      : fetchPublicHtmlImpl === fetchPublicHtmlWithRedirectGuard
        ? resolveAndValidatePublicHost
        : null;
  const passageCache = createTimedLruCache({ maxEntries: 120, nowFn });
  const searchCache = createTimedLruCache({ maxEntries: 80, nowFn });

  const {
    resolveKbCatalog,
    resolveKnowledgeTracingState,
    extractConflictedUrls,
    invalidateCachesForSupersession,
    maybeRecordBiTemporalSupersessions,
    resolveFallbackMuveraTables,
    maybePromoteVerifiedPassages,
    maybeIngestBankingHits,
    runLocalKbSearch,
    batchEmbedTexts,
  } = createWebSearchKbBridge({
    embedTextsImpl,
    workspaceId,
    rootDir,
    loadKbCatalogImpl,
    searchKbHybridImpl,
    ingestBankingHitsImpl,
    applyKbShardDeltaImpl,
    consolidateKbDeltasImpl,
    promoteVerifiedPassagesImpl,
    recordBiTemporalSupersessionsImpl,
    promotionPolicy,
    enableKbHybrid,
    enableAutoIndexBanking,
    enableAutoConsolidate,
    enableKnowledgeTracing,
    knowledgeTracingRadarMarkdown,
    knowledgeTracingState,
    nowFn,
    passageCache,
    searchCache,
  });


  const resolveKeys = () => {
    const raw = typeof getGeminiApiKeys === "function" ? getGeminiApiKeys() : collectGeminiApiKeys(env);
    return Array.isArray(raw) ? raw.map(k => String(k || "").trim()).filter(Boolean) : [];
  };

  const resolveOrderedEntries = keys => {
    const tracker = typeof getCooldownTracker === "function" ? getCooldownTracker() : null;
    if (typeof getOrderedKeyEntries === "function") {
      return getOrderedKeyEntries(keys, 0, tracker);
    }
    return buildDefaultOrderedKeyEntries(keys);
  };

  const resolveAiClient = async ({ idx, apiKey, useVertex }) => {
    if (typeof getServerAiClient === "function") {
      return await getServerAiClient({ slotIndex: idx, apiKey, useVertex });
    }
    return buildDefaultAiClient({ apiKey, useVertex });
  };

  const groundingState = { quotaCooldownUntilMs: 0 };


  const {
    runGeminiGroundedSearch,
    runGeminiFilterPass,
    runGeminiUrlContext,
    runSerpFallback,
    runSingleSubQuery,
  } = createWebSearchProviders({
    getCooldownTracker,
    env,
    fetchImpl,
    allowLoopbackForTest,
    enablePublicFallback,
    nowFn,
    effectiveResolvePublicHost,
    resolveKeys,
    resolveOrderedEntries,
    resolveAiClient,
    groundingState,
  });

  const {
    buildPrunedPassageResponse,
    executeReadPassage,
  } = createWebSearchPassageReader({
    embedTextsImpl,
    fetchPublicHtmlImpl,
    fetchShadowApiImpl,
    browseExtractImpl,
    detectBrowserCapabilityImpl,
    allowLoopbackForTest,
    shadowRouteGraph,
    workspaceId,
    enableCache,
    enableBrowserFallback,
    runGeminiUrlContextImpl: runGeminiUrlContext,
    nowFn,
    effectiveResolvePublicHost,
    passageCache,
    batchEmbedTexts,
  });

  async function executeRealtimeSearch(
    rawArgs = {},
    { signal = null, bypassCache = false, tavilyApiKey = "", exaApiKey = "" } = {}
  ) {
    const tavilyApiKeyOverride = String(tavilyApiKey || "").replace(/[\r\n]/g, "").trim().slice(0, 256);
    const exaApiKeyOverride = String(exaApiKey || "").replace(/[\r\n]/g, "").trim().slice(0, 256);
    const parsed = normalizeSearchArgs(rawArgs);
    if (!parsed.ok) {
      return { isError: true, content: [{ type: "text", text: parsed.error }] };
    }
    const {
      query,
      recencyDays,
      mode: requestedMode,
      domains,
      scope: requestedScope,
      exam,
      stage,
      stages,
      syllabusNodes,
      curriculumStrict,
    } = parsed.args;
    const nowMs = nowFn();
    const ktState = enableKnowledgeTracing ? resolveKnowledgeTracingState() : null;
    const ktProfile = ktState ? evaluateQueryKnowledgeTracing(ktState, query) : null;
    const explicitFastMode = String(rawArgs?.mode || "").trim().toLowerCase() === "fast";
    const qbatKtAllocation =
      ktProfile && ktProfile.matched
        ? allocateSearchAndContextBudgets({
            features: extractQueryHardnessFeatures({
              lexicalScores: [1.0, 0.88, 0.76, 0.68, 0.60],
              initialCandidateN: 12,
              hasFilter: domains.length > 0 || Boolean(stage || syllabusNodes?.length),
              predicateCount: domains.length + (stage ? 1 : 0) + (syllabusNodes?.length || 0),
            }),
            role: "search",
            knowledgeTracing: ktProfile,
          })
        : null;
    const ktEscalatedToDeep = Boolean(
      ktProfile?.matched && ktProfile.recommendedMode === "deep" && !explicitFastMode && requestedMode !== "deep"
    );
    const mode = ktEscalatedToDeep ? "deep" : requestedMode;

    const temporalPolicy = inferTemporalWebSearchPolicy({ query, recencyDays, nowMs });
    const pyqPlan = buildPyqCurrentAffairsPlan(query, {
      recencyDays,
      requestedScope,
      enableKbHybrid,
      domains,
      nowIsoDate: new Date(nowMs).toISOString().slice(0, 10),
    });
    const effectiveRecencyDays =
      recencyDays > 0
        ? recencyDays
        : pyqPlan.isDailyCurrentAffairs && pyqPlan.recommendedRecencyDays > 0
          ? pyqPlan.recommendedRecencyDays
          : temporalPolicy.effectiveRecencyDays;
    const curriculumFilterArgs = {
      ...(exam ? { exam } : {}),
      ...(stage ? { stage } : {}),
      ...(Array.isArray(stages) && stages.length ? { stages } : {}),
      ...(Array.isArray(syllabusNodes) && syllabusNodes.length ? { syllabusNodes } : {}),
      ...(curriculumStrict ? { curriculumStrict: true } : {}),
    };

    // Helper: safely load concise excerpts from matched local PYQ compendium pattern files
    const loadLocalPyqPatternHits = () => {
      if (!pyqPlan.isDailyCurrentAffairs && !/\b(?:pyq|previous\s+year\s+question|compendium)\b/i.test(query)) {
        return [];
      }
      const kbDir = path.resolve(rootDir || process.cwd(), "distilled", "kb");
      if (!fs.existsSync(kbDir)) return [];
      const hitsOut = [];
      for (const match of pyqPlan.matchedChapters.slice(0, 2)) {
        const ch = match.chapter;
        const safeName = path.basename(ch.patternFile);
        const absFile = path.resolve(kbDir, safeName);
        if (!absFile.startsWith(kbDir + path.sep) || !fs.existsSync(absFile)) continue;
        try {
          const raw = fs.readFileSync(absFile, "utf8");
          const excerpt = raw
            .replace(/<!--[\s\S]*?-->/g, "")
            .replace(/\s+/g, " ")
            .trim()
            .slice(0, 460);
          if (!excerpt) continue;
          hitsOut.push({
            id: `pyq:${ch.id}`,
            citeKey: `S${hitsOut.length + 1}`,
            title: `PYQ Compendium ${ch.id.toUpperCase()}: ${ch.title} (${ch.questionCount} Qs)`,
            url: `distilled/kb/${safeName}`,
            subject: "general awareness",
            topicKey: `pyq/${ch.id}`,
            snippet: `${excerpt} | Archetypes: ${ch.archetypes.slice(0, 3).join(", ")}`,
            score: 0.92,
            source: "local_kb",
          });
        } catch {
          // Ignore unreadable pattern file
        }
      }
      return hitsOut;
    };

    // Step 1: KB-Aware P-PRF catalog / entity_bridge expansion & scope routing ("web" | "hybrid" | "local")
    let kbPrfContext = null;
    if (requestedScope !== "web" && (enableKbHybrid || requestedScope === "local" || requestedScope === "hybrid")) {
      const kbCatalog = await resolveKbCatalog();
      if (kbCatalog) {
        kbPrfContext = extractKbCatalogPrfAnchors({
          query,
          catalog: kbCatalog,
          maxAnchorTerms: 4,
          ...curriculumFilterArgs,
        });
      }
    }
    const scopeResolution = resolveWebSearchScope({
      requestedScope,
      catalogMatch: kbPrfContext,
      enableKbHybrid,
      ...curriculumFilterArgs,
    });
    const effectiveScope =
      requestedScope === "auto" && enableKbHybrid && pyqPlan.isDailyCurrentAffairs
        ? "hybrid"
        : scopeResolution.scope;

    const todayIso = new Date(nowMs).toISOString().slice(0, 10);
    const hasProvidedHeadlines =
      Array.isArray(pyqPlan.providedHeadlines) && pyqPlan.providedHeadlines.length > 0;
    const isBroadDailyCaDigest =
      pyqPlan.isDailyCurrentAffairs &&
      !hasProvidedHeadlines &&
      !pyqPlan.matchedChapters.some(m => Array.isArray(m.matchedTerms) && m.matchedTerms.length > 0);
    const searchCacheTtlMs = pyqPlan.isDailyCurrentAffairs
      ? pyqPlan.targetDateIso && pyqPlan.targetDateIso < todayIso
        ? 24 * 60 * 60 * 1000
        : 30 * 60 * 1000
      : temporalPolicy.ttlMs;
    const searchCacheKey = isBroadDailyCaDigest
      ? JSON.stringify({
          kind: "pyq_daily_ca",
          date: pyqPlan.targetDateIso || todayIso,
          mode,
          scope: effectiveScope,
          domains,
        })
      : JSON.stringify({
          q: query.toLowerCase(),
          mode,
          scope: effectiveScope,
          recencyDays: effectiveRecencyDays,
          domains,
          ...(ktProfile?.matched ? { kt: `${ktProfile.primaryTopic?.topicKey || ""}:${ktProfile.recommendedMode}:${ktProfile.hasHighConfMistake ? 1 : 0}` } : {}),
          ...curriculumFilterArgs,
        });
    if (enableCache && !bypassCache && !rawArgs?.bypassCache) {
      const cached = searchCache.get(searchCacheKey);
      if (cached) return cached;
    }

    // Step 3 + HippoRAG 2: Reuse cached PromptPRF features (zero extra LLM calls) to anchor
    // follow-up queries AND seed bipartite entity–passage PPR graph hops.
    const prfByUrl = new Map();
    const cachedEntries = enableCache ? passageCache.listValues() : [];
    const promptPrfContext =
      cachedEntries.length > 0
        ? collectPromptPrfFeatureContext(cachedEntries, query, { maxEntries: 3, maxAnchorTerms: 4 })
        : null;
    for (const cEntry of cachedEntries) {
      if (!cEntry?.prfFeatures) continue;
      const cUrls = [cEntry.url, cEntry.finalUrl, canonicalizeWebSearchUrl(cEntry.finalUrl || cEntry.url || "")].filter(Boolean);
      for (const cu of cUrls) prfByUrl.set(cu, cEntry.prfFeatures);
    }
    const pprEntitySet = new Set();
    const explicitSeedEntities = Array.isArray(rawArgs?.seedEntities)
      ? rawArgs.seedEntities.map(s => String(s || "").trim()).filter(Boolean)
      : [];
    for (const e of explicitSeedEntities) pprEntitySet.add(e);
    if (promptPrfContext?.matchedUrls?.length) {
      for (const mUrl of promptPrfContext.matchedUrls) {
        const prf = prfByUrl.get(mUrl) || prfByUrl.get(canonicalizeWebSearchUrl(mUrl));
        for (const ent of prf?.entities || []) {
          if (ent) pprEntitySet.add(String(ent).trim());
        }
      }
    }
    const queryPrf = extractPromptPrfFeatures(query, { title: query });
    for (const ent of queryPrf?.entities || []) {
      if (ent) pprEntitySet.add(String(ent).trim());
    }
    const promptPrfSeedEntities = Array.from(pprEntitySet).slice(0, 16);
    const pprSearchArgs = promptPrfSeedEntities.length
      ? { seedEntities: explicitSeedEntities, promptPrfEntities: promptPrfSeedEntities }
      : {};

    // Scope "local": query local KB only without firing external web requests
    if (effectiveScope === "local") {
      let localHits = [];
      const localWarnings = [];
      try {
        const rawKbRes = await runLocalKbSearch({
          query,
          recencyDays: effectiveRecencyDays,
          mode,
          ...curriculumFilterArgs,
          ...pprSearchArgs,
          signal,
        });
        localHits = normalizeKbHybridSearchHits(rawKbRes, { limit: mode === "deep" ? 10 : 8 });
      } catch (err) {
        localWarnings.push(`Local KB hybrid search error: ${String(err?.message || err).slice(0, 140)}`);
      }
      if (!localHits.length && !localWarnings.length) {
        localWarnings.push("No matching local KB entries returned.");
      }
      const localOut = formatRealtimeSearchMcpResult({
        query,
        mode,
        scope: "local",
        scopeReason: scopeResolution.reason,
        recencyDays: effectiveRecencyDays,
        domains,
        backend: "kb_hybrid",
        answerSummary: "",
        hits: [],
        localHits,
        warnings: localWarnings,
        kbPrfContext,
        promptPrfContext,
        temporalPolicy,
        curriculumGate: scopeResolution.curriculumGate,
        allowLoopbackForTest,
      });
      if (enableCache) {
        searchCache.set(searchCacheKey, localOut, temporalPolicy.ttlMs);
      }
      return localOut;
    }

    // Step 1 + Step 2: Disambiguate short/underspecified external queries via P-PRF anchors, then fan out clauses
    const primaryExternalQuery =
      effectiveScope === "hybrid" && kbPrfContext?.isShortOrUnderspecified && kbPrfContext?.expandedQuery
        ? kbPrfContext.expandedQuery
        : query;
    const wantsComprehensiveDailyCa = (pyqPlan.isDailyCurrentAffairs || hasProvidedHeadlines) && mode === "deep";
    const pyqExcludeDomains =
      pyqPlan.isPyqGrounded && !domains.length ? [...PYQ_DAILY_CA_EXCLUDED_DOMAINS] : [];
    const pyqTargetMaxHits = hasProvidedHeadlines
      ? Math.max(12, Math.min(24, pyqPlan.providedHeadlines.length * 2))
      : wantsComprehensiveDailyCa
        ? 20
        : mode === "deep"
          ? 12
          : mode === "fast"
            ? 6
            : 8;
    const maxSubQueryCount = hasProvidedHeadlines
      ? Math.min(12, pyqPlan.providedHeadlines.length)
      : wantsComprehensiveDailyCa
        ? 4
        : pyqPlan.isDailyCurrentAffairs
          ? 2
          : 4;
    const plan = planParallelWebSearchQueries({ query: primaryExternalQuery, mode, domains });
    let subQueries;
    if ((pyqPlan.isDailyCurrentAffairs || hasProvidedHeadlines) && pyqPlan.expandedSubQueries.length > 0) {
      // Replace verbose meta-prompts or pasted headline lists with crisp chapter/headline-targeted queries.
      subQueries = Array.from(new Set(pyqPlan.expandedSubQueries.filter(Boolean))).slice(0, maxSubQueryCount);
    } else {
      subQueries = plan.subQueries.length ? [...plan.subQueries] : [primaryExternalQuery];
      if (
        effectiveScope === "hybrid" &&
        kbPrfContext?.expandedQuery &&
        !subQueries.some(s => s.toLowerCase() === kbPrfContext.expandedQuery.toLowerCase()) &&
        subQueries.length < maxSubQueryCount
      ) {
        subQueries.push(kbPrfContext.expandedQuery);
      }
      if (mode !== "fast" && promptPrfContext?.anchorTerms?.length) {
        const prfQuery = `${query} ${promptPrfContext.anchorTerms.slice(0, 2).join(" ")}`.replace(/\s+/g, " ").trim().slice(0, 600);
        if (prfQuery && !subQueries.some(s => s.toLowerCase() === prfQuery.toLowerCase()) && subQueries.length < maxSubQueryCount) {
          subQueries.push(prfQuery);
        }
      }
    }

    const fetchPyqAuthorityFeedHits = async () => {
      if (
        (!pyqPlan.isDailyCurrentAffairs && !hasProvidedHeadlines) ||
        mode === "fast" ||
        !enableAuthorityFeedsInLiveSearch ||
        typeof fetchImpl !== "function" ||
        signal?.aborted
      ) {
        return [];
      }
      const specs = [
        { feedKey: "rbi_press_releases", provider: "rbi_rss", host: "rbi.org.in" },
        { feedKey: "rbi_notifications", provider: "rbi_rss", host: "rbi.org.in" },
        { feedKey: "pib_rss", provider: "pib_rss", host: "pib.gov.in" },
      ];
      const wantsHindiFeed =
        /[\u0900-\u097F]/.test(query) ||
        /\b(?:aaj\s+(?:ka|ki|ke)|kal\s+(?:ka|ki|ke)|samachar|samsamayiki|samanya\s+jagrukta|taza\s+khabar|taaza\s+khabar|hinglish|hindi)\b/i.test(query);
      if (wantsHindiFeed) {
        specs.push({ feedKey: "pib_hindi_rss", provider: "pib_rss", host: "pib.gov.in" });
      }
      if (Array.isArray(pyqPlan.recommendedFeeds) && pyqPlan.recommendedFeeds.includes("sebi_rss")) {
        specs.push({ feedKey: "sebi_rss", provider: "sebi_rss", host: "sebi.gov.in" });
      }
      if (Array.isArray(pyqPlan.recommendedFeeds) && pyqPlan.recommendedFeeds.includes("un_news_rss")) {
        specs.push({ feedKey: "un_news_rss", provider: "un_news_rss", host: "news.un.org" });
      }
      const explicitlyWantsTrade = /\b(?:wto|world\s+trade|tariff|trade\s+agreement|trade\s+deficit|trade\s+war|export|import|commerce)\b/i.test(query);
      if (explicitlyWantsTrade && Array.isArray(pyqPlan.recommendedFeeds) && pyqPlan.recommendedFeeds.includes("wto_news_rss")) {
        specs.push({ feedKey: "wto_news_rss", provider: "wto_news_rss", host: "wto.org" });
      }
      const explicitlyWantsBudget = /\b(?:union\s+budget|outcome\s+budget|economic\s+survey|finance\s+bill|budget\s+highlights?)\b/i.test(query);
      if (explicitlyWantsBudget && Array.isArray(pyqPlan.recommendedFeeds) && pyqPlan.recommendedFeeds.includes("budget_releases")) {
        specs.push({ feedKey: "budget_releases", provider: "budget_releases", host: "indiabudget.gov.in" });
      }
      const normDomains = Array.isArray(domains)
        ? domains.map(d => String(d || "").toLowerCase().trim().replace(/^www\./, "")).filter(Boolean)
        : [];
      const activeSpecs = normDomains.length > 0
        ? specs.filter(s => normDomains.some(d => s.host === d || s.host.endsWith(`.${d}`)))
        : specs;
      if (!activeSpecs.length) return [];

      const cleanFeedQuery = stripSearchOperatorsForPublicApis(query) || query;
      const settledFeeds = await Promise.allSettled(
        activeSpecs.map(async spec => {
          const feedUrl = BANKING_AUTHORITY_FEEDS[spec.feedKey];
          if (!feedUrl) return null;
          const urlCheck = validatePublicWebUrl(feedUrl, { allowLoopbackForTest });
          if (!urlCheck.ok) return null;
          const isHtmlListing = spec.provider === "budget_releases";
          const timeoutSig = AbortSignal.timeout(4000);
          const reqSig = signal ? AbortSignal.any([signal, timeoutSig]) : timeoutSig;
          try {
            callMeter.rssCalls += 1;
            const resp = await fetchImpl(urlCheck.url, {
              method: "GET",
              headers: {
                Accept: isHtmlListing
                  ? "text/html, application/xhtml+xml, application/xml, */*"
                  : "application/rss+xml, application/xml, text/xml, */*",
              },
              signal: reqSig,
            });
            if (!resp.ok) return null;
            const body = await resp.text();
            const parsed = normalizeSerpSearchHits(spec.provider, body, {
              domains,
              limit: 8,
              query: cleanFeedQuery,
            });
            const cleanHits = (parsed.hits || [])
              .filter(h =>
                !isPyqDailyCaNoisyHit(h, {
                  domains,
                  targetIsoDate: hasProvidedHeadlines ? "" : pyqPlan.targetDateIso,
                  isDailyCurrentAffairs: !hasProvidedHeadlines,
                })
              )
              .filter(h =>
                !hasProvidedHeadlines ||
                matchHitsToProvidedHeadlines(pyqPlan.providedHeadlines, [h]).some(m => m.matched)
              )
              .slice(0, 6)
              .map((h, idx) => ({
                ...h,
                score: Number.isFinite(Number(h?.score))
                  ? Number(h.score)
                  : h?.publishedAt === pyqPlan.targetDateIso
                    ? Math.max(0.86, 0.96 - idx * 0.02)
                    : Math.max(0.76, 0.86 - idx * 0.02),
              }));
            if (!cleanHits.length) return null;
            return {
              subQuery: `${spec.feedKey}:${pyqPlan.targetDateHuman || "live"}`,
              ok: true,
              backend: spec.provider,
              answerSummary: parsed.answerSummary || "",
              hits: cleanHits,
              searchQueries: [],
              warnings: [],
            };
          } catch {
            return null;
          }
        })
      );
      return settledFeeds
        .filter(r => r.status === "fulfilled" && r.value && Array.isArray(r.value.hits) && r.value.hits.length > 0)
        .map(r => r.value);
    };

    const callMeter = {
      exaCalls: 0,
      tavilyCalls: 0,
      tavilyCredits: 0,
      tavilyDepthCounts: { basic: 0, advanced: 0 },
      rssCalls: 0,
      estimatedExaUsd: 0,
    };
    const hasTavilyKey = Boolean(tavilyApiKeyOverride || String(env?.TAVILY_API_KEY || "").trim());
    const hasExaKey = Boolean(exaApiKeyOverride || String(env?.EXA_API_KEY || "").trim());
    const hasDualPaidSerp = hasTavilyKey && hasExaKey;
    const useComplementaryRouting = pyqPlan.isDailyCurrentAffairs && mode !== "fast" && hasDualPaidSerp;
    const dailyCaTavilyDepth = pyqPlan.isDailyCurrentAffairs ? "basic" : "";
    const dailyCaTavilyAnswer = !pyqPlan.isDailyCurrentAffairs;
    const dailyCaSerpLimit = pyqPlan.isDailyCurrentAffairs ? 10 : 0;
    const webSearchPromise = Promise.allSettled(
      subQueries.map((subQ, idx) =>
        runSingleSubQuery({
          subQuery: subQ,
          recencyDays: effectiveRecencyDays,
          mode,
          domains,
          excludeDomains: pyqExcludeDomains,
          targetDateIso: pyqPlan.targetDateIso || "",
          exaDateBufferDays: pyqPlan.isDailyCurrentAffairs ? 2 : 0,
          combineSerpProviders: false,
          preferredSerpProvider: useComplementaryRouting ? (idx % 2 === 0 ? "exa" : "tavily") : "",
          tavilyDepth: dailyCaTavilyDepth,
          tavilyIncludeAnswer: dailyCaTavilyAnswer,
          serpLimit: dailyCaSerpLimit,
          // Skip Gemini grounding probe completely on dual-SERP daily CA runs (Tavily+Exa+RSS already cover all 4 slots cleanly with zero 429 warnings).
          // On single-SERP or zero-key daily CA / headline runs, probe only sub-query 0 so a 429/timeout triggers cooldown once instead of N concurrent hangs.
          skipGemini: (pyqPlan.isDailyCurrentAffairs || hasProvidedHeadlines) && (hasDualPaidSerp || idx > 0),
          useNewsTopic: pyqPlan.isDailyCurrentAffairs || hasProvidedHeadlines,
          isDailyCurrentAffairs: pyqPlan.isDailyCurrentAffairs && !hasProvidedHeadlines,
          hasProvidedHeadlines,
          isPyqGrounded: pyqPlan.isPyqGrounded,
          isBroadDailyDigest: isBroadDailyCaDigest,
          callMeter,
          tavilyApiKeyOverride,
          exaApiKeyOverride,
          signal,
        })
      )
    );
    const authorityFeedPromise = fetchPyqAuthorityFeedHits();
    const localSearchPromise =
      effectiveScope === "hybrid"
        ? runLocalKbSearch({
            query,
            recencyDays: effectiveRecencyDays,
            mode,
            ...curriculumFilterArgs,
            ...pprSearchArgs,
            signal,
          })
        : Promise.resolve(null);

    const [settledSub, authorityFeedResults, localSettled] = await Promise.all([
      webSearchPromise,
      authorityFeedPromise,
      Promise.allSettled([localSearchPromise]),
    ]);
    const localRes = localSettled[0];
    let localHits = [];
    const localWarnings = [];
    if (effectiveScope === "hybrid") {
      if (localRes?.status === "fulfilled" && localRes.value) {
        localHits = normalizeKbHybridSearchHits(localRes.value, { limit: mode === "deep" ? 10 : 8 });
      } else if (localRes?.status === "rejected") {
        localWarnings.push(`Local KB hybrid search error: ${String(localRes.reason?.message || localRes.reason).slice(0, 140)}`);
      }
      const pyqLocalHits = loadLocalPyqPatternHits();
      if (pyqLocalHits.length > 0) {
        const seenLocal = new Set(localHits.map(h => String(h?.url || "").toLowerCase()));
        for (const ph of pyqLocalHits) {
          if (!seenLocal.has(String(ph.url || "").toLowerCase())) {
            localHits.push(ph);
          }
        }
      }
    }

    const baseSubResults = settledSub.map((item, idx) => {
      const base = item.status === "fulfilled"
        ? item.value
        : {
            subQuery: subQueries[idx],
            ok: false,
            backend: "none",
            answerSummary: "",
            hits: [],
            error: String(item.reason?.message || item.reason || "Sub-query failed"),
          };
      if (!pyqPlan.isPyqGrounded || !Array.isArray(base?.hits)) return base;
      return {
        ...base,
        hits: base.hits.filter(h =>
          !isPyqDailyCaNoisyHit(h, {
            domains,
            targetIsoDate: pyqPlan.isDailyCurrentAffairs && !hasProvidedHeadlines ? pyqPlan.targetDateIso : "",
            isDailyCurrentAffairs: pyqPlan.isDailyCurrentAffairs && !hasProvidedHeadlines,
          })
        ),
      };
    });
    const subResults =
      Array.isArray(authorityFeedResults) && authorityFeedResults.length > 0
        ? [...baseSubResults, ...authorityFeedResults]
        : baseSubResults;

    const mergedRaw = mergeParallelSearchResults(subResults, {
      domains,
      limit: hasProvidedHeadlines ? 100 : wantsComprehensiveDailyCa ? 48 : mode === "deep" ? 14 : mode === "fast" ? 6 : 10,
    });
    const safeMerged = filterSafePublicWebHits(mergedRaw.hits, { allowLoopbackForTest });
    const pyqCleanedMergedHits = pyqPlan.isPyqGrounded
      ? safeMerged.hits.filter(h =>
          !isPyqDailyCaNoisyHit(h, {
            domains,
            targetIsoDate: pyqPlan.isDailyCurrentAffairs && !hasProvidedHeadlines ? pyqPlan.targetDateIso : "",
            isDailyCurrentAffairs: pyqPlan.isDailyCurrentAffairs && !hasProvidedHeadlines,
          })
        )
      : safeMerged.hits;
    const sawTavilyBackend = subResults.some(r => r?.ok && (r.backend === "tavily" || r.backend === "tavily_exa" || (Array.isArray(r.hits) && r.hits.some(h => h?.provider === "tavily"))));
    const sawExaBackend = subResults.some(r => r?.ok && (r.backend === "exa" || r.backend === "tavily_exa" || (Array.isArray(r.hits) && r.hits.some(h => h?.provider === "exa"))));
    const effectiveMergedBackend = sawTavilyBackend && sawExaBackend ? "tavily_exa" : mergedRaw.backend;
    const merged = {
      ...mergedRaw,
      backend: effectiveMergedBackend,
      hits:
        pyqPlan.isDailyCurrentAffairs || hasProvidedHeadlines
          ? pyqCleanedMergedHits
          : pyqCleanedMergedHits.length > 0
            ? pyqCleanedMergedHits
            : safeMerged.hits,
      warnings: [
        ...(mergedRaw.warnings || []),
        ...localWarnings,
        ...(safeMerged.blockedUrls.length
          ? [`Blocked ${safeMerged.blockedUrls.length} non-public/unsafe URL candidate(s) by SSRF guard.`]
          : []),
      ],
    };
    if (!merged.ok) {
      if (localHits.length > 0) {
        const firstErr = subResults.find(r => r.error)?.error || "No live web search backend available.";
        const fallbackOut = formatRealtimeSearchMcpResult({
          query,
          mode,
          scope: effectiveScope,
          scopeReason: scopeResolution.reason,
          recencyDays: effectiveRecencyDays,
          domains,
          backend: "kb_hybrid",
          answerSummary: "",
          hits: [],
          localHits,
          warnings: [...merged.warnings, `Web search unavailable (${firstErr}); served local KB [S#] hits.`],
          subQueries,
          kbPrfContext,
          promptPrfContext,
          temporalPolicy,
          curriculumGate: scopeResolution.curriculumGate,
          allowLoopbackForTest,
        });
        if (enableCache) {
          searchCache.set(searchCacheKey, fallbackOut, temporalPolicy.ttlMs);
        }
        return fallbackOut;
      }
      const firstErr = subResults.find(r => r.error)?.error || "No live web search backend available.";
      return {
        isError: true,
        content: [{ type: "text", text: `Real-time search failed: ${firstErr}` }],
      };
    }

    // Step 2: Speculative Domain Prefetch of top unique URLs in parallel
    const prefetchedPassagesByUrl = new Map();
    const prefetchedUrls = [];
    const effectivePrefetchTargetCount =
      pyqPlan.isDailyCurrentAffairs || hasProvidedHeadlines
        ? Math.max(plan.prefetchTargetCount, Math.min(8, Math.max(4, hasProvidedHeadlines ? pyqPlan.providedHeadlines.length : 6)))
        : plan.prefetchTargetCount;
    if (enableSpeculativePrefetch && effectivePrefetchTargetCount > 0 && merged.hits.length > 0 && !signal?.aborted) {
      const targets = [];
      for (const h of merged.hits) {
        const check = validatePublicWebUrl(h.url, { allowLoopbackForTest });
        if (!check.ok) continue;
        if (
          pyqPlan.isPyqGrounded &&
          /(?:wikipedia\.org|arxiv\.org|openalex\.org)/i.test(String(h?.domain || h?.url || ""))
        ) {
          continue;
        }
        targets.push(h);
        if (targets.length >= effectivePrefetchTargetCount) break;
      }

      if (targets.length > 0) {
        const prefetchCtrl = new AbortController();
        const timer = setTimeout(
          () => prefetchCtrl.abort(new Error("Prefetch budget timeout")),
          pyqPlan.isDailyCurrentAffairs || hasProvidedHeadlines ? 5000 : 4500
        );
        const onParentAbort = () => prefetchCtrl.abort(signal?.reason || new Error("Aborted"));
        if (signal) signal.addEventListener("abort", onParentAbort, { once: true });

        try {
          const settledPref = await Promise.allSettled(
            targets.map(t =>
              executeReadPassage(
                { url: t.url, focusQuery: query, maxChars: 12_000 },
                { signal: prefetchCtrl.signal, skipLateInteraction: true, internalFullCapture: true }
              )
            )
          );
          settledPref.forEach((pRes, idx) => {
            if (pRes.status !== "fulfilled" || pRes.value?.isError) return;
            const sc = pRes.value?.structuredContent;
            const rawFull = String(pRes.value?._fullMarkdown || sc?.passageText || "").trim();
            if (!rawFull) return;
            const targetHit = targets[idx];
            const canonTarget = canonicalizeWebSearchUrl(targetHit.url) || targetHit.url;
            const entry = {
              title: sc?.title || targetHit.title,
              passageText: rawFull,
              publishedAt: targetHit.publishedAt || "",
            };
            prefetchedPassagesByUrl.set(targetHit.url, entry);
            prefetchedPassagesByUrl.set(canonTarget, entry);
            const pPrf = pRes.value?._prfFeatures || sc?.prfFeatures || null;
            if (pPrf) {
              prfByUrl.set(targetHit.url, pPrf);
              prfByUrl.set(canonTarget, pPrf);
            }
            prefetchedUrls.push(targetHit.url);
          });
        } finally {
          clearTimeout(timer);
          if (signal) signal.removeEventListener("abort", onParentAbort);
        }
      }
    }

    // Step 5: Ephemeral In-Memory Hybrid Reranking & Evidence Pruning (BM25F + optional Chamfer Multi-Vec)
    let queryVecs = [];
    let clauseWeights;
    const docVecsByUrl = new Map();
    const chunkVecsByUrl = new Map();

    if (mode !== "fast" && typeof embedTextsImpl === "function" && merged.hits.length > 0 && !signal?.aborted) {
      const decomp = decomposeQueryClausesDetailed(query, { maxClauses: 3 });
      const qClauses = decomp.clauses?.length ? decomp.clauses : [query];
      clauseWeights = decomp.weights;

      const textTargets = [...qClauses];
      const chunkMappings = [];
      const snippetMappings = [];

      const maxEmbedDocs = mode === "deep" ? 10 : 8;
      for (const h of merged.hits.slice(0, maxEmbedDocs)) {
        const canon = canonicalizeWebSearchUrl(h.url) || h.url;
        const pref = prefetchedPassagesByUrl.get(h.url) || prefetchedPassagesByUrl.get(canon) || null;
        const rawPassage = String(pref?.passageText || "").trim();
        if (rawPassage) {
          const blocks = chunkWebMarkdownBlocks(rawPassage, {
            title: pref?.title || h.title,
            url: h.url,
            maxBlocks: 12,
            targetChunkChars: 560,
          });
          for (const blk of blocks.slice(0, 4)) {
            if (textTargets.length >= 18) break;
            chunkMappings.push({ url: h.url, canon, chunkId: blk.chunkId, idx: textTargets.length });
            textTargets.push(blk.text);
          }
        } else if (textTargets.length < 18) {
          const snipText = `${h.title || ""}\n${h.snippet || ""}`.trim();
          if (snipText) {
            snippetMappings.push({ url: h.url, canon, idx: textTargets.length });
            textTargets.push(snipText);
          }
        }
      }

      if (textTargets.length > qClauses.length) {
        const vecs = await batchEmbedTexts(textTargets, { maxPerBatch: 6, timeoutMs: 1500, signal });
        const qVecs = vecs.slice(0, qClauses.length);
        if (qVecs.every(v => Array.isArray(v) && v.length > 0)) {
          queryVecs = qVecs;
          for (const cm of chunkMappings) {
            const vec = vecs[cm.idx];
            if (!Array.isArray(vec) || !vec.length) continue;
            let m = chunkVecsByUrl.get(cm.url);
            if (!m) {
              m = new Map();
              chunkVecsByUrl.set(cm.url, m);
              chunkVecsByUrl.set(cm.canon, m);
            }
            m.set(cm.chunkId, vec);
          }
          for (const sm of snippetMappings) {
            const vec = vecs[sm.idx];
            if (!Array.isArray(vec) || !vec.length) continue;
            docVecsByUrl.set(sm.url, [vec]);
            docVecsByUrl.set(sm.canon, [vec]);
          }
        }
      }
    }

    const reranked = rerankAndPruneWebHits({
      query,
      hits: merged.hits,
      prefetchedPassagesByUrl,
      temporalPolicy,
      queryVecs,
      clauseWeights,
      docVecsByUrl,
      chunkVecsByUrl,
      ...curriculumFilterArgs,
      knowledgeTracing: ktProfile?.matched ? ktProfile : ktState,
      maxHits: pyqTargetMaxHits,
      nowMs: nowFn(),
    });

    // Step 6: Ambiguity-Gated Noise Filtering & Evidence-Saturation Stopping
    let saturation = assessWebSearchSaturation(reranked.candidates, { query });
    let finalHits = reranked.hits;
    let currentCandidates = reranked.candidates;
    let currentEvidencePruning = reranked.evidencePruning;
    let currentKtSummary = reranked.knowledgeTracing || null;
    let totalBlockedUrlsCount = safeMerged.blockedUrls.length;
    const allSubQueries = [...subQueries];
    let allSubResults = [...subResults];
    const droppedCanonUrls = new Set();
    const llmVerifiedByCanon = new Map();
    let ambiguityFilterSummary = {
      executed: false,
      dualOrder: false,
      thinkingLevel: saturation.filterDecision.thinkingLevel,
      selectionMode: saturation.filterDecision.selectionMode || "listwise",
      poolSize: Math.min(6, reranked.candidates.length),
      keptCount: Math.min(6, reranked.candidates.length),
      droppedCount: 0,
      reason: saturation.filterDecision.reason || "skipped",
    };

    const geminiCoolingDownForFilter =
      (hasTavilyKey || hasExaKey) && groundingState.quotaCooldownUntilMs > nowFn();
    if (
      enableAmbiguityFilter &&
      mode !== "fast" &&
      !geminiCoolingDownForFilter &&
      saturation.filterDecision.required &&
      reranked.candidates.length >= 2 &&
      resolveKeys().length > 0 &&
      !signal?.aborted
    ) {
      try {
        const pool = buildWebFilterCandidatePool(reranked.candidates, 6);
        const dualPayloads = buildDualOrderFilterPayloads(query, pool, { intent: "web_search" });
        const thinkingLevel = saturation.filterDecision.thinkingLevel || "LOW";
        const useDualEndSingle =
          !saturation.filterDecision.dualOrder &&
          saturation.filterDecision.selectionMode === "dual_end" &&
          Boolean(dualPayloads.dualEnd);
        const singlePayload = useDualEndSingle ? dualPayloads.dualEnd : dualPayloads.forward;
        const [fwdVerdict, revVerdict] = saturation.filterDecision.dualOrder
          ? await Promise.all([
              runGeminiFilterPass({
                prompt: dualPayloads.forward.prompt,
                responseSchema: dualPayloads.forward.responseSchema,
                thinkingLevel,
                signal,
              }),
              runGeminiFilterPass({
                prompt: dualPayloads.reverse.prompt,
                responseSchema: dualPayloads.reverse.responseSchema,
                thinkingLevel,
                signal,
              }),
            ])
          : [
              await runGeminiFilterPass({
                prompt: singlePayload.prompt,
                responseSchema: singlePayload.responseSchema,
                thinkingLevel,
                signal,
              }),
              null,
            ];
        if (fwdVerdict || revVerdict) {
          const applied = applyWebAmbiguityFilterResults({
            rerankedCandidates: reranked.candidates,
            rerankedHits: finalHits,
            parsedVerdict: saturation.filterDecision.dualOrder
              ? { forward: fwdVerdict, reverse: revVerdict }
              : fwdVerdict || revVerdict,
            query,
            maxPool: pool.length,
            maxHits: pyqTargetMaxHits,
          });
          finalHits = applied.hits;
          currentCandidates = applied.candidates;
          for (const du of applied.droppedUrls || []) {
            const canonD = canonicalizeWebSearchUrl(du) || du;
            if (canonD) droppedCanonUrls.add(canonD);
          }
          for (const h of applied.hits || []) {
            const canonH = canonicalizeWebSearchUrl(h.url) || h.url;
            if (canonH && (h.llmVerified || h.debiasedConsensus)) {
              llmVerifiedByCanon.set(canonH, {
                llmVerified: Boolean(h.llmVerified),
                debiasedConsensus: Boolean(h.debiasedConsensus),
              });
            }
          }
          saturation = assessWebSearchSaturation(applied.candidates, {
            query,
            filterApplied: true,
            droppedCount: applied.droppedCount,
          });
          ambiguityFilterSummary = {
            executed: true,
            dualOrder: Boolean(fwdVerdict && revVerdict),
            thinkingLevel,
            selectionMode: Boolean(fwdVerdict && revVerdict) ? "listwise" : (singlePayload.selectionMode || "listwise"),
            poolSize: applied.poolSize ?? pool.length,
            keptCount: applied.keptCount,
            droppedCount: applied.droppedCount,
            reason: applied.reason,
          };
        }
      } catch {}
    }

    // Step 2: One-Round Self-Evaluative Residual Search (Seek + WebFilter + TutorLLM/CPF KT Round-2 escalation)
    // Free-tier optimization: skip paid Round-2 residual queries on daily CA runs when Round-1 + always-on RSS already met the target hit count.
    let residualSearch;
    const forceKtRound2 = Boolean(qbatKtAllocation?.residualSearchBudget?.forceRound2);
    const dailyCaTargetPoolCount = wantsComprehensiveDailyCa ? 20 : 10;
    const dailyCaPoolAlreadyFilled =
      pyqPlan.isDailyCurrentAffairs && merged.hits.length >= dailyCaTargetPoolCount;
    if (
      enableResidualSearch &&
      mode !== "fast" &&
      !dailyCaPoolAlreadyFilled &&
      (saturation.saturationStatus !== "sufficient" || forceKtRound2) &&
      !signal?.aborted
    ) {
      const beforeSaturation = saturation.saturationStatus;
      const triggerReason =
        saturation.saturationStatus === "sufficient" && forceKtRound2
          ? `kt_priority:${qbatKtAllocation?.residualSearchBudget?.reason || "high_conf_or_prereq"}`
          : saturation.reason;
      const residualPlan = planResidualWebSearchQueries({
        query,
        mode,
        domains,
        hits: finalHits,
        candidates: currentCandidates,
        prefetchedPassagesByUrl,
        saturation: forceKtRound2 && saturation.saturationStatus === "sufficient"
          ? { ...saturation, saturationStatus: "refine_needed", reason: triggerReason }
          : saturation,
        executedSubQueries: allSubQueries,
        externalAnchorTerms: [
          ...(promptPrfContext?.anchorTerms || []),
          ...(ktProfile?.drillKeywords?.slice(0, 2) || []),
        ],
      });

      const ktFallbackQueries = [];
      if (forceKtRound2 && ktProfile?.matched) {
        if (ktProfile.primaryTopic?.confusablePair) {
          const cq = `${query} ${ktProfile.primaryTopic.confusablePair} trap`.replace(/\s+/g, " ").trim();
          if (!allSubQueries.some(s => s.toLowerCase() === cq.toLowerCase())) ktFallbackQueries.push(cq);
        }
        if (ktProfile.triggeredByPrereqs?.length && ktState) {
          const preNode = ktState.byTopicKey[ktProfile.triggeredByPrereqs[0]];
          if (preNode) {
            const pq = `SBI PO ${preNode.topic} prerequisite rule ${ktProfile.primaryTopic?.topic || ""}`.replace(/\s+/g, " ").trim();
            if (!allSubQueries.some(s => s.toLowerCase() === pq.toLowerCase())) ktFallbackQueries.push(pq);
          }
        }
      }
      const r2Queries = (residualPlan.shouldSearch && residualPlan.subQueries.length > 0
        ? [...residualPlan.subQueries, ...ktFallbackQueries]
        : ktFallbackQueries
      ).slice(0, forceKtRound2 ? Math.max(2, qbatKtAllocation?.residualSearchBudget?.extraSubQueries || 2) : 2);

      if (r2Queries.length > 0) {
        const settledR2 = await Promise.allSettled(
          r2Queries.map((subQ, idx) =>
            runSingleSubQuery({
              subQuery: subQ,
              recencyDays: effectiveRecencyDays,
              mode,
              domains,
              excludeDomains: pyqExcludeDomains,
              targetDateIso: pyqPlan.targetDateIso || "",
              exaDateBufferDays: pyqPlan.isDailyCurrentAffairs ? 2 : 0,
              combineSerpProviders: false,
              preferredSerpProvider: useComplementaryRouting ? (idx % 2 === 0 ? "tavily" : "exa") : "",
              tavilyDepth: dailyCaTavilyDepth,
              tavilyIncludeAnswer: dailyCaTavilyAnswer,
              serpLimit: dailyCaSerpLimit,
              skipGemini: pyqPlan.isDailyCurrentAffairs || hasProvidedHeadlines,
              useNewsTopic: pyqPlan.isDailyCurrentAffairs || hasProvidedHeadlines,
              isDailyCurrentAffairs: pyqPlan.isDailyCurrentAffairs && !hasProvidedHeadlines,
              hasProvidedHeadlines,
              isPyqGrounded: pyqPlan.isPyqGrounded,
              isBroadDailyDigest: isBroadDailyCaDigest,
              callMeter,
              tavilyApiKeyOverride,
              exaApiKeyOverride,
              signal,
            })
          )
        );
        const r2SubResults = settledR2.map((item, idx) => {
          const base = item.status === "fulfilled"
            ? item.value
            : {
                subQuery: r2Queries[idx],
                ok: false,
                backend: "none",
                answerSummary: "",
                hits: [],
                error: String(item.reason?.message || item.reason || "Residual sub-query failed"),
              };
          if (!pyqPlan.isPyqGrounded || !Array.isArray(base?.hits)) return base;
          return {
            ...base,
            hits: base.hits.filter(h =>
              !isPyqDailyCaNoisyHit(h, {
                domains,
                targetIsoDate: pyqPlan.isDailyCurrentAffairs && !hasProvidedHeadlines ? pyqPlan.targetDateIso : "",
                isDailyCurrentAffairs: pyqPlan.isDailyCurrentAffairs && !hasProvidedHeadlines,
              })
            ),
          };
        });
        for (const rq of r2Queries) {
          if (!allSubQueries.includes(rq)) allSubQueries.push(rq);
        }

        const prevCanonSet = new Set(
          merged.hits.map(h => canonicalizeWebSearchUrl(h.url) || h.url).filter(Boolean)
        );

        allSubResults = [...allSubResults, ...r2SubResults];
        const combinedRaw = mergeParallelSearchResults(allSubResults, {
          domains,
          limit: hasProvidedHeadlines ? 100 : wantsComprehensiveDailyCa ? 48 : mode === "deep" ? 16 : 12,
        });
        const safeCombined = filterSafePublicWebHits(combinedRaw.hits, { allowLoopbackForTest });
        totalBlockedUrlsCount = Math.max(totalBlockedUrlsCount, safeCombined.blockedUrls.length);

        const combinedFilteredHits = safeCombined.hits
          .filter(h => {
            const canon = canonicalizeWebSearchUrl(h.url) || h.url;
            if (droppedCanonUrls.has(canon)) return false;
            if (
              pyqPlan.isPyqGrounded &&
              isPyqDailyCaNoisyHit(h, {
                domains,
                targetIsoDate: pyqPlan.isDailyCurrentAffairs && !hasProvidedHeadlines ? pyqPlan.targetDateIso : "",
                isDailyCurrentAffairs: pyqPlan.isDailyCurrentAffairs && !hasProvidedHeadlines,
              })
            ) {
              return false;
            }
            return true;
          })
          .map(h => {
            const canon = canonicalizeWebSearchUrl(h.url) || h.url;
            const v = llmVerifiedByCanon.get(canon);
            return v ? { ...h, ...v } : h;
          });

        const excludedSet = new Set(
          (residualPlan.excludedDomains || [])
            .map(d => String(d || "").toLowerCase().replace(/^www\./, ""))
            .filter(Boolean)
        );
        let postWebFilterHits = combinedFilteredHits;
        if (excludedSet.size > 0) {
          const withoutExcluded = combinedFilteredHits.filter(h => {
            const dom = String(h?.domain || extractDomainFromUrl(h?.url || "") || "").toLowerCase().replace(/^www\./, "");
            return !dom || !excludedSet.has(dom);
          });
          if (withoutExcluded.length > 0) {
            postWebFilterHits = withoutExcluded;
          }
        }

        const newlyDiscoveredHits = postWebFilterHits.filter(h => {
          const canon = canonicalizeWebSearchUrl(h.url) || h.url;
          return Boolean(canon && !prevCanonSet.has(canon));
        });

        if (
          enableSpeculativePrefetch &&
          plan.prefetchTargetCount > 0 &&
          newlyDiscoveredHits.length > 0 &&
          !signal?.aborted
        ) {
          const r2PrefTargets = [];
          for (const h of newlyDiscoveredHits) {
            const check = validatePublicWebUrl(h.url, { allowLoopbackForTest });
            if (!check.ok) continue;
            r2PrefTargets.push(h);
            if (r2PrefTargets.length >= 2) break;
          }
          if (r2PrefTargets.length > 0) {
            const r2Ctrl = new AbortController();
            const timer = setTimeout(() => r2Ctrl.abort(new Error("Residual prefetch budget timeout")), 3500);
            const onParentAbort = () => r2Ctrl.abort(signal?.reason || new Error("Aborted"));
            if (signal) signal.addEventListener("abort", onParentAbort, { once: true });

            try {
              const settledPref2 = await Promise.allSettled(
                r2PrefTargets.map(t =>
                  executeReadPassage(
                    { url: t.url, focusQuery: query, maxChars: 12_000 },
                    { signal: r2Ctrl.signal, skipLateInteraction: true, internalFullCapture: true }
                  )
                )
              );
              settledPref2.forEach((pRes, idx) => {
                if (pRes.status !== "fulfilled" || pRes.value?.isError) return;
                const sc = pRes.value?.structuredContent;
                const rawFull = String(pRes.value?._fullMarkdown || sc?.passageText || "").trim();
                if (!rawFull) return;
                const targetHit = r2PrefTargets[idx];
                const canonTarget = canonicalizeWebSearchUrl(targetHit.url) || targetHit.url;
                const entry = {
                  title: sc?.title || targetHit.title,
                  passageText: rawFull,
                  publishedAt: targetHit.publishedAt || "",
                };
                prefetchedPassagesByUrl.set(targetHit.url, entry);
                prefetchedPassagesByUrl.set(canonTarget, entry);
                const pPrf = pRes.value?._prfFeatures || sc?.prfFeatures || null;
                if (pPrf) {
                  prfByUrl.set(targetHit.url, pPrf);
                  prfByUrl.set(canonTarget, pPrf);
                }
                if (!prefetchedUrls.includes(targetHit.url)) prefetchedUrls.push(targetHit.url);
              });
            } finally {
              clearTimeout(timer);
              if (signal) signal.removeEventListener("abort", onParentAbort);
            }
          }
        }

        if (typeof embedTextsImpl === "function" && newlyDiscoveredHits.length > 0 && !signal?.aborted) {
          const decomp2 = decomposeQueryClausesDetailed(query, { maxClauses: 3 });
          const qClauses2 = decomp2.clauses?.length ? decomp2.clauses : [query];
          if (!clauseWeights) clauseWeights = decomp2.weights;
          const needQVecs = queryVecs.length === 0;
          const textTargets2 = needQVecs ? [...qClauses2] : [];
          const chunkMappings2 = [];
          const snippetMappings2 = [];

          for (const h of newlyDiscoveredHits.slice(0, 6)) {
            const canon = canonicalizeWebSearchUrl(h.url) || h.url;
            const pref = prefetchedPassagesByUrl.get(h.url) || prefetchedPassagesByUrl.get(canon) || null;
            const rawPassage = String(pref?.passageText || "").trim();
            if (rawPassage && !chunkVecsByUrl.has(canon)) {
              const blocks = chunkWebMarkdownBlocks(rawPassage, {
                title: pref?.title || h.title,
                url: h.url,
                maxBlocks: 12,
                targetChunkChars: 560,
              });
              for (const blk of blocks.slice(0, 4)) {
                if (textTargets2.length >= 16) break;
                chunkMappings2.push({ url: h.url, canon, chunkId: blk.chunkId, idx: textTargets2.length });
                textTargets2.push(blk.text);
              }
            } else if (!docVecsByUrl.has(canon) && textTargets2.length < 16) {
              const snipText = `${h.title || ""}\n${h.snippet || ""}`.trim();
              if (snipText) {
                snippetMappings2.push({ url: h.url, canon, idx: textTargets2.length });
                textTargets2.push(snipText);
              }
            }
          }

          if (textTargets2.length > (needQVecs ? qClauses2.length : 0)) {
            const vecs2 = await batchEmbedTexts(textTargets2, { maxPerBatch: 6, timeoutMs: 1500, signal });
            if (needQVecs) {
              const qv = vecs2.slice(0, qClauses2.length);
              if (qv.every(v => Array.isArray(v) && v.length > 0)) {
                queryVecs = qv;
              }
            }
            if (queryVecs.length > 0) {
              for (const cm of chunkMappings2) {
                const vec = vecs2[cm.idx];
                if (!Array.isArray(vec) || !vec.length) continue;
                let m = chunkVecsByUrl.get(cm.url);
                if (!m) {
                  m = new Map();
                  chunkVecsByUrl.set(cm.url, m);
                  chunkVecsByUrl.set(cm.canon, m);
                }
                m.set(cm.chunkId, vec);
              }
              for (const sm of snippetMappings2) {
                const vec = vecs2[sm.idx];
                if (!Array.isArray(vec) || !vec.length) continue;
                docVecsByUrl.set(sm.url, [vec]);
                docVecsByUrl.set(sm.canon, [vec]);
              }
            }
          }
        }

        if (postWebFilterHits.length > 0) {
          const reranked2 = rerankAndPruneWebHits({
            query,
            hits: postWebFilterHits,
            prefetchedPassagesByUrl,
            temporalPolicy,
            queryVecs,
            clauseWeights,
            docVecsByUrl,
            chunkVecsByUrl,
            ...curriculumFilterArgs,
            knowledgeTracing: ktProfile?.matched ? ktProfile : ktState,
            maxHits: pyqTargetMaxHits,
            nowMs: nowFn(),
          });
          finalHits = reranked2.hits;
          currentCandidates = reranked2.candidates;
          currentEvidencePruning = reranked2.evidencePruning;
          if (reranked2.knowledgeTracing) currentKtSummary = reranked2.knowledgeTracing;
          saturation = assessWebSearchSaturation(currentCandidates, {
            query,
            filterApplied: ambiguityFilterSummary.executed,
            droppedCount: ambiguityFilterSummary.droppedCount,
          });
          if (combinedRaw.answerSummary && !merged.answerSummary.includes(combinedRaw.answerSummary)) {
            merged.answerSummary = combinedRaw.answerSummary;
          }
          if (merged.backend === "none" && combinedRaw.backend !== "none") {
            merged.backend = combinedRaw.backend;
          }
          for (const w of combinedRaw.warnings || []) {
            if (w && !merged.warnings.includes(w)) merged.warnings.push(w);
          }
        }

        residualSearch = {
          executed: true,
          rounds: 1,
          triggerReason,
          residualQueries: r2Queries,
          missingClauses: residualPlan.missingClauses,
          missingEntities: residualPlan.missingEntities,
          anchorTerms: residualPlan.anchorTerms,
          excludedDomains: residualPlan.excludedDomains,
          siteHints: residualPlan.siteHints,
          newHitsAdded: newlyDiscoveredHits.length,
          beforeSaturation,
          afterSaturation: saturation.saturationStatus,
        };
      }
    }

    if ((pyqPlan.isDailyCurrentAffairs || hasProvidedHeadlines) && Array.isArray(finalHits) && finalHits.length > 0) {
      const candidateMetaByUrl = new Map();
      for (const c of Array.isArray(currentCandidates) ? currentCandidates : []) {
        const u = String(c?.hit?.canonicalUrl || c?.hit?.url || "");
        if (u) candidateMetaByUrl.set(u, c);
      }
      const candidateHitPool = hasProvidedHeadlines
        ? merged.hits
            .filter(h => Boolean(h?.url))
            .map(h => {
              const c = candidateMetaByUrl.get(String(h?.canonicalUrl || h?.url || ""));
              return {
                ...h,
                ...(c?.rrf !== undefined ? { rrfScore: Number(c.rrf) } : {}),
                ...(c?.quoteSpan ? { quoteSpan: c.quoteSpan } : {}),
                ...(c?.prefetched ? { prefetched: true } : {}),
                ...(c?.llmVerified ? { llmVerified: true } : {}),
                ...(c?.debiasedConsensus ? { debiasedConsensus: true } : {}),
              };
            })
        : wantsComprehensiveDailyCa && Array.isArray(currentCandidates) && currentCandidates.length > finalHits.length
          ? currentCandidates
              .filter(c => Boolean(c?.hit?.url))
              .map(c => ({
                ...c.hit,
                ...(c.rrf !== undefined ? { rrfScore: Number(c.rrf) } : {}),
                ...(c.quoteSpan ? { quoteSpan: c.quoteSpan } : {}),
                ...(c.prefetched ? { prefetched: true } : {}),
                ...(c.llmVerified ? { llmVerified: true } : {}),
                ...(c.debiasedConsensus ? { debiasedConsensus: true } : {}),
              }))
          : finalHits;
      const diversifiedHits = filterAndDiversifyPyqDailyCaHits(candidateHitPool, pyqPlan, {
        domains,
        maxHits: hasProvidedHeadlines
          ? pyqTargetMaxHits
          : wantsComprehensiveDailyCa
            ? 20
            : Math.min(20, Math.max(finalHits.length, 8)),
        targetIsoDate: hasProvidedHeadlines ? "" : pyqPlan.targetDateIso,
        prefetchedPassagesByUrl,
      });
      if (diversifiedHits.length > 0) {
        finalHits = assignWebCiteKeys(diversifiedHits);
      }
    }

    // Step 7: Cross-Source Contradiction Detection + Bi-Temporal Supersession + EraRAG/DeltaMem Delta Write-Back
    const conflicts = detectWebSourceContradictions(finalHits, prefetchedPassagesByUrl, query);
    const temporalConflicts = conflicts.filter(c => c?.supersessionEdge?.isTemporalSupersession);
    let supersessions = null;
    let cacheInvalidation = null;
    if (temporalConflicts.length > 0) {
      supersessions = await maybeRecordBiTemporalSupersessions({
        conflictEdges: temporalConflicts,
        reason: `web_search_realtime:${merged.backend || "web"}`,
      });
      if (supersessions && Array.isArray(supersessions.edges) && supersessions.edges.length > 0) {
        const olderOnlyUrls = Array.from(
          new Set(
            supersessions.edges.map(e => String(e?.older_url || "").trim()).filter(Boolean)
          )
        );
        const newerUrls = Array.from(
          new Set(
            supersessions.edges.map(e => String(e?.newer_url || "").trim()).filter(Boolean)
          )
        );
        cacheInvalidation = invalidateCachesForSupersession({
          urls: olderOnlyUrls.length ? olderOnlyUrls : supersessions.invalidatedUrls || [],
          excludePassageUrls: newerUrls,
          factKeys: supersessions.invalidatedFactKeys || [],
          topicTerms: supersessions.invalidatedTopicTerms || [],
        });
      }
    }
    const searchVecMap = new Map(docVecsByUrl);
    for (const [u, chunkMap] of chunkVecsByUrl.entries()) {
      if (searchVecMap.has(u) || !(chunkMap instanceof Map) || chunkMap.size === 0) continue;
      const firstVec = chunkMap.values().next().value;
      if (firstVec && firstVec.length > 0) searchVecMap.set(u, [firstVec]);
    }
    const kbIndexDelta =
      typeof ingestBankingHitsImpl === "function"
        ? maybeIngestBankingHits({
            hits: finalHits,
            query,
            reason: `web_search_realtime:${merged.backend || "web"}`,
          })
        : await maybePromoteVerifiedPassages({
            verdicts: [],
            hits: finalHits,
            passageMap: prefetchedPassagesByUrl,
            precomputedVecsByUrl: searchVecMap,
            conflicts,
            query,
            backend: merged.backend || "web",
            reason: `web_search_realtime:${merged.backend || "web"}`,
            allowOfficialAuthorityPrefetch: true,
            signal,
          });
    const upsertedCount = Number(kbIndexDelta?.upserts ?? kbIndexDelta?.promotedCount ?? 0);
    const finalWarnings =
      kbIndexDelta && upsertedCount > 0
        ? [
            ...(merged.warnings || []),
            `Indexed ${upsertedCount} authoritative banking hit(s) into MVCC live KB shard (epoch ${kbIndexDelta.epoch}, total ${kbIndexDelta.totalIndexed}${kbIndexDelta.withMuveraFdeCount ? `, FDE:${kbIndexDelta.withMuveraFdeCount}` : ""}${kbIndexDelta.consolidated ? `, consolidated v${kbIndexDelta.slabVersion || 1}` : ""}).`,
          ]
        : merged.warnings;

    const ktResultSummary =
      ktProfile?.matched
        ? {
            ...(currentKtSummary || {
              matched: true,
              primaryTopic: ktProfile.primaryTopic?.topic || "",
              recommendedMode: ktProfile.recommendedMode,
              boostedHitsCount: 0,
              maxBoostFactor: 1.0,
              hasHighConfMistake: ktProfile.hasHighConfMistake,
              prerequisitePenalty: ktProfile.prerequisitePenalty,
              triggeredByPrereqs: ktProfile.triggeredByPrereqs,
              reason: ktProfile.reason,
            }),
            qbatEscalated: ktEscalatedToDeep,
          }
        : currentKtSummary;

    const out = formatRealtimeSearchMcpResult({
      query,
      mode,
      scope: effectiveScope,
      scopeReason: scopeResolution.reason,
      recencyDays: effectiveRecencyDays,
      domains,
      backend: merged.backend,
      answerSummary: merged.answerSummary,
      hits: finalHits,
      localHits,
      warnings: finalWarnings,
      subQueries: allSubQueries,
      prefetchedUrls,
      conflicts,
      saturationStatus: saturation.saturationStatus,
      saturationReason: saturation.reason,
      ambiguityFilter: ambiguityFilterSummary,
      residualSearch,
      promptPrfContext,
      kbPrfContext,
      prfByUrl,
      temporalPolicy,
      evidencePruning: currentEvidencePruning,
      curriculumGate: scopeResolution.curriculumGate,
      knowledgeTracing: ktResultSummary,
      allowLoopbackForTest,
      blockedUrlsCount: totalBlockedUrlsCount,
    });
    if (pyqPlan.isPyqGrounded && out?.structuredContent) {
      if (Array.isArray(out.structuredContent.hits) && out.structuredContent.hits.length > 0) {
        out.structuredContent.hits = annotateHitsWithPyqBlueprint(
          out.structuredContent.hits,
          pyqPlan,
          prefetchedPassagesByUrl
        );
      }
      const headlineMatches = hasProvidedHeadlines
        ? matchHitsToProvidedHeadlines(pyqPlan.providedHeadlines, out.structuredContent.hits || [])
        : [];
      const pyqCoverage =
        pyqPlan.isDailyCurrentAffairs || hasProvidedHeadlines
          ? buildPyqDailyCaCoverageReport(out.structuredContent.hits || [])
          : null;
      out.structuredContent.pyqCurrentAffairs = {
        isDailyCurrentAffairs: pyqPlan.isDailyCurrentAffairs,
        ...(hasProvidedHeadlines ? { providedHeadlines: pyqPlan.providedHeadlines, headlineMatches } : {}),
        reason: pyqPlan.reason,
        recommendedRecencyDays: pyqPlan.recommendedRecencyDays,
        recommendedScope: pyqPlan.recommendedScope,
        matchedChapters: pyqPlan.matchedChapters.map(m => ({
          id: m.chapter.id,
          title: m.chapter.title,
          questionCount: m.chapter.questionCount,
          patternFile: `distilled/kb/${m.chapter.patternFile}`,
          archetypes: m.chapter.archetypes,
          examinerTraps: m.chapter.examinerTraps,
          preferredDomains: m.chapter.preferredDomains,
          matchedTerms: m.matchedTerms,
        })),
        recommendedFeeds: pyqPlan.recommendedFeeds,
        trapChecklist: pyqPlan.trapChecklist,
        ...(pyqCoverage ? { coverage: pyqCoverage } : {}),
        optimization: {
          cacheKeyMode: isBroadDailyCaDigest ? "canonical_date" : "exact_query",
          cacheTtlMs: searchCacheTtlMs,
          tavilyDepth: dailyCaTavilyDepth || (mode === "deep" ? "advanced" : "basic"),
          exaNumResults: dailyCaSerpLimit || (mode === "deep" ? 20 : mode === "fast" ? 5 : 8),
          providerRouting: useComplementaryRouting ? "complementary_split" : "single_or_failover",
          subQueriesExecuted: allSubQueries.length,
          authorityFeedsUsed: Array.isArray(authorityFeedResults) ? authorityFeedResults.length : 0,
          residualSkippedReason: dailyCaPoolAlreadyFilled ? "daily_ca_pool_saturated" : "",
          costMeter: callMeter,
        },
      };
      if ((pyqPlan.isDailyCurrentAffairs || hasProvidedHeadlines) && Array.isArray(out.content) && out.content[0]?.type === "text") {
        const pyqSection = formatPyqCurrentAffairsSection(
          pyqPlan,
          out.structuredContent.hits || [],
          pyqCoverage
        );
        if (pyqSection) {
          out.content[0].text = `${out.content[0].text}\n\n${pyqSection}`;
        }
      }
    }
    if (out?.structuredContent) {
      out.structuredContent.costMeter = callMeter;
    }
    if (kbIndexDelta && out?.structuredContent) {
      out.structuredContent.kbIndexDelta = kbIndexDelta;
    }
    if (supersessions && out?.structuredContent) {
      out.structuredContent.supersessions = supersessions;
    }
    if (cacheInvalidation && out?.structuredContent) {
      out.structuredContent.cacheInvalidation = cacheInvalidation;
    }
    if (qbatKtAllocation && out?.structuredContent) {
      out.structuredContent.qbat = qbatKtAllocation;
    }

    if (enableCache) {
      searchCache.set(searchCacheKey, out, searchCacheTtlMs);
    }
    return out;
  }


  const {
    executeVerifyClaims,
    executeWatchDelta,
  } = createWebSearchVerifyWatch({
    allowLoopbackForTest,
    enableCache,
    enableKnowledgeTracing,
    nowFn,
    passageCache,
    resolveKnowledgeTracingState,
    invalidateCachesForSupersession,
    maybeRecordBiTemporalSupersessions,
    maybePromoteVerifiedPassages,
    maybeIngestBankingHits,
    resolveKeys,
    runGeminiGroundedSearch,
    runGeminiFilterPass,
    runSerpFallback,
    executeReadPassage,
    getExecuteRealtimeSearch: () => executeRealtimeSearch,
    applyKbShardDeltaImpl,
    consolidateKbDeltasImpl,
    batchEmbedTexts,
    enableAutoConsolidate,
    enableAutoIndexBanking,
    workspaceId,
    rootDir,
    resolveAiClient,
    resolveOrderedEntries,
    getCooldownTracker,
  });

  async function executeTool(toolName, rawArgs = {}, execOpts = {}) {
    const signal = execOpts?.signal || null;
    const bypassCache = Boolean(execOpts?.bypassCache || rawArgs?.bypassCache);
    const tavilyApiKey = String(execOpts?.tavilyApiKey || "").trim();
    const exaApiKey = String(execOpts?.exaApiKey || "").trim();
    if (toolName === "web_search_realtime") {
      return await executeRealtimeSearch(rawArgs, { signal, bypassCache, tavilyApiKey, exaApiKey });
    }
    if (toolName === "web_read_passage") {
      return await executeReadPassage(rawArgs, { signal, bypassCache });
    }
    if (toolName === "web_verify_claims") {
      return await executeVerifyClaims(rawArgs, { signal });
    }
    if (toolName === "web_watch_delta") {
      return await executeWatchDelta(rawArgs, { signal });
    }
    return { isError: true, content: [{ type: "text", text: `Unknown Real-Time Web Search tool: ${toolName}` }] };
  }

  function readResource(uri) {
    if (uri !== WEB_SEARCH_STATUS_RESOURCE_URI) {
      return { contents: [] };
    }
    const geminiConfigured = resolveKeys().length > 0;
    const tavilyConfigured = Boolean(String(env?.TAVILY_API_KEY || "").trim());
    const exaConfigured = Boolean(String(env?.EXA_API_KEY || "").trim());
    const braveConfigured = Boolean(String(env?.BRAVE_SEARCH_API_KEY || "").trim());
    const searxngConfigured = Boolean(String(env?.SEARXNG_URL || "").trim());
    const shadowStats = shadowRouteGraph?.getStats?.(workspaceId) || { total: 0 };
    const browserReady = detectBrowserCapabilityImpl().browserRunner === "playwright";
    const statusObj = {
      connectorId: BUILTIN_WEB_SEARCH_CONNECTOR_ID,
      connectorName: BUILTIN_WEB_SEARCH_CONNECTOR_NAME,
      streamableHttpEndpoint: BUILTIN_WEB_SEARCH_ENDPOINT_PATH,
      searchModel: SEARCH_MODEL,
      backends: {
        geminiGrounding: geminiConfigured,
        tavilyFallback: tavilyConfigured,
        exaFallback: exaConfigured,
        dualSerpFusion: Boolean(tavilyConfigured && exaConfigured),
        braveFallback: braveConfigured,
        searxngFallback: searxngConfigured,
        publicZeroKeyFallback: Boolean(enablePublicFallback),
        bankingAuthorityFeeds: Boolean(enablePublicFallback),
        alwaysOnAuthorityFeeds: Boolean(enableAuthorityFeedsInLiveSearch),
      },
      pipelineCapabilities: {
        kbAwarePrfExpansion: Boolean(enableKbHybrid),
        hybridLocalWebRrfFusion: Boolean(enableKbHybrid),
        parallelClauseFanOut: true,
        residualSearchRound2: Boolean(enableResidualSearch),
        speculativeDomainPrefetch: enableSpeculativePrefetch,
        shadowApiFirst: true,
        chromiumSpaFallback: enableBrowserFallback && browserReady,
        temporalFreshnessRouting: true,
        asteriaStaticityCache: enableCache,
        promptPrfFeatureCache: enableCache,
        liragEvidenceChains: true,
        hybridBm25fRrfRerank: true,
        ephemeralHybridChunkRerank: true,
        exitProvenceSentencePruning: true,
        ragBoostPrefixOrder: true,
        authGrAuthorityScoring: true,
        lateInteractionChamfer: typeof embedTextsImpl === "function",
        ambiguityDualOrderFilter: enableAmbiguityFilter,
        crossSourceContradictionRadar: true,
        preAttributedEvidenceSpans: true,
        verbatimSpanEntailment: true,
        semanticCiteClaimAudit: true,
        mcpshieldPromptInjectionGuard: true,
        fidesTypedPayloadIsolation: true,
        incrementalBankingMvccIndex: Boolean(enableAutoIndexBanking),
        verifiedWebPromotionDeltaMem: Boolean(enableAutoIndexBanking),
        eraRagHyperplaneLshDelta: Boolean(enableAutoIndexBanking),
        autoConsolidateDeltaShards: Boolean(enableAutoConsolidate),
        muveraFdeDeltaProjection: true,
        ladRagLayoutGraph: true,
        lingDtCrossPageTables: true,
        pdfCircularTableExtraction: true,
        colPaliPagePatchIndex: true,
        biTemporalFactVersioning: true,
        deterministicStaleFactSupersession: true,
        watchDeltaCacheInvalidation: true,
        hippoRagPprExpansion: true,
        promptPrfBipartitePpr: true,
        misEduDualHypergraph: true,
        mirageMisconceptionLinks: true,
        knowledgeTracingRerank: Boolean(enableKnowledgeTracing),
        cpfPrerequisiteDecay: Boolean(enableKnowledgeTracing),
        karlRetentionScheduling: Boolean(enableKnowledgeTracing),
        careKtEvidencePriority: Boolean(enableKnowledgeTracing),
        qbatKtBudgetEscalation: Boolean(enableKnowledgeTracing),
        pyqCompendiumCurrentAffairs: true,
      },
      liveBankingIndex: (() => {
        try {
          const catPath = path.resolve(rootDir || process.cwd(), "_ai_bundles", "idx", "catalog.json");
          if (!fs.existsSync(catPath)) return null;
          return getServerLiveBankingIndexMeta(rootDir || process.cwd());
        } catch {
          return null;
        }
      })(),
      cacheStats: {
        search: searchCache.getStats(),
        passages: passageCache.getStats(),
      },
      discoveryCache: {
        toolsListTtlMs: WEB_SEARCH_TOOLS_LIST_TTL_MS,
        resourcesListTtlMs: WEB_SEARCH_RESOURCES_LIST_TTL_MS,
      },
      toolDescriptionAudit2602: REALTIME_WEB_SEARCH_TOOLS.every(
        t => auditToolSchemaQuality2602(t, REALTIME_WEB_SEARCH_TOOLS).passed
      ),
      ssrfProtection: "strict_public_ipv4_ipv6_dns_rebinding_guard",
      untrustedExternalQuarantine: true,
      shadowApiRoutesCached: Number(shadowStats.total ?? shadowStats.totalRoutes ?? 0),
      tools: REALTIME_WEB_SEARCH_TOOLS.map(t => t.name),
      checkedAt: new Date(nowFn()).toISOString(),
    };
    return {
      contents: [
        {
          uri: WEB_SEARCH_STATUS_RESOURCE_URI,
          mimeType: "application/json",
          text: JSON.stringify(statusObj, null, 2),
        },
      ],
    };
  }

  return {
    executeTool,
    readResource,
    listTools: () => buildRealtimeWebSearchToolsListResult({ tools: REALTIME_WEB_SEARCH_TOOLS }),
    listResources: () => buildRealtimeWebSearchResourcesListResult({ resources: REALTIME_WEB_SEARCH_RESOURCES }),
    tools: REALTIME_WEB_SEARCH_TOOLS,
    resources: REALTIME_WEB_SEARCH_RESOURCES,
  };
}

