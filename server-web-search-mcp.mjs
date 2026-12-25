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
  shouldConsolidateWebDeltas,
  stripSearchOperatorsForPublicApis,
} from "./web/lib/web-search-mcp-core.mjs";

const SEARCH_MODEL = "gemini-4-hydrogen";

const PDF_MAX_COMPRESSED_STREAM_BYTES = 2 * 1024 * 1024;
const PDF_MAX_DECOMPRESSED_STREAM_BYTES = 2 * 1024 * 1024;

function safePdfInflate(compressedBytes) {
  if (!compressedBytes || !compressedBytes.length) return null;
  if (compressedBytes.length > PDF_MAX_COMPRESSED_STREAM_BYTES) return null;
  try {
    return zlib.inflateSync(compressedBytes, { maxOutputLength: PDF_MAX_DECOMPRESSED_STREAM_BYTES });
  } catch {
    try {
      return zlib.inflateRawSync(compressedBytes, { maxOutputLength: PDF_MAX_DECOMPRESSED_STREAM_BYTES });
    } catch {
      return null;
    }
  }
}

function buildDefaultOrderedKeyEntries(keys = []) {
  return (Array.isArray(keys) ? keys : [])
    .map((apiKey, idx) => ({ idx, apiKey: String(apiKey || "").trim() }))
    .filter(e => e.apiKey);
}

function buildDefaultAiClient({ apiKey = "", useVertex = false } = {}) {
  const cleanKey = String(apiKey || "").trim();
  if (!cleanKey) return null;
  const opts = {
    apiKey: cleanKey,
    httpOptions: { headers: { "User-Agent": "aistudio-build" } },
  };
  if (useVertex && isVertexExpressKey(cleanKey)) {
    opts.vertexai = true;
  }
  return new GoogleGenAI(opts);
}

function parseJsonObjectFromText(raw = "") {
  const text = String(raw || "").trim();
  if (!text) return null;
  const fenced = text.match(/```(?:json)?\s*([\s\S]*?)```/i);
  const candidate = fenced ? fenced[1].trim() : text;
  const firstBrace = candidate.indexOf("{");
  const lastBrace = candidate.lastIndexOf("}");
  if (firstBrace === -1 || lastBrace <= firstBrace) return null;
  try {
    return JSON.parse(candidate.slice(firstBrace, lastBrace + 1));
  } catch {
    return null;
  }
}

function createTimedLruCache({ maxEntries = 120, nowFn = () => Date.now() } = {}) {
  const store = new Map();
  let hits = 0;
  let misses = 0;
  let invalidations = 0;

  const get = key => {
    const entry = store.get(key);
    if (!entry) {
      misses += 1;
      return null;
    }
    if (nowFn() >= entry.expiresAtMs) {
      store.delete(key);
      misses += 1;
      return null;
    }
    store.delete(key);
    store.set(key, entry);
    hits += 1;
    return entry.value;
  };

  const set = (key, value, ttlMs) => {
    const ttl = Math.max(1000, Number(ttlMs) || 60_000);
    if (store.has(key)) {
      store.delete(key);
    } else if (store.size >= maxEntries) {
      const oldest = store.keys().next().value;
      if (oldest !== undefined) store.delete(oldest);
    }
    const nowMs = nowFn();
    store.set(key, {
      value,
      cachedAtMs: nowMs,
      expiresAtMs: nowMs + ttl,
    });
  };

  const del = key => {
    if (store.delete(key)) {
      invalidations += 1;
      return true;
    }
    return false;
  };

  const invalidate = predicate => {
    if (typeof predicate !== "function") return 0;
    let removed = 0;
    for (const [key, entry] of Array.from(store.entries())) {
      if (predicate(key, entry.value)) {
        store.delete(key);
        removed += 1;
      }
    }
    invalidations += removed;
    return removed;
  };

  const clear = () => {
    const removed = store.size;
    store.clear();
    invalidations += removed;
    return removed;
  };

  const listValues = () => {
    const nowMs = nowFn();
    const out = [];
    for (const [key, entry] of store.entries()) {
      if (nowMs >= entry.expiresAtMs) {
        store.delete(key);
        continue;
      }
      out.push(entry.value);
    }
    return out;
  };

  const getStats = () => ({ size: store.size, hits, misses, invalidations });

  return { get, set, delete: del, invalidate, clear, listValues, getStats };
}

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
  let cachedDiskCatalog = undefined;

  async function resolveKbCatalog() {
    if (typeof loadKbCatalogImpl === "function") {
      try {
        return await loadKbCatalogImpl({ rootDir, workspaceId });
      } catch {
        return null;
      }
    }
    if (cachedDiskCatalog !== undefined) return cachedDiskCatalog;
    try {
      const catPath = path.resolve(rootDir || process.cwd(), "_ai_bundles", "idx", "catalog.json");
      if (!fs.existsSync(catPath)) {
        cachedDiskCatalog = null;
        return null;
      }
      const raw = fs.readFileSync(catPath, "utf8");
      cachedDiskCatalog = JSON.parse(raw);
      return cachedDiskCatalog;
    } catch {
      cachedDiskCatalog = null;
      return null;
    }
  }

  let cachedKtMeta = null;
  function resolveKnowledgeTracingState() {
    if (!enableKnowledgeTracing) return null;
    if (knowledgeTracingState && typeof knowledgeTracingState === "object") {
      return knowledgeTracingState;
    }
    const nowMs = nowFn();
    if (knowledgeTracingRadarMarkdown && typeof knowledgeTracingRadarMarkdown === "string") {
      if (cachedKtMeta && cachedKtMeta.source === "inline" && cachedKtMeta.raw === knowledgeTracingRadarMarkdown) {
        return cachedKtMeta.state;
      }
      const state = buildKnowledgeTracingState({
        radarMarkdown: knowledgeTracingRadarMarkdown,
        nowMs,
      });
      cachedKtMeta = { source: "inline", raw: knowledgeTracingRadarMarkdown, state };
      return state;
    }
    try {
      const base = rootDir || process.cwd();
      const radarPath = path.resolve(base, "core", "Weak Areas & Mistake Radar.md");
      const mentorPath = path.resolve(base, "mentor-profile.md");
      const radarStat = fs.existsSync(radarPath) ? fs.statSync(radarPath) : null;
      const mentorStat = fs.existsSync(mentorPath) ? fs.statSync(mentorPath) : null;
      if (!radarStat && !mentorStat) return null;
      const sig = `${radarStat?.mtimeMs || 0}:${radarStat?.size || 0}|${mentorStat?.mtimeMs || 0}:${mentorStat?.size || 0}`;
      if (cachedKtMeta && cachedKtMeta.source === "disk" && cachedKtMeta.sig === sig) {
        return cachedKtMeta.state;
      }
      const radarMd = radarStat ? fs.readFileSync(radarPath, "utf8") : "";
      const mentorMd = mentorStat ? fs.readFileSync(mentorPath, "utf8") : "";
      const state = buildKnowledgeTracingState({
        radarMarkdown: radarMd,
        mentorMarkdown: mentorMd,
        nowMs,
      });
      cachedKtMeta = { source: "disk", sig, state };
      return state;
    } catch (err) {
      console.warn("[web-search-mcp] Failed to load KT radar state:", String(err?.message || err));
      return null;
    }
  }

  function extractConflictedUrls(conflicts = []) {
    const urls = [];
    for (const conf of Array.isArray(conflicts) ? conflicts : []) {
      for (const cl of Array.isArray(conf?.claims) ? conf.claims : []) {
        const u = String(cl?.url || cl?.docId || "").trim();
        if (u && /^https?:\/\//i.test(u) && !urls.includes(u)) urls.push(u);
      }
    }
    return urls;
  }

  let injectedDeltaState = { entriesByDocId: {}, itemsByDocId: {}, factsById: {}, pendingDeltaCount: 0, slabVersion: 0 };

  function invalidateCachesForSupersession({
    urls = [],
    excludePassageUrls = [],
    factKeys = [],
    topicTerms = [],
  } = {}) {
    const normUrls = new Set();
    for (const rawUrl of Array.isArray(urls) ? urls : []) {
      const s = String(rawUrl || "").trim();
      if (!s) continue;
      normUrls.add(s);
      const canon = canonicalizeWebSearchUrl(s);
      if (canon) normUrls.add(canon);
    }
    const excludedNorm = new Set();
    for (const rawUrl of Array.isArray(excludePassageUrls) ? excludePassageUrls : []) {
      const s = String(rawUrl || "").trim();
      if (!s) continue;
      excludedNorm.add(s);
      const canon = canonicalizeWebSearchUrl(s);
      if (canon) excludedNorm.add(canon);
    }
    const factTermGroups = (Array.isArray(factKeys) ? factKeys : [])
      .map(fk =>
        String(fk || "")
          .split(":")[0]
          .split(/[_\s]+/)
          .map(t => t.toLowerCase().trim())
          .filter(t => t.length >= 2)
      )
      .filter(g => g.length > 0);
    const cleanTerms = Array.from(
      new Set(
        [
          ...(Array.isArray(topicTerms) ? topicTerms : []),
          ...factTermGroups.flat(),
        ]
          .map(t => String(t || "").toLowerCase().trim())
          .filter(t => t.length >= 2)
      )
    );

    const passageEntriesInvalidated = passageCache.invalidate((key, val) => {
      const keyCanon = canonicalizeWebSearchUrl(key) || key;
      const valUrl = String(val?.url || val?.finalUrl || "");
      const valCanon = canonicalizeWebSearchUrl(valUrl) || valUrl;
      if (
        excludedNorm.has(key) ||
        excludedNorm.has(keyCanon) ||
        (valUrl && excludedNorm.has(valUrl)) ||
        (valCanon && excludedNorm.has(valCanon))
      ) {
        return false;
      }
      if (normUrls.has(key) || normUrls.has(keyCanon) || (valUrl && normUrls.has(valUrl)) || (valCanon && normUrls.has(valCanon))) {
        return true;
      }
      const hay = `${val?.title || ""} ${val?.passageText || ""} ${val?.fullMarkdown || ""}`.toLowerCase();
      for (const group of factTermGroups) {
        if (group.length >= 2 && group.every(t => hay.includes(t))) return true;
        if (group.length === 1 && group[0].length >= 3) {
          const esc = group[0].replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
          if (new RegExp(`\\b${esc}\\b`, "i").test(hay)) return true;
        }
      }
      if (cleanTerms.length >= 2) {
        const matched = cleanTerms.filter(t => hay.includes(t)).length;
        return matched >= Math.min(2, cleanTerms.length);
      }
      if (cleanTerms.length === 1 && cleanTerms[0].length >= 3) {
        const escaped = cleanTerms[0].replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
        return new RegExp(`\\b${escaped}\\b`, "i").test(hay);
      }
      return false;
    });

    const searchEntriesInvalidated = searchCache.invalidate((key, val) => {
      const hits = Array.isArray(val?.structuredContent?.hits) ? val.structuredContent.hits : [];
      for (const h of hits) {
        const hu = String(h?.url || "");
        const hc = canonicalizeWebSearchUrl(h?.canonicalUrl || hu) || hu;
        if ((hu && normUrls.has(hu)) || (hc && normUrls.has(hc))) return true;
      }
      if (cleanTerms.length > 0) {
        const keyLow = String(key || "").toLowerCase();
        if (cleanTerms.length === 1) return keyLow.includes(cleanTerms[0]);
        const matchedCount = cleanTerms.filter(t => keyLow.includes(t)).length;
        if (matchedCount >= Math.min(2, cleanTerms.length)) return true;
      }
      return false;
    });

    return { searchEntriesInvalidated, passageEntriesInvalidated };
  }

  async function maybeRecordBiTemporalSupersessions({
    facts = [],
    conflictEdges = [],
    reason = "bi_temporal_supersession",
  } = {}) {
    if ((!Array.isArray(facts) || !facts.length) && (!Array.isArray(conflictEdges) || !conflictEdges.length)) {
      return null;
    }
    const nowMs = nowFn();
    const nowIso = new Date(nowMs).toISOString();
    const hasCustomHook =
      typeof recordBiTemporalSupersessionsImpl === "function" ||
      typeof applyKbShardDeltaImpl === "function";
    const catPath = path.resolve(rootDir || process.cwd(), "_ai_bundles", "idx", "catalog.json");
    const hasDiskCatalog = enableKbHybrid && fs.existsSync(catPath);
    if (!hasCustomHook && !hasDiskCatalog) {
      // Still track in-memory for cache invalidation and watch-delta diffing even without a disk catalog
      const memPlan = buildBiTemporalSupersessionPlan({
        facts,
        existingFactsById: injectedDeltaState.factsById,
        conflictEdges,
        nowMs,
        nowIso,
        reason,
      });
      injectedDeltaState.factsById = memPlan.nextFactsById;
      const allFacts = Object.values(injectedDeltaState.factsById);
      return {
        ok: true,
        epoch: 0,
        persistedToMvcc: false,
        edges: memPlan.edges,
        invalidatedCount: memPlan.invalidatedFacts.length,
        invalidatedFactIds: memPlan.invalidatedFacts.map(f => f.factId),
        upsertedCount: memPlan.upsertedFacts.length,
        upsertedFactIds: memPlan.upsertedFacts.map(f => f.factId),
        invalidatedUrls: memPlan.invalidatedUrls,
        invalidatedFactKeys: memPlan.invalidatedFactKeys,
        invalidatedTopicTerms: memPlan.invalidatedTopicTerms,
        totalFacts: allFacts.length,
        currentFacts: allFacts.filter(f => f && f.is_current !== false).length,
        supersededFacts: allFacts.filter(f => f && f.is_current === false).length,
      };
    }

    try {
      if (typeof recordBiTemporalSupersessionsImpl === "function") {
        const res = await recordBiTemporalSupersessionsImpl({
          rootDir,
          workspaceId,
          facts,
          conflictEdges,
          reason,
          nowMs,
          nowIso,
        });
        if (res && typeof res === "object") {
          return res;
        }
      }
      if (typeof applyKbShardDeltaImpl === "function") {
        const plan = buildBiTemporalSupersessionPlan({
          facts,
          existingFactsById: injectedDeltaState.factsById,
          conflictEdges,
          nowMs,
          nowIso,
          reason,
        });
        const shardItems = buildBiTemporalSupersessionShardItems({ plan, nowIso });
        let appliedEpoch = 0;
        if (shardItems.length > 0) {
          const dRes = await applyKbShardDeltaImpl({
            idxPath: LIVE_BANKING_WEB_SHARD_PATH,
            shardId: LIVE_BANKING_WEB_SHARD_ID,
            upserts: shardItems,
            reason,
            updatedAtMs: nowMs,
          });
          appliedEpoch = Number(dRes?.epoch || 0);
          injectedDeltaState.pendingDeltaCount += 1;
        }
        injectedDeltaState.factsById = plan.nextFactsById;
        const allFacts = Object.values(injectedDeltaState.factsById);
        return {
          ok: true,
          epoch: appliedEpoch,
          persistedToMvcc: shardItems.length > 0,
          edges: plan.edges,
          invalidatedCount: plan.invalidatedFacts.length,
          invalidatedFactIds: plan.invalidatedFacts.map(f => f.factId),
          upsertedCount: plan.upsertedFacts.length,
          upsertedFactIds: plan.upsertedFacts.map(f => f.factId),
          invalidatedUrls: plan.invalidatedUrls,
          invalidatedFactKeys: plan.invalidatedFactKeys,
          invalidatedTopicTerms: plan.invalidatedTopicTerms,
          totalFacts: allFacts.length,
          currentFacts: allFacts.filter(f => f && f.is_current !== false).length,
          supersededFacts: allFacts.filter(f => f && f.is_current === false).length,
          shardItemsWritten: shardItems.length,
        };
      }
      return recordServerBiTemporalSupersessions(
        rootDir || process.cwd(),
        { facts, conflictEdges, reason, nowMs, nowIso },
        { nowMs, nowIso, reason }
      );
    } catch (err) {
      console.warn("[web-search-mcp] Bi-temporal supersession failed:", String(err?.message || err));
      return null;
    }
  }

  function resolveFallbackMuveraTables() {
    try {
      const catPath = path.resolve(rootDir || process.cwd(), "_ai_bundles", "idx", "catalog.json");
      if (fs.existsSync(catPath)) {
        return getServerMuveraProjectionTables(rootDir || process.cwd());
      }
    } catch (err) {
      console.warn("[web-search-mcp] MUVERA table load failed, using default:", String(err?.message || err));
    }
    return buildMuveraProjectionTables({ mrl_dim: 256, reps: 8, ksim: 4, proj: 8 });
  }

  async function maybePromoteVerifiedPassages({
    verdicts = [],
    hits = [],
    passageMap = null,
    precomputedVecsByUrl = null,
    conflicts = [],
    query = "",
    backend = "",
    reason = "web_verify_claims",
    allowOfficialAuthorityPrefetch = false,
    signal = null,
  } = {}) {
    if (!enableAutoIndexBanking || !Array.isArray(hits) || !hits.length) return null;
    const hasCustomHook =
      typeof promoteVerifiedPassagesImpl === "function" ||
      typeof applyKbShardDeltaImpl === "function";
    const catPath = path.resolve(rootDir || process.cwd(), "_ai_bundles", "idx", "catalog.json");
    const hasDiskCatalog = enableKbHybrid && fs.existsSync(catPath);
    if (!hasCustomHook && !hasDiskCatalog) return null;

    const fullTextByUrl = {};
    if (passageMap instanceof Map) {
      for (const [k, v] of passageMap.entries()) {
        const txt = String(v?.passageText || v?.fullMarkdown || "").trim();
        if (k && txt) fullTextByUrl[k] = txt;
      }
    }

    const vecsByUrl = {};
    if (precomputedVecsByUrl instanceof Map) {
      for (const [k, v] of precomputedVecsByUrl.entries()) {
        const vec = Array.isArray(v) && v.length > 0 && Array.isArray(v[0]) ? v[0] : v;
        if (k && vec && vec.length > 0) vecsByUrl[k] = vec;
      }
    }

    const nowMs = nowFn();
    const nowIso = new Date(nowMs).toISOString().slice(0, 10);
    const conflictedUrls = extractConflictedUrls(conflicts);
    const userPolicy = promotionPolicy && typeof promotionPolicy === "object" ? promotionPolicy : {};
    const callerRequiresStrictVerdict = userPolicy.requireSemanticCiteVerdict === true;
    const callerDisablesPrefetch = userPolicy.allowOfficialAuthorityPrefetch === false;
    const effectivePolicy = {
      ...userPolicy,
      ...(allowOfficialAuthorityPrefetch && !callerRequiresStrictVerdict && !callerDisablesPrefetch
        ? { requireSemanticCiteVerdict: false, allowOfficialAuthorityPrefetch: true }
        : { requireSemanticCiteVerdict: true, allowOfficialAuthorityPrefetch: false }),
    };

    // Reuse existing batchEmbedTexts ONLY for eligible hits that pass SemanticCite/AuthGR/conflict checks
    if (typeof embedTextsImpl === "function" && !signal?.aborted) {
      const preflightExisting = {};
      if (typeof promoteVerifiedPassagesImpl !== "function") {
        for (const [docId, entry] of Object.entries(injectedDeltaState.entriesByDocId || {})) {
          if (entry?.hasEmbedding) {
            preflightExisting[docId] = entry;
          }
        }
      }
      const preflightPlan = planVerifiedWebPassagePromotion({
        verdicts,
        hits,
        fullTextByUrl,
        conflictedUrls,
        existingEntriesByDocId: preflightExisting,
        query,
        backend,
        reason,
        nowIso,
        nowMs,
        policy: effectivePolicy,
      });
      const eligibleUrls = new Set();
      for (const up of preflightPlan.upserts) {
        if (up?.url) {
          const prev = preflightExisting[up.doc_id];
          if (prev && prev.fingerprint === up.fingerprint && prev.hasEmbedding) continue;
          eligibleUrls.add(up.url);
          eligibleUrls.add(canonicalizeWebSearchUrl(up.url) || up.url);
        }
      }
      const missingTargets = [];
      for (const h of hits) {
        if (missingTargets.length >= (effectivePolicy.maxPromotedPerCall || 8)) break;
        const rawUrl = String(h?.url || "").trim();
        const canonUrl = canonicalizeWebSearchUrl(h?.canonicalUrl || rawUrl) || rawUrl;
        if (!rawUrl || vecsByUrl[rawUrl] || vecsByUrl[canonUrl]) continue;
        if (!eligibleUrls.has(rawUrl) && !eligibleUrls.has(canonUrl)) continue;
        const body = fullTextByUrl[rawUrl] || fullTextByUrl[canonUrl] || `${h.title || ""}\n${h.snippet || ""}`.trim();
        if (!body) continue;
        missingTargets.push({ rawUrl, canonUrl, text: body.slice(0, 1200) });
      }
      if (missingTargets.length > 0) {
        const vecs = await batchEmbedTexts(
          missingTargets.map(t => t.text),
          { maxPerBatch: 6, timeoutMs: 1500, signal }
        );
        missingTargets.forEach((t, idx) => {
          const vec = vecs[idx];
          if (vec && vec.length > 0) {
            vecsByUrl[t.rawUrl] = vec;
            vecsByUrl[t.canonUrl] = vec;
          }
        });
      }
    }

    try {
      if (typeof promoteVerifiedPassagesImpl === "function") {
        return await promoteVerifiedPassagesImpl({
          rootDir,
          workspaceId,
          verdicts,
          hits,
          fullTextByUrl,
          vecsByUrl,
          conflictedUrls,
          query,
          backend,
          reason,
          policy: effectivePolicy,
          autoConsolidate: enableAutoConsolidate,
          nowMs,
          nowIso,
        });
      }
      if (typeof applyKbShardDeltaImpl === "function") {
        const kbCatalog = await resolveKbCatalog();
        const fdeTables = resolveFallbackMuveraTables();
        const plan = planVerifiedWebPassagePromotion({
          verdicts,
          hits,
          fullTextByUrl,
          vecsByUrl,
          conflictedUrls,
          fdeTables,
          catalogTopics: Array.isArray(kbCatalog?.topics) ? kbCatalog.topics : [],
          existingEntriesByDocId: injectedDeltaState.entriesByDocId,
          query,
          backend,
          reason,
          nowIso,
          nowMs,
          policy: effectivePolicy,
        });
        let appliedEpoch = 0;
        let mergedUpserts = plan.upserts;
        if (plan.upserts.length > 0) {
          mergedUpserts = plan.upserts.map(u => {
            if (Array.isArray(u.vec) && u.vec.length > 0) return u;
            const prev = injectedDeltaState.itemsByDocId[u.doc_id];
            if (!prev || prev.fingerprint !== u.fingerprint) return u;
            const carried = {};
            if (Array.isArray(prev.vec) && prev.vec.length > 0) {
              carried.vec = prev.vec;
              carried.vec_dim = prev.vec_dim || prev.vec.length;
            }
            if (prev.muvera_fde?.sf) carried.muvera_fde = prev.muvera_fde;
            if (prev.lsh_signature) carried.lsh_signature = prev.lsh_signature;
            if (Array.isArray(prev.lsh_buckets)) carried.lsh_buckets = prev.lsh_buckets;
            return Object.keys(carried).length > 0 ? { ...u, ...carried } : u;
          });
          const dRes = await applyKbShardDeltaImpl({
            idxPath: plan.idxPath,
            shardId: plan.shardId,
            upserts: mergedUpserts,
            reason: plan.reason,
            updatedAtMs: nowMs,
          });
          appliedEpoch = Number(dRes?.epoch || 0);
          injectedDeltaState.entriesByDocId = plan.nextEntriesByDocId;
          for (const mu of mergedUpserts) {
            injectedDeltaState.itemsByDocId[mu.doc_id] = mu;
          }
          injectedDeltaState.pendingDeltaCount += 1;
        }
        const totalIndexed = Object.keys(injectedDeltaState.entriesByDocId).length;
        let consolidated = false;
        let blockedByRegressionGate = false;
        let consolidationReason = "";
        let regressionEval = null;
        let gateFailures = null;
        let directDefects = null;
        let summaryLine = "";
        let evalMode = null;
        if (enableAutoConsolidate && typeof consolidateKbDeltasImpl === "function" && mergedUpserts.length > 0) {
          const decision = shouldConsolidateWebDeltas({
            pendingDeltaCount: injectedDeltaState.pendingDeltaCount,
            indexedCount: totalIndexed,
            policy: effectivePolicy,
          });
          if (decision.shouldConsolidate) {
            const cRes = await consolidateKbDeltasImpl({ pruneOldEpochs: true, rebuildWebSlab: true, nowMs });
            if (cRes?.blockedByRegressionGate) {
              blockedByRegressionGate = true;
              consolidationReason = "blocked_by_regression_gate";
              regressionEval = cRes?.regressionEval || null;
              gateFailures = cRes?.gateFailures || regressionEval?.gateFailures || null;
              directDefects = cRes?.directDefects || regressionEval?.directDefects || null;
              summaryLine = cRes?.summaryLine || regressionEval?.summaryLine || "";
              evalMode = cRes?.evalMode || null;
            } else if (cRes?.ok !== false) {
              consolidated = true;
              consolidationReason = decision.reason;
              regressionEval = cRes?.regressionEval || null;
              evalMode = cRes?.evalMode || null;
              injectedDeltaState.pendingDeltaCount = 0;
              const nextVer = Number(cRes?.webSlab?.slabVersion || 0);
              injectedDeltaState.slabVersion = nextVer > 0 ? nextVer : injectedDeltaState.slabVersion + 1;
            }
          }
        }
        const rejectionReasons = {};
        for (const r of plan.rejected) {
          rejectionReasons[r.reason] = (rejectionReasons[r.reason] || 0) + 1;
        }
        const extractedTrapCount = (() => {
          const trapPassages = [];
          for (const h of hits) {
            const u = String(h?.url || "").trim();
            const body = String((u && fullTextByUrl[u]) || h?.snippet || "").trim();
            if (!body) continue;
            trapPassages.push({
              url: u,
              title: String(h?.title || ""),
              subject: String(h?.syllabusTags?.subject || h?.subject || ""),
              topic: String(h?.title || query || ""),
              syllabusNodes: Array.isArray(h?.syllabusTags?.syllabus_nodes) ? h.syllabusTags.syllabus_nodes : [],
              date: String(h?.publishedDate || h?.effectiveDate || nowIso || ""),
              text: body,
            });
          }
          if (!trapPassages.length) return 0;
          try {
            const trRes = recordServerMisconceptionTraps(rootDir || process.cwd(), { passages: trapPassages }, { nowMs });
            return Number(trRes?.extractedTraps || 0);
          } catch (err) {
            console.warn("[web-search-mcp] Trap extraction skipped:", String(err?.message || err));
            return trapPassages.reduce(
              (acc, p) => acc + extractWebTrapPatterns(p.text, { url: p.url, title: p.title, subject: p.subject, topic: p.topic }).length,
              0
            );
          }
        })();
        return {
          ok: true,
          idxPath: plan.idxPath,
          shardId: plan.shardId,
          epoch: appliedEpoch,
          promotedCount: plan.upserts.length,
          upserts: plan.upserts.length,
          skippedCount: plan.skipped.length,
          rejectedCount: plan.rejected.length,
          rejectionReasons,
          totalIndexed,
          withEmbeddingsCount: plan.withEmbeddingsCount,
          withMuveraFdeCount: plan.withMuveraFdeCount,
          withLshCount: plan.withLshCount,
          extractedTrapsCount: extractedTrapCount,
          baseConceptsLinked: Array.from(new Set(plan.residualLinks.map(l => l.baseTopicKey).filter(Boolean))),
          pendingDeltaCount: injectedDeltaState.pendingDeltaCount,
          consolidated,
          ...(blockedByRegressionGate ? { blockedByRegressionGate: true } : {}),
          ...(Array.isArray(gateFailures) && gateFailures.length > 0 ? { gateFailures } : {}),
          ...(Array.isArray(directDefects) && directDefects.length > 0 ? { directDefects } : {}),
          ...(summaryLine ? { summaryLine } : {}),
          ...(evalMode ? { evalMode } : {}),
          ...(regressionEval ? { regressionEval } : {}),
          ...(consolidationReason ? { consolidationReason } : {}),
          ...(injectedDeltaState.slabVersion > 0 ? { slabVersion: injectedDeltaState.slabVersion } : {}),
          shardDescriptor: plan.shardDescriptor,
        };
      }
      return await promoteVerifiedServerWebPassagesAsync(
        rootDir || process.cwd(),
        {
          verdicts,
          hits,
          fullTextByUrl,
          vecsByUrl,
          conflictedUrls,
          query,
          backend,
          reason,
        },
        {
          policy: effectivePolicy,
          autoConsolidate: enableAutoConsolidate,
          nowMs,
          nowIso,
        }
      );
    } catch (err) {
      console.warn("[web-search-mcp] Verified passage promotion failed:", String(err?.message || err));
      return null;
    }
  }

  function maybeIngestBankingHits({ hits = [], query = "", reason = "mcp_web_search" } = {}) {
    if (!enableAutoIndexBanking || !Array.isArray(hits) || !hits.length) return null;
    const nowMs = nowFn();
    const opts = {
      query,
      reason,
      updatedAtMs: nowMs,
      nowIso: new Date(nowMs).toISOString().slice(0, 10),
    };
    try {
      if (typeof ingestBankingHitsImpl === "function") {
        return ingestBankingHitsImpl({ hits, rootDir, workspaceId, ...opts });
      }
      if (!enableKbHybrid) return null;
      const catPath = path.resolve(rootDir || process.cwd(), "_ai_bundles", "idx", "catalog.json");
      if (!fs.existsSync(catPath)) return null;
      return ingestServerBankingWebHits(rootDir || process.cwd(), hits, opts);
    } catch (err) {
      console.warn("[web-search-mcp] Banking web hit ingest failed:", String(err?.message || err));
      return null;
    }
  }

  async function runLocalKbSearch({
    query,
    recencyDays = 0,
    mode = "balanced",
    exam = "",
    stage = "",
    stages = [],
    syllabusNodes = [],
    curriculumStrict = false,
    seedEntities = [],
    promptPrfEntities = [],
    signal = null,
  }) {
    const topK = mode === "deep" ? 8 : mode === "fast" ? 4 : 6;
    const cleanSeedEntities = Array.isArray(seedEntities)
      ? seedEntities.map(s => String(s || "").trim()).filter(Boolean).slice(0, 16)
      : [];
    const cleanPrfEntities = Array.isArray(promptPrfEntities)
      ? promptPrfEntities.map(s => String(s || "").trim()).filter(Boolean).slice(0, 16)
      : [];
    const curriculumArgs = {
      ...(exam ? { exam } : {}),
      ...(stage ? { stage } : {}),
      ...(Array.isArray(stages) && stages.length ? { stages } : {}),
      ...(Array.isArray(syllabusNodes) && syllabusNodes.length ? { syllabusNodes } : {}),
      ...(curriculumStrict ? { curriculumStrict: true } : {}),
      ...(cleanSeedEntities.length ? { seedEntities: cleanSeedEntities } : {}),
      ...(cleanPrfEntities.length ? { promptPrfEntities: cleanPrfEntities } : {}),
    };
    if (typeof searchKbHybridImpl === "function") {
      return await searchKbHybridImpl({
        query,
        recencyDays,
        mode,
        topK,
        rootDir,
        workspaceId,
        ...curriculumArgs,
        signal,
      });
    }
    const catPath = path.resolve(rootDir || process.cwd(), "_ai_bundles", "idx", "catalog.json");
    if (!fs.existsSync(catPath)) {
      return { toolResult: { results: [] } };
    }
    return await executeServerKbTool(
      "search_kb_hybrid",
      {
        query,
        topK,
        ...(recencyDays > 0 ? { recencyDays } : {}),
        ...curriculumArgs,
      },
      {
        rootDir: rootDir || process.cwd(),
        abortSignal: signal,
        ...(typeof embedTextsImpl === "function" ? { embedClauses: embedTextsImpl } : {}),
      }
    );
  }

  async function batchEmbedTexts(texts = [], { maxPerBatch = 6, timeoutMs = 1500, signal = null } = {}) {
    if (typeof embedTextsImpl !== "function" || !Array.isArray(texts) || !texts.length || signal?.aborted) {
      return Array.isArray(texts) ? texts.map(() => null) : [];
    }
    const clean = texts.map(t => String(t || "").replace(/\s+/g, " ").trim().slice(0, 1200));
    const uniqueTexts = [];
    const indexByText = new Map();
    clean.forEach(txt => {
      if (!txt || indexByText.has(txt)) return;
      indexByText.set(txt, uniqueTexts.length);
      uniqueTexts.push(txt);
    });
    if (!uniqueTexts.length) return clean.map(() => null);

    const step = Math.max(1, Math.min(6, Number(maxPerBatch) || 6));
    const batches = [];
    for (let i = 0; i < uniqueTexts.length; i += step) {
      batches.push(uniqueTexts.slice(i, i + step));
    }
    const uniqueVecs = new Array(uniqueTexts.length).fill(null);

    let timer = null;
    try {
      const embedPromise = (async () => {
        for (let bIdx = 0; bIdx < batches.length; bIdx += 3) {
          const slice = batches.slice(bIdx, bIdx + 3);
          const settled = await Promise.allSettled(slice.map(batch => embedTextsImpl(batch)));
          settled.forEach((res, offset) => {
            if (res.status !== "fulfilled" || !Array.isArray(res.value)) return;
            const base = (bIdx + offset) * step;
            res.value.forEach((vec, itemIdx) => {
              if (Array.isArray(vec) && vec.length > 0 && base + itemIdx < uniqueVecs.length) {
                uniqueVecs[base + itemIdx] = vec;
              }
            });
          });
        }
      })();
      const timeoutPromise = new Promise(resolve => {
        timer = setTimeout(resolve, Math.max(100, Number(timeoutMs) || 1500));
      });
      await Promise.race([embedPromise, timeoutPromise]);
    } catch {
      // Silently fall back to BM25F-only if embedding service fails
    } finally {
      if (timer) clearTimeout(timer);
    }

    return clean.map(txt => (txt ? uniqueVecs[indexByText.get(txt)] || null : null));
  }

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

  let geminiGroundingQuotaCooldownUntilMs = 0;

  async function runGeminiGroundedSearch({ prompt, domains = [], signal = null }) {
    const keys = resolveKeys();
    if (!keys.length) {
      return { ok: false, error: "Gemini API key not configured on server." };
    }
    const hasSerpFallback = Boolean(
      String(env?.TAVILY_API_KEY || "").trim() ||
      String(env?.EXA_API_KEY || "").trim() ||
      String(env?.BRAVE_SEARCH_API_KEY || "").trim()
    );
    if (hasSerpFallback && geminiGroundingQuotaCooldownUntilMs > nowFn()) {
      return { ok: false, error: "Gemini Google Search grounding temporarily cooled down after quota/429; using SERP fallback." };
    }
    const entries = resolveOrderedEntries(keys);
    const tracker = typeof getCooldownTracker === "function" ? getCooldownTracker() : null;
    let lastError = null;
    let sawQuotaOrRateLimit = false;

    for (const entry of entries) {
      if (signal?.aborted) {
        return { ok: false, error: "Web search aborted." };
      }
      if (hasSerpFallback && tracker?.isPairCoolingDown?.(SEARCH_MODEL, entry.idx)) {
        continue;
      }
      const vertexModes = isVertexExpressKey(entry.apiKey) ? [true, false] : [false];
      for (const useVertex of vertexModes) {
        try {
          const ai = await resolveAiClient({ idx: entry.idx, apiKey: entry.apiKey, useVertex });
          if (!ai?.interactions?.create) {
            lastError = new Error("Interactions API client unavailable.");
            continue;
          }
          const callPromise = ai.interactions.create({
            model: SEARCH_MODEL,
            input: prompt,
            tools: [{ type: "google_search" }],
            store: false,
          });
          const interaction = signal
            ? await Promise.race([
                callPromise,
                new Promise((_, reject) => {
                  signal.addEventListener("abort", () => reject(new Error("Web search aborted.")), { once: true });
                }),
              ])
            : await callPromise;

          geminiGroundingQuotaCooldownUntilMs = 0;
          const extracted = extractGeminiInteractionSearchResult(interaction, { domains });
          return {
            ok: true,
            backend: "gemini_grounding",
            answerSummary: extracted.answerSummary,
            hits: extracted.hits,
            searchQueries: extracted.searchQueries,
          };
        } catch (err) {
          const cleanErr = unwrapGeminiError ? unwrapGeminiError(err) : err;
          lastError = cleanErr;
          const errMsg = String(cleanErr?.message || cleanErr || "");
          if (/\b(?:429|quota|resource_exhausted|rate[_\s-]?limit)\b/i.test(errMsg) || Number(cleanErr?.status) === 429) {
            sawQuotaOrRateLimit = true;
          }
          if (tracker && isKeyAuthOrDisabledError?.(cleanErr)) {
            tracker.markKeyDisabled?.(entry.idx);
          } else if (tracker && shouldRotateGeminiKey?.(cleanErr)) {
            tracker.markPairCooldown?.(SEARCH_MODEL, entry.idx);
          }
          if (!useVertex) break;
        }
      }
    }

    if (hasSerpFallback && sawQuotaOrRateLimit) {
      geminiGroundingQuotaCooldownUntilMs = nowFn() + 60_000;
    }

    return {
      ok: false,
      error: String(lastError?.message || "Gemini Google Search grounding failed."),
    };
  }

  async function runGeminiFilterPass({
    prompt,
    responseSchema = null,
    thinkingLevel = "LOW",
    signal = null,
  }) {
    const keys = resolveKeys();
    if (!keys.length) return null;
    const entries = resolveOrderedEntries(keys);
    const tracker = typeof getCooldownTracker === "function" ? getCooldownTracker() : null;
    for (const entry of entries.slice(0, 2)) {
      if (signal?.aborted) return null;
      const vertexModes = isVertexExpressKey(entry.apiKey) ? [true, false] : [false];
      for (const useVertex of vertexModes) {
        try {
          const ai = await resolveAiClient({ idx: entry.idx, apiKey: entry.apiKey, useVertex });
          if (!ai) continue;
          if (ai?.models?.generateContent) {
            const resp = await ai.models.generateContent({
              model: FINAL_FILTER_MODEL,
              contents: [{ role: "user", parts: [{ text: prompt }] }],
              config: {
                responseMimeType: "application/json",
                thinkingConfig: { thinkingLevel: thinkingLevel === "HIGH" ? "HIGH" : "LOW" },
                ...(responseSchema ? { responseSchema } : {}),
                ...(signal ? { abortSignal: signal } : {}),
              },
            });
            const parsed = parseJsonObjectFromText(String(resp?.text || ""));
            if (parsed) return parsed;
          }
          if (ai?.interactions?.create) {
            const interaction = await ai.interactions.create({
              model: FINAL_FILTER_MODEL,
              input: prompt,
              store: false,
            });
            const extracted = extractGeminiInteractionSearchResult(interaction);
            const parsed = parseJsonObjectFromText(extracted.answerSummary);
            if (parsed) return parsed;
          }
        } catch (err) {
          const cleanErr = unwrapGeminiError ? unwrapGeminiError(err) : err;
          if (tracker && isKeyAuthOrDisabledError?.(cleanErr)) {
            tracker.markKeyDisabled?.(entry.idx);
          } else if (tracker && shouldRotateGeminiKey?.(cleanErr)) {
            tracker.markPairCooldown?.(FINAL_FILTER_MODEL, entry.idx);
          }
          if (!useVertex) break;
        }
      }
    }
    return null;
  }

  async function runSerpFallback({
    query,
    recencyDays = 0,
    domains = [],
    excludeDomains = [],
    limit = 8,
    mode = "balanced",
    targetDateIso = "",
    exaDateBufferDays = 0,
    combineSerpProviders = false,
    preferredSerpProvider = "",
    tavilyDepth = "",
    tavilyIncludeAnswer = true,
    useNewsTopic = false,
    callMeter = null,
    tavilyApiKeyOverride = "",
    exaApiKeyOverride = "",
    signal = null,
  }) {
    const tavilyKey = String(tavilyApiKeyOverride || env?.TAVILY_API_KEY || "").trim();
    const exaKey = String(exaApiKeyOverride || env?.EXA_API_KEY || "").trim();
    const braveKey = String(env?.BRAVE_SEARCH_API_KEY || "").trim();
    const warnings = [];
    const explicitExcludedHosts = Array.isArray(excludeDomains)
      ? excludeDomains.map(d => String(d || "").toLowerCase().replace(/^www\./, "").trim()).filter(Boolean)
      : [];
    for (const m of String(query || "").matchAll(/(?:^|\s)-site:([^\s]+)/gi)) {
      const h = String(m[1] || "").toLowerCase().replace(/^www\./, "").trim();
      if (h && !explicitExcludedHosts.includes(h)) explicitExcludedHosts.push(h);
    }
    const normalizedDomains = Array.isArray(domains)
      ? domains.map(d => String(d || "").toLowerCase().replace(/^www\./, "").trim()).filter(Boolean)
      : [];
    const effectiveExcludedHosts = explicitExcludedHosts.filter(
      ex => !normalizedDomains.some(d => d === ex || d.endsWith(`.${ex}`) || ex.endsWith(`.${d}`))
    );
    const applyNegativeSiteFilter = hitList => {
      if (!effectiveExcludedHosts.length || !Array.isArray(hitList)) return hitList;
      return hitList.filter(h => {
        const dom = String(h?.domain || extractDomainFromUrl(h?.url || "") || "").toLowerCase().replace(/^www\./, "");
        return !dom || !effectiveExcludedHosts.some(ex => dom === ex || dom.endsWith(`.${ex}`));
      });
    };

    const effectiveTavilyDepth = tavilyDepth === "basic" || tavilyDepth === "advanced"
      ? tavilyDepth
      : mode === "deep"
        ? "advanced"
        : "basic";

    const runTavilyProvider = async () => {
      if (!tavilyKey || typeof fetchImpl !== "function") return null;
      try {
        const body = {
          api_key: tavilyKey,
          query,
          search_depth: effectiveTavilyDepth,
          include_answer: Boolean(tavilyIncludeAnswer),
          max_results: Math.max(1, Math.min(20, Number(limit) || 8)),
          ...(useNewsTopic && !normalizedDomains.length && !/\bsite:/i.test(String(query || "")) ? { topic: "news" } : {}),
          ...(recencyDays > 0 ? { days: recencyDays } : {}),
          ...(domains.length ? { include_domains: domains } : {}),
          ...(effectiveExcludedHosts.length ? { exclude_domains: effectiveExcludedHosts } : {}),
        };
        if (callMeter) {
          callMeter.tavilyCalls += 1;
          callMeter.tavilyCredits += effectiveTavilyDepth === "advanced" ? 2 : 1;
          callMeter.tavilyDepthCounts[effectiveTavilyDepth === "advanced" ? "advanced" : "basic"] += 1;
        }
        const resp = await fetchImpl("https://api.tavily.com/search", {
          method: "POST",
          headers: { "Content-Type": "application/json", Accept: "application/json" },
          body: JSON.stringify(body),
          signal: signal || AbortSignal.timeout(mode === "deep" ? 18_000 : 10_000),
        });
        if (resp.ok) {
          const json = await resp.json();
          const parsed = normalizeSerpSearchHits("tavily", json, { domains, limit, query });
          return {
            ok: true,
            backend: "tavily",
            answerSummary: parsed.answerSummary,
            hits: applyNegativeSiteFilter(parsed.hits),
            warnings,
          };
        }
        warnings.push(`Tavily fallback returned HTTP ${resp.status}`);
      } catch (err) {
        warnings.push(`Tavily fallback error: ${String(err?.message || err).slice(0, 120)}`);
      }
      return null;
    };

    const runExaProvider = async () => {
      if (!exaKey || typeof fetchImpl !== "function") return null;
      try {
        const cleanExaQuery = stripSearchOperatorsForPublicApis(query) || query;
        const exaRecencyDays = recencyDays > 0 ? recencyDays + Math.max(0, Number(exaDateBufferDays) || 0) : 0;
        const exaBounds = formatExaDateBounds({
          recencyDays: exaRecencyDays,
          targetDateIso,
          nowMs: nowFn(),
        });
        const body = {
          query: String(cleanExaQuery).slice(0, 600),
          type: "auto",
          numResults: Math.max(1, Math.min(20, Number(limit) || 8)),
          contents: {
            highlights: { numSentences: 2, highlightsPerUrl: 2 },
          },
          ...(exaBounds.startPublishedDate ? { startPublishedDate: exaBounds.startPublishedDate } : {}),
          ...(exaBounds.endPublishedDate ? { endPublishedDate: exaBounds.endPublishedDate } : {}),
          ...(normalizedDomains.length ? { includeDomains: normalizedDomains } : {}),
          ...(effectiveExcludedHosts.length ? { excludeDomains: effectiveExcludedHosts } : {}),
        };
        if (callMeter) {
          callMeter.exaCalls += 1;
          callMeter.estimatedExaUsd = Number((callMeter.exaCalls * 0.007).toFixed(4));
        }
        const resp = await fetchImpl("https://api.exa.ai/search", {
          method: "POST",
          headers: {
            "Content-Type": "application/json",
            Accept: "application/json",
            "x-api-key": exaKey,
          },
          body: JSON.stringify(body),
          signal: signal || AbortSignal.timeout(mode === "deep" ? 18_000 : 10_000),
        });
        if (resp.ok) {
          const json = await resp.json();
          const parsed = normalizeSerpSearchHits("exa", json, { domains, limit, query });
          return {
            ok: true,
            backend: "exa",
            answerSummary: parsed.answerSummary,
            hits: applyNegativeSiteFilter(parsed.hits),
            warnings,
          };
        }
        warnings.push(`Exa fallback returned HTTP ${resp.status}`);
      } catch (err) {
        warnings.push(`Exa fallback error: ${String(err?.message || err).slice(0, 120)}`);
      }
      return null;
    };

    if (preferredSerpProvider === "exa" && exaKey) {
      const exRes = await runExaProvider();
      if (exRes && exRes.hits.length > 0) return exRes;
      if (tavilyKey) {
        const tvRes = await runTavilyProvider();
        if (tvRes) return tvRes;
      }
      if (exRes) return exRes;
    } else if (preferredSerpProvider === "tavily" && tavilyKey) {
      const tvRes = await runTavilyProvider();
      if (tvRes && tvRes.hits.length > 0) return tvRes;
      if (exaKey) {
        const exRes = await runExaProvider();
        if (exRes) return exRes;
      }
      if (tvRes) return tvRes;
    } else if (tavilyKey && exaKey && combineSerpProviders && typeof fetchImpl === "function") {
      const [tvSettled, exSettled] = await Promise.allSettled([runTavilyProvider(), runExaProvider()]);
      const tvRes = tvSettled.status === "fulfilled" ? tvSettled.value : null;
      const exRes = exSettled.status === "fulfilled" ? exSettled.value : null;
      if (tvRes && exRes) {
        const dualMerged = mergeParallelSearchResults(
          [
            { subQuery: query, ...tvRes },
            { subQuery: query, ...exRes },
          ],
          { domains, limit: Math.max(10, Math.min(28, Number(limit) || 20)) }
        );
        return {
          ok: true,
          backend: "tavily_exa",
          answerSummary: dualMerged.answerSummary || tvRes.answerSummary || exRes.answerSummary || "",
          hits: applyNegativeSiteFilter(dualMerged.hits),
          warnings,
        };
      }
      if (tvRes) return tvRes;
      if (exRes) return exRes;
    } else if (tavilyKey) {
      const tvRes = await runTavilyProvider();
      if (tvRes) return tvRes;
      if (exaKey) {
        const exRes = await runExaProvider();
        if (exRes) return exRes;
      }
    } else if (exaKey) {
      const exRes = await runExaProvider();
      if (exRes) return exRes;
    }

    if (braveKey && typeof fetchImpl === "function") {
      try {
        const url = new URL("https://api.search.brave.com/res/v1/web/search");
        const domainQuery = domains.length ? ` (${domains.map(d => `site:${d}`).join(" OR ")})` : "";
        url.searchParams.set("q", `${query}${domainQuery}`.slice(0, 400));
        url.searchParams.set("count", String(Math.max(1, Math.min(12, Number(limit) || 8))));
        if (recencyDays > 0) {
          url.searchParams.set(
            "freshness",
            recencyDays <= 1 ? "pd" : recencyDays <= 7 ? "pw" : recencyDays <= 31 ? "pm" : "py"
          );
        }
        const resp = await fetchImpl(url.toString(), {
          method: "GET",
          headers: {
            Accept: "application/json",
            "X-Subscription-Token": braveKey,
          },
          signal: signal || AbortSignal.timeout(10_000),
        });
        if (resp.ok) {
          const json = await resp.json();
          const parsed = normalizeSerpSearchHits("brave", json, { domains, limit });
          return {
            ok: true,
            backend: "brave",
            answerSummary: "",
            hits: applyNegativeSiteFilter(parsed.hits),
            warnings,
          };
        }
        warnings.push(`Brave Search fallback returned HTTP ${resp.status}`);
      } catch (err) {
        warnings.push(`Brave Search fallback error: ${String(err?.message || err).slice(0, 120)}`);
      }
    }

    if (enablePublicFallback && typeof fetchImpl === "function") {
      const searxngRaw = String(env?.SEARXNG_URL || "").trim();
      if (searxngRaw) {
        try {
          const urlCheck = validatePublicWebUrl(searxngRaw, { allowLoopbackForTest });
          if (!urlCheck.ok) {
            warnings.push(`SearXNG fallback URL blocked by SSRF guard: ${urlCheck.reason}`);
          } else {
            let dnsOk = true;
            if (typeof effectiveResolvePublicHost === "function") {
              const hostName = new URL(urlCheck.url).hostname;
              const dnsCheck = await effectiveResolvePublicHost(hostName, { allowLoopbackForTest });
              if (!dnsCheck?.ok) {
                dnsOk = false;
                warnings.push(`SearXNG fallback host blocked by SSRF DNS guard: ${dnsCheck?.error || hostName}`);
              }
            }
            if (dnsOk) {
              const sxUrl = new URL(urlCheck.url);
              if (!sxUrl.pathname || sxUrl.pathname === "/") {
                sxUrl.pathname = "/search";
              }
              const domainQuery = domains.length ? ` (${domains.map(d => `site:${d}`).join(" OR ")})` : "";
              sxUrl.searchParams.set("q", `${query}${domainQuery}`.slice(0, 400));
              sxUrl.searchParams.set("format", "json");
              sxUrl.searchParams.set("safesearch", "1");
              if (recencyDays > 0) {
                sxUrl.searchParams.set(
                  "time_range",
                  recencyDays <= 1 ? "day" : recencyDays <= 7 ? "week" : recencyDays <= 31 ? "month" : "year"
                );
              }
              const resp = await fetchImpl(sxUrl.toString(), {
                method: "GET",
                headers: { Accept: "application/json" },
                signal: signal || AbortSignal.timeout(5000),
              });
              if (resp.ok) {
                const json = await resp.json();
                const parsed = normalizeSerpSearchHits("searxng", json, { domains, limit });
                const cleanSxHits = applyNegativeSiteFilter(parsed.hits);
                if (cleanSxHits.length > 0) {
                  return {
                    ok: true,
                    backend: "searxng",
                    answerSummary: parsed.answerSummary,
                    hits: cleanSxHits,
                    warnings,
                  };
                }
                warnings.push("SearXNG fallback returned 0 hits");
              } else {
                warnings.push(`SearXNG fallback returned HTTP ${resp.status}`);
              }
            }
          }
        } catch (err) {
          warnings.push(`SearXNG fallback error: ${String(err?.message || err).slice(0, 120)}`);
        }
      }

      const rawPlannedBackends = planPublicFallbackBackends({ query, domains, hasSearxng: false });
      const isExplicitAcademic = /\b(?:paper|arxiv|study|benchmark|theorem|survey|algorithm|doi|journal|dataset|preprint|citation)\b/i.test(query);
      const hasBankingFeed = rawPlannedBackends.some(b => b === "rbi_rss" || b === "sebi_rss" || b === "pib_rss" || b === "budget_releases");
      const plannedBackends =
        hasBankingFeed && !isExplicitAcademic
          ? rawPlannedBackends.filter(b => b !== "arxiv" && b !== "openalex")
          : rawPlannedBackends;
      const perSourceLimit = Math.max(2, Math.min(8, Number(limit) || 6));
      const cleanPublicQuery = stripSearchOperatorsForPublicApis(query) || query;
      const runZeroKeyBackend = async provider => {
        try {
          if (
            provider === "rbi_rss" ||
            provider === "sebi_rss" ||
            provider === "pib_rss" ||
            provider === "sbi_careers" ||
            provider === "ibps_notices" ||
            provider === "budget_releases"
          ) {
            const wantsNotifications = /\b(?:circular|notification|master\s+direction|guideline|directive|regulation)\b/i.test(cleanPublicQuery);
            const feedUrl =
              provider === "rbi_rss"
                ? wantsNotifications
                  ? BANKING_AUTHORITY_FEEDS.rbi_notifications
                  : BANKING_AUTHORITY_FEEDS.rbi_press_releases
                : provider === "sebi_rss"
                  ? BANKING_AUTHORITY_FEEDS.sebi_rss
                  : provider === "pib_rss"
                    ? BANKING_AUTHORITY_FEEDS.pib_rss
                    : provider === "sbi_careers"
                      ? BANKING_AUTHORITY_FEEDS.sbi_careers
                      : provider === "ibps_notices"
                        ? BANKING_AUTHORITY_FEEDS.ibps_notices
                        : BANKING_AUTHORITY_FEEDS.budget_releases;
            const isHtmlListing =
              provider === "sbi_careers" || provider === "ibps_notices" || provider === "budget_releases";
            const urlCheck = validatePublicWebUrl(feedUrl, { allowLoopbackForTest });
            if (!urlCheck.ok) {
              warnings.push(`${provider} feed URL blocked by SSRF guard: ${urlCheck.reason}`);
              return null;
            }
            const resp = await fetchImpl(urlCheck.url, {
              method: "GET",
              headers: {
                Accept: isHtmlListing
                  ? "text/html, application/xhtml+xml, application/xml, */*"
                  : "application/rss+xml, application/xml, text/xml, */*",
              },
              signal: signal || AbortSignal.timeout(4500),
            });
            if (!resp.ok) {
              warnings.push(`${provider} fallback returned HTTP ${resp.status}`);
              return null;
            }
            const body = await resp.text();
            const parsed = normalizeSerpSearchHits(provider, body, {
              domains,
              limit: perSourceLimit,
              query: cleanPublicQuery,
            });
            if (!parsed.hits.length) return null;
            const relevantHits = parsed.hits.filter(h => isHitRelevantToPyqQuery(h, cleanPublicQuery));
            const filteredHits = relevantHits.length > 0 ? relevantHits : parsed.hits.slice(0, 2);
            return { subQuery: query, backend: provider, answerSummary: parsed.answerSummary, hits: filteredHits };
          }
          if (provider === "arxiv") {
            const axUrl = new URL("https://export.arxiv.org/api/query");
            axUrl.searchParams.set("search_query", `all:${cleanPublicQuery}`);
            axUrl.searchParams.set("start", "0");
            axUrl.searchParams.set("max_results", String(perSourceLimit));
            const resp = await fetchImpl(axUrl.toString(), {
              method: "GET",
              headers: { Accept: "application/atom+xml, application/xml, text/xml" },
              signal: signal || AbortSignal.timeout(4500),
            });
            if (!resp.ok) {
              warnings.push(`arXiv fallback returned HTTP ${resp.status}`);
              return null;
            }
            const xml = await resp.text();
            const parsed = normalizeSerpSearchHits("arxiv", xml, { domains, limit: perSourceLimit, query: cleanPublicQuery });
            if (!parsed.hits.length) return null;
            return { subQuery: query, backend: "arxiv", answerSummary: parsed.answerSummary, hits: parsed.hits };
          }
          if (provider === "wikipedia") {
            const wpUrl = new URL("https://en.wikipedia.org/w/api.php");
            wpUrl.searchParams.set("action", "query");
            wpUrl.searchParams.set("list", "search");
            wpUrl.searchParams.set("srsearch", cleanPublicQuery.slice(0, 300));
            wpUrl.searchParams.set("format", "json");
            wpUrl.searchParams.set("utf8", "1");
            wpUrl.searchParams.set("srlimit", String(perSourceLimit));
            const resp = await fetchImpl(wpUrl.toString(), {
              method: "GET",
              headers: { Accept: "application/json" },
              signal: signal || AbortSignal.timeout(4500),
            });
            if (!resp.ok) {
              warnings.push(`Wikipedia fallback returned HTTP ${resp.status}`);
              return null;
            }
            const json = await resp.json();
            const parsed = normalizeSerpSearchHits("wikipedia", json, { domains, limit: perSourceLimit, query: cleanPublicQuery });
            if (!parsed.hits.length) return null;
            return { subQuery: query, backend: "wikipedia", answerSummary: parsed.answerSummary, hits: parsed.hits };
          }
          if (provider === "openalex") {
            const oaUrl = new URL("https://api.openalex.org/works");
            oaUrl.searchParams.set("search", cleanPublicQuery.slice(0, 300));
            oaUrl.searchParams.set("per-page", String(perSourceLimit));
            const resp = await fetchImpl(oaUrl.toString(), {
              method: "GET",
              headers: { Accept: "application/json" },
              signal: signal || AbortSignal.timeout(4500),
            });
            if (!resp.ok) {
              warnings.push(`OpenAlex fallback returned HTTP ${resp.status}`);
              return null;
            }
            const json = await resp.json();
            const parsed = normalizeSerpSearchHits("openalex", json, { domains, limit: perSourceLimit, query: cleanPublicQuery });
            if (!parsed.hits.length) return null;
            return { subQuery: query, backend: "openalex", answerSummary: parsed.answerSummary, hits: parsed.hits };
          }
        } catch (err) {
          warnings.push(`${provider} fallback error: ${String(err?.message || err).slice(0, 120)}`);
        }
        return null;
      };

      const settled = await Promise.allSettled(plannedBackends.map(b => runZeroKeyBackend(b)));
      const subResults = settled
        .filter(r => r.status === "fulfilled" && r.value && Array.isArray(r.value.hits) && r.value.hits.length > 0)
        .map(r => r.value);
      if (subResults.length > 0) {
        const merged = mergeParallelSearchResults(subResults, { domains, limit });
        const cleanFedHits = applyNegativeSiteFilter(merged.hits);
        if (cleanFedHits.length > 0) {
          return {
            ok: true,
            backend: subResults.length > 1 ? "public_federated" : subResults[0].backend,
            answerSummary: merged.answerSummary,
            hits: cleanFedHits,
            warnings,
          };
        }
      }
    }

    return {
      ok: false,
      error: warnings.join("; ") || "No SERP fallback API key configured (TAVILY_API_KEY / BRAVE_SEARCH_API_KEY / SEARXNG_URL).",
      warnings,
    };
  }

  async function runSingleSubQuery({
    subQuery,
    recencyDays,
    mode,
    domains,
    excludeDomains = [],
    targetDateIso = "",
    exaDateBufferDays = 0,
    combineSerpProviders = false,
    preferredSerpProvider = "",
    tavilyDepth = "",
    tavilyIncludeAnswer = true,
    serpLimit = 0,
    skipGemini = false,
    useNewsTopic = false,
    callMeter = null,
    tavilyApiKeyOverride = "",
    exaApiKeyOverride = "",
    signal,
  }) {
    const warnings = [];
    let geminiRes = { ok: false, error: "" };
    if (!skipGemini) {
      const prompt = buildGroundedSearchPrompt({
        query: subQuery,
        recencyDays,
        mode,
        domains,
        todayIso: new Date(nowFn()).toISOString().slice(0, 10),
      });
      geminiRes = await runGeminiGroundedSearch({ prompt, domains, signal });
      if (geminiRes.ok && (geminiRes.hits.length > 0 || geminiRes.answerSummary)) {
        return {
          subQuery,
          ok: true,
          backend: "gemini_grounding",
          answerSummary: geminiRes.answerSummary,
          hits: geminiRes.hits,
          searchQueries: geminiRes.searchQueries,
          warnings: [],
        };
      }
      if (geminiRes.error) {
        warnings.push(`Primary Gemini grounding skipped/failed: ${geminiRes.error}`);
      }
    }

    const effectiveSerpLimit = serpLimit > 0
      ? Math.max(1, Math.min(20, Number(serpLimit)))
      : mode === "deep"
        ? 20
        : mode === "fast"
          ? 5
          : 8;

    const serpRes = await runSerpFallback({
      query: subQuery,
      recencyDays,
      domains,
      excludeDomains,
      limit: effectiveSerpLimit,
      mode,
      targetDateIso,
      exaDateBufferDays,
      combineSerpProviders,
      preferredSerpProvider,
      tavilyDepth,
      tavilyIncludeAnswer,
      useNewsTopic,
      callMeter,
      tavilyApiKeyOverride,
      exaApiKeyOverride,
      signal,
    });
    if (serpRes.ok) {
      return {
        subQuery,
        ok: true,
        backend: serpRes.backend,
        answerSummary: serpRes.answerSummary,
        hits: serpRes.hits,
        searchQueries: [subQuery],
        warnings: [...warnings, ...(serpRes.warnings || [])],
      };
    }

    return {
      subQuery,
      ok: false,
      backend: "none",
      answerSummary: "",
      hits: [],
      searchQueries: [subQuery],
      warnings: [...warnings, ...(serpRes.warnings || [])],
      error: geminiRes.error || serpRes.error || "No live web search backend available.",
    };
  }

  async function buildPrunedPassageResponse({
    fullMarkdown = "",
    url,
    finalUrl = "",
    title = "",
    focusQuery = "",
    maxChars = 4800,
    mode = "http_html",
    viaShadowApi = false,
    shadowRouteId = "",
    learnedShadowRoutes = [],
    staticity,
    publishedDate = "",
    prfFeatures = null,
    tables = [],
    layoutGraphSummary = undefined,
    colpaliPatches = [],
    signal = null,
    skipLateInteraction = false,
    internalFullCapture = false,
  }) {
    const rawMd = String(fullMarkdown || "").trim();
    const rawScan = sanitizeWebEvidenceField(rawMd, {
      maxChars: Math.max(4800, rawMd.length),
      fieldName: "raw_passage",
      preserveNewlines: true,
    });
    const cleanMd = rawScan.cleanText || rawMd;
    const resolvedUrl = finalUrl || url;
    const canonResolvedUrl = canonicalizeWebSearchUrl(resolvedUrl) || resolvedUrl;
    const effectivePrf =
      prfFeatures?.headerLine
        ? prfFeatures
        : cleanMd
          ? extractPromptPrfFeatures(cleanMd, {
              url: resolvedUrl,
              canonicalUrl: canonResolvedUrl,
              title,
              ...(publishedDate ? { publishedDate } : {}),
            })
          : null;
    let queryVecs = [];
    let clauseWeights;
    const chunkVecsById = new Map();
    const patchVecsById = new Map();
    const patchSlice = Array.isArray(colpaliPatches) ? colpaliPatches.slice(0, 4) : [];

    if (
      !skipLateInteraction &&
      focusQuery &&
      cleanMd.length > 360 &&
      typeof embedTextsImpl === "function" &&
      !signal?.aborted
    ) {
      const blocks = chunkWebMarkdownBlocks(cleanMd, {
        title,
        url: resolvedUrl,
        maxBlocks: 12,
        targetChunkChars: 560,
      });
      if (blocks.length >= 2 || patchSlice.length > 0) {
        const decomp = decomposeQueryClausesDetailed(focusQuery, { maxClauses: 3 });
        const qClauses = decomp.clauses?.length ? decomp.clauses : [focusQuery];
        clauseWeights = decomp.weights;
        const blockSlice = blocks.slice(0, 6);
        const embedTargets = [
          ...qClauses,
          ...blockSlice.map(b => b.text),
          ...patchSlice.map(p => p.patchText),
        ];
        const vecs = await batchEmbedTexts(embedTargets, { maxPerBatch: 6, timeoutMs: 1200, signal });
        const qVecs = vecs.slice(0, qClauses.length);
        if (qVecs.every(v => Array.isArray(v) && v.length > 0)) {
          queryVecs = qVecs;
          blockSlice.forEach((blk, idx) => {
            const vec = vecs[qClauses.length + idx];
            if (Array.isArray(vec) && vec.length > 0) {
              chunkVecsById.set(blk.chunkId, vec);
            }
          });
          patchSlice.forEach((patch, idx) => {
            const vec = vecs[qClauses.length + blockSlice.length + idx];
            if (Array.isArray(vec) && vec.length > 0) {
              patchVecsById.set(patch.patchId, vec);
            }
          });
        }
      }
    }

    const pruned = prunePassageWithHybridEvidence({
      fullMarkdown: cleanMd,
      url: resolvedUrl,
      title,
      focusQuery,
      maxChars,
      queryVecs,
      clauseWeights,
      chunkVecsById,
      colpaliPatches,
      patchVecsById,
      nowMs: nowFn(),
    });

    const formatted = formatPassageMcpResult({
      url,
      finalUrl: resolvedUrl,
      title,
      focusQuery,
      maxChars,
      passageText: pruned.prunedText,
      fullLength: rawMd.length,
      mode,
      viaShadowApi,
      shadowRouteId,
      learnedShadowRoutes,
      staticityTier: staticity.tier,
      ttlMs: staticity.ttlMs,
      chunksEvaluated: pruned.chunksEvaluated,
      tokenReductionPct: pruned.tokenReductionPct,
      sentencesKept: pruned.sentencesKept,
      dedupedSpans: pruned.dedupedSpans,
      rawInjectionScan: rawScan,
      usedLateInteraction: pruned.usedLateInteraction,
      ...(publishedDate ? { publishedDate } : {}),
      prfFeatures: effectivePrf,
      tables,
      layoutGraphSummary,
      colpaliPatches,
      allowLoopbackForTest,
    });
    if (internalFullCapture) {
      return {
        ...formatted,
        _fullMarkdown: rawMd,
        ...(effectivePrf ? { _prfFeatures: effectivePrf } : {}),
      };
    }
    return formatted;
  }

  async function executeReadPassage(
    rawArgs = {},
    {
      signal = null,
      bypassCache = false,
      skipCacheWrite = false,
      skipLateInteraction = false,
      internalFullCapture = false,
    } = {}
  ) {
    const parsed = normalizePassageArgs(rawArgs, { allowLoopbackForTest });
    if (!parsed.ok) {
      return { isError: true, content: [{ type: "text", text: parsed.error }] };
    }
    const { url, focusQuery, maxChars } = parsed.args;
    if (typeof effectiveResolvePublicHost === "function") {
      try {
        const hostName = new URL(url).hostname;
        const dnsCheck = await effectiveResolvePublicHost(hostName, { allowLoopbackForTest });
        if (!dnsCheck?.ok) {
          return {
            isError: true,
            content: [{ type: "text", text: dnsCheck?.error || `DNS rebinding / non-public host blocked: ${hostName}` }],
          };
        }
      } catch (dnsErr) {
        return {
          isError: true,
          content: [{ type: "text", text: String(dnsErr?.message || dnsErr || "DNS validation failed") }],
        };
      }
    }
    const canonUrl = canonicalizeWebSearchUrl(url) || url;

    if (enableCache && !bypassCache) {
      const cached = passageCache.get(canonUrl);
      if (cached) {
        const cachedStaticity = resolvePassageStaticityPolicy(cached.finalUrl || url, focusQuery, nowFn());
        return await buildPrunedPassageResponse({
          fullMarkdown: cached.fullMarkdown,
          url,
          finalUrl: cached.finalUrl,
          title: cached.title,
          focusQuery,
          maxChars,
          mode: `${cached.mode}_cache`,
          viaShadowApi: cached.viaShadowApi,
          shadowRouteId: cached.shadowRouteId || "",
          learnedShadowRoutes: cached.learnedShadowRoutes || [],
          staticity: cachedStaticity,
          publishedDate: cached.publishedDate || cached.publishedAt || "",
          prfFeatures: cached.prfFeatures || null,
          tables: cached.tables || [],
          layoutGraphSummary: cached.layoutGraphSummary,
          colpaliPatches: cached.colpaliPatches || [],
          signal,
          skipLateInteraction,
          internalFullCapture,
        });
      }
    }

    // Path 1: Unbrowse Shadow API direct replay (~50ms)
    if (shadowRouteGraph) {
      try {
        const plan = planShadowApiExecution({
          pageUrl: url,
          workspaceId,
          allowShadowReplay: true,
          routeGraph: shadowRouteGraph,
        });
        if (plan?.path === "shadow_cache" && plan.route) {
          const replay = await fetchShadowApiImpl(plan.route, {
            timeoutMs: 8000,
            signal,
            allowLoopbackForTest,
          });
          const formatted = formatShadowJsonToMarkdown({
            pageUrl: url,
            endpointUrl: replay.finalUrl,
            payload: replay.payload,
            maxChars: Math.max(maxChars * 2, 16_000),
          });
          const rawText = String(formatted.textMarkdown || "").trim();
          if (rawText) {
            shadowRouteGraph.recordHit?.(plan.route.routeId, { latencyMs: replay.latencyMs });
            const title = formatted.title || "";
            const shadowRouteId = String(plan.route.routeId || "");
            const shadowStaticity = resolvePassageStaticityPolicy(replay.finalUrl || url, focusQuery, nowFn());
            const shadowPrf = extractPromptPrfFeatures(rawText, {
              url,
              canonicalUrl: canonicalizeWebSearchUrl(replay.finalUrl || url) || canonUrl,
              title,
            });
            const shadowFingerprint = computeContentFingerprint(rawText);
            const shadowCacheEntry = {
              url,
              finalUrl: replay.finalUrl,
              title,
              fullMarkdown: rawText,
              passageText: rawText,
              fingerprint: shadowFingerprint,
              contentFingerprint: shadowFingerprint,
              cachedAtMs: nowFn(),
              mode: "shadow_api",
              viaShadowApi: true,
              shadowRouteId,
              learnedShadowRoutes: [],
              prfFeatures: shadowPrf,
            };
            if (enableCache && !skipCacheWrite) {
              passageCache.set(canonUrl, shadowCacheEntry, shadowStaticity.ttlMs);
            }
            const shadowOut = await buildPrunedPassageResponse({
              fullMarkdown: rawText,
              url,
              finalUrl: replay.finalUrl,
              title,
              focusQuery,
              maxChars,
              mode: "shadow_api",
              viaShadowApi: true,
              shadowRouteId,
              staticity: shadowStaticity,
              prfFeatures: shadowPrf,
              signal,
              skipLateInteraction,
              internalFullCapture,
            });
            if (internalFullCapture && skipCacheWrite) {
              return {
                ...shadowOut,
                _cachePayload: { key: canonUrl, value: shadowCacheEntry, ttlMs: shadowStaticity.ttlMs },
              };
            }
            return shadowOut;
          }
          shadowRouteGraph.recordDrift?.(plan.route.routeId);
        }
      } catch {}
    }

    // Path 2: SSRF-guarded HTTP fetch + readable HTML/JSON extraction
    const fetched = await fetchPublicHtmlImpl(url, {
      timeoutMs: 12_000,
      signal,
      allowLoopbackForTest,
    });
    const ct = String(fetched.contentType || "").toLowerCase();
    let title = "";
    let fullMarkdown = "";
    let publishedDate = "";
    let mode = "http_html";
    let finalUrl = fetched.finalUrl;
    let learnedShadowRoutes = [];
    let extractedTables = [];
    let layoutGraphSummary = undefined;
    let colpaliPatches = [];

    const isPdfResponse =
      Boolean(fetched.isPdf) ||
      ct.includes("application/pdf") ||
      /\.pdf(?:$|\?)/i.test(fetched.finalUrl || url) ||
      (typeof fetched.body === "string" && fetched.body.startsWith("%PDF-"));

    if (isPdfResponse) {
      mode = "http_pdf";
      const pdfBytes =
        fetched.bodyBuffer instanceof Uint8Array
          ? fetched.bodyBuffer
          : Buffer.from(String(fetched.body || ""), "latin1");
      const pdfLayout = extractLayoutAwarePdfDocument(pdfBytes, {
        url: fetched.finalUrl || url,
        maxChars: 24_000,
        inflateFn: safePdfInflate,
      });
      title = pdfLayout.title || extractDomainFromUrl(fetched.finalUrl);
      fullMarkdown = pdfLayout.textMarkdown || "";
      extractedTables = pdfLayout.tables || [];
      layoutGraphSummary = pdfLayout.layoutGraphSummary;
      colpaliPatches = pdfLayout.colpaliPatches || [];
    } else if (ct.includes("application/json") || ct.includes("+json")) {
      mode = "http_json";
      try {
        const jsonPayload = JSON.parse(fetched.body);
        const formatted = formatShadowJsonToMarkdown({
          pageUrl: url,
          endpointUrl: fetched.finalUrl,
          payload: jsonPayload,
          maxChars: 24_000,
        });
        title = formatted.title || extractDomainFromUrl(fetched.finalUrl);
        fullMarkdown = formatted.textMarkdown || JSON.stringify(jsonPayload, null, 2);
      } catch {
        fullMarkdown = fetched.body;
      }
    } else if (ct.includes("text/plain") || ct.includes("text/markdown")) {
      mode = "http_text";
      fullMarkdown = fetched.body;
      title = extractDomainFromUrl(fetched.finalUrl);
    } else {
      const extracted = extractLayoutAwareHtmlDocument(fetched.body, fetched.finalUrl, 24_000);
      title = extracted.title || extractDomainFromUrl(fetched.finalUrl);
      fullMarkdown = extracted.textMarkdown || "";
      publishedDate = extracted.publishedDate || "";
      extractedTables = extracted.tables || [];
      layoutGraphSummary = extracted.layoutGraphSummary;
      colpaliPatches = extracted.colpaliPatches || [];

      // Path 3: Warm Chromium + passive Shadow API route learning on SPA / JS-gated empty shells
      if (
        enableBrowserFallback &&
        isLikelyEmptySpaHtml(fetched.body, fullMarkdown) &&
        detectBrowserCapabilityImpl().browserRunner === "playwright"
      ) {
        try {
          const browserRes = await browseExtractImpl(
            {
              url,
              workspaceId,
              maxChars: 24_000,
              timeoutMs: 12_000,
              signal,
              includeScreenshot: false,
              allowShadowReplay: false,
              allowHttpFallback: false,
            },
            { allowLoopbackForTest, shadowRouteGraph }
          );
          if (browserRes?.ok && String(browserRes.textMarkdown || "").trim().length > fullMarkdown.length) {
            mode = "chromium_spa";
            title = browserRes.title || title;
            fullMarkdown = String(browserRes.textMarkdown || "").trim();
            finalUrl = browserRes.url || finalUrl;
            if (browserRes.publishedDate) publishedDate = String(browserRes.publishedDate);
            learnedShadowRoutes = Array.isArray(browserRes.learnedShadowRoutes)
              ? browserRes.learnedShadowRoutes
              : [];
            if (Array.isArray(browserRes.tables)) extractedTables = browserRes.tables;
            if (browserRes.layoutGraphSummary) layoutGraphSummary = browserRes.layoutGraphSummary;
            if (Array.isArray(browserRes.colpaliPatches)) colpaliPatches = browserRes.colpaliPatches;
          }
        } catch (err) {
          learnedShadowRoutes = learnedShadowRoutes || [];
          void err;
        }
      }
    }

    const staticity = resolvePassageStaticityPolicy(finalUrl || url, focusQuery, nowFn());
    const pagePrf = fullMarkdown
      ? extractPromptPrfFeatures(fullMarkdown, {
          url,
          canonicalUrl: canonicalizeWebSearchUrl(finalUrl || url) || canonUrl,
          title,
          ...(publishedDate ? { publishedDate } : {}),
        })
      : null;
    const pageFingerprint = fullMarkdown ? computeContentFingerprint(fullMarkdown) : "";
    const pageCacheEntry = fullMarkdown
      ? {
          url,
          finalUrl,
          title,
          fullMarkdown,
          passageText: fullMarkdown,
          fingerprint: pageFingerprint,
          contentFingerprint: pageFingerprint,
          ...(publishedDate ? { publishedAt: publishedDate, publishedDate } : {}),
          cachedAtMs: nowFn(),
          mode,
          viaShadowApi: false,
          shadowRouteId: "",
          learnedShadowRoutes,
          ...(extractedTables.length ? { tables: extractedTables } : {}),
          ...(layoutGraphSummary ? { layoutGraphSummary } : {}),
          ...(colpaliPatches.length ? { colpaliPatches } : {}),
          ...(pagePrf ? { prfFeatures: pagePrf } : {}),
        }
      : null;
    if (enableCache && !skipCacheWrite && pageCacheEntry) {
      passageCache.set(canonUrl, pageCacheEntry, staticity.ttlMs);
    }

    const pageOut = await buildPrunedPassageResponse({
      fullMarkdown,
      url,
      finalUrl,
      title,
      focusQuery,
      maxChars,
      mode,
      viaShadowApi: false,
      learnedShadowRoutes,
      staticity,
      publishedDate,
      prfFeatures: pagePrf,
      tables: extractedTables,
      layoutGraphSummary,
      colpaliPatches,
      signal,
      skipLateInteraction,
      internalFullCapture,
    });
    if (internalFullCapture && skipCacheWrite && pageCacheEntry) {
      return {
        ...pageOut,
        _cachePayload: { key: canonUrl, value: pageCacheEntry, ttlMs: staticity.ttlMs },
      };
    }
    return pageOut;
  }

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
    const isBroadDailyCaDigest =
      pyqPlan.isDailyCurrentAffairs &&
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
    const wantsComprehensiveDailyCa = pyqPlan.isDailyCurrentAffairs && mode === "deep";
    const pyqExcludeDomains =
      pyqPlan.isPyqGrounded && !domains.length ? [...PYQ_DAILY_CA_EXCLUDED_DOMAINS] : [];
    const maxSubQueryCount = wantsComprehensiveDailyCa ? 4 : pyqPlan.isDailyCurrentAffairs ? 2 : 4;
    const plan = planParallelWebSearchQueries({ query: primaryExternalQuery, mode, domains });
    let subQueries;
    if (pyqPlan.isDailyCurrentAffairs && pyqPlan.expandedSubQueries.length > 0) {
      // Replace verbose meta-prompts ("comprehensive 20 current affairs based on pyq compendium...")
      // with crisp chapter-targeted queries to avoid wasting free-tier search credits.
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
        !pyqPlan.isDailyCurrentAffairs ||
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
      if (Array.isArray(pyqPlan.recommendedFeeds) && pyqPlan.recommendedFeeds.includes("sebi_rss")) {
        specs.push({ feedKey: "sebi_rss", provider: "sebi_rss", host: "sebi.gov.in" });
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
              .filter(h => !isPyqDailyCaNoisyHit(h, { domains, targetIsoDate: pyqPlan.targetDateIso }))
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
          // On single-SERP daily CA, probe only sub-query 0 so a 429 triggers cooldown once instead of N concurrent 429s.
          skipGemini: pyqPlan.isDailyCurrentAffairs && (hasDualPaidSerp || ((hasTavilyKey || hasExaKey) && idx > 0)),
          useNewsTopic: pyqPlan.isDailyCurrentAffairs,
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
            targetIsoDate: pyqPlan.isDailyCurrentAffairs ? pyqPlan.targetDateIso : "",
            isDailyCurrentAffairs: pyqPlan.isDailyCurrentAffairs,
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
      limit: wantsComprehensiveDailyCa ? 48 : mode === "deep" ? 14 : mode === "fast" ? 6 : 10,
    });
    const safeMerged = filterSafePublicWebHits(mergedRaw.hits, { allowLoopbackForTest });
    const pyqCleanedMergedHits = pyqPlan.isPyqGrounded
      ? safeMerged.hits.filter(h =>
          !isPyqDailyCaNoisyHit(h, {
            domains,
            targetIsoDate: pyqPlan.isDailyCurrentAffairs ? pyqPlan.targetDateIso : "",
            isDailyCurrentAffairs: pyqPlan.isDailyCurrentAffairs,
          })
        )
      : safeMerged.hits;
    const sawTavilyBackend = subResults.some(r => r?.ok && (r.backend === "tavily" || r.backend === "tavily_exa" || (Array.isArray(r.hits) && r.hits.some(h => h?.provider === "tavily"))));
    const sawExaBackend = subResults.some(r => r?.ok && (r.backend === "exa" || r.backend === "tavily_exa" || (Array.isArray(r.hits) && r.hits.some(h => h?.provider === "exa"))));
    const effectiveMergedBackend = sawTavilyBackend && sawExaBackend ? "tavily_exa" : mergedRaw.backend;
    const merged = {
      ...mergedRaw,
      backend: effectiveMergedBackend,
      hits: pyqCleanedMergedHits.length > 0 ? pyqCleanedMergedHits : safeMerged.hits,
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
    if (enableSpeculativePrefetch && plan.prefetchTargetCount > 0 && merged.hits.length > 0 && !signal?.aborted) {
      const targets = [];
      for (const h of merged.hits) {
        const check = validatePublicWebUrl(h.url, { allowLoopbackForTest });
        if (!check.ok) continue;
        targets.push(h);
        if (targets.length >= plan.prefetchTargetCount) break;
      }

      if (targets.length > 0) {
        const prefetchCtrl = new AbortController();
        const timer = setTimeout(() => prefetchCtrl.abort(new Error("Prefetch budget timeout")), 4500);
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
      maxHits: wantsComprehensiveDailyCa ? 20 : mode === "deep" ? 12 : mode === "fast" ? 6 : 8,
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
      (hasTavilyKey || hasExaKey) && geminiGroundingQuotaCooldownUntilMs > nowFn();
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
            maxHits: wantsComprehensiveDailyCa ? 20 : mode === "deep" ? 12 : 8,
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
              skipGemini: pyqPlan.isDailyCurrentAffairs && (hasTavilyKey || hasExaKey),
              useNewsTopic: pyqPlan.isDailyCurrentAffairs,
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
                targetIsoDate: pyqPlan.isDailyCurrentAffairs ? pyqPlan.targetDateIso : "",
                isDailyCurrentAffairs: pyqPlan.isDailyCurrentAffairs,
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
          limit: wantsComprehensiveDailyCa ? 48 : mode === "deep" ? 16 : 12,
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
                targetIsoDate: pyqPlan.isDailyCurrentAffairs ? pyqPlan.targetDateIso : "",
                isDailyCurrentAffairs: pyqPlan.isDailyCurrentAffairs,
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
            maxHits: wantsComprehensiveDailyCa ? 20 : mode === "deep" ? 12 : 8,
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

    if (pyqPlan.isDailyCurrentAffairs && Array.isArray(finalHits) && finalHits.length > 0) {
      const candidateHitPool =
        wantsComprehensiveDailyCa && Array.isArray(currentCandidates) && currentCandidates.length > finalHits.length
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
        maxHits: wantsComprehensiveDailyCa ? 20 : Math.min(20, Math.max(finalHits.length, 8)),
        targetIsoDate: pyqPlan.targetDateIso,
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
      const pyqCoverage = pyqPlan.isDailyCurrentAffairs
        ? buildPyqDailyCaCoverageReport(out.structuredContent.hits || [])
        : null;
      out.structuredContent.pyqCurrentAffairs = {
        isDailyCurrentAffairs: pyqPlan.isDailyCurrentAffairs,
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
      if (pyqPlan.isDailyCurrentAffairs && Array.isArray(out.content) && out.content[0]?.type === "text") {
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

  async function executeVerifyClaims(rawArgs = {}, { signal = null } = {}) {
    const parsed = normalizeVerifyArgs(rawArgs, { allowLoopbackForTest });
    if (!parsed.ok) {
      return { isError: true, content: [{ type: "text", text: parsed.error }] };
    }
    const { claims, referenceUrls, rejectedUrls } = parsed.args;
    const referenceReadErrors = [...rejectedUrls];
    const refPassages = [];
    const refHits = [];
    const seenUrls = new Set();
    const passageMap = new Map();

    if (referenceUrls.length > 0) {
      const refResults = await Promise.allSettled(
        referenceUrls.map(refUrl =>
          executeReadPassage(
            { url: refUrl, focusQuery: claims.join(" "), maxChars: 3600 },
            { signal, internalFullCapture: true }
          )
        )
      );
      refResults.forEach((item, idx) => {
        const refUrl = referenceUrls[idx];
        if (item.status === "rejected") {
          referenceReadErrors.push({ url: refUrl, reason: String(item.reason?.message || item.reason).slice(0, 160) });
          return;
        }
        const res = item.value;
        if (res?.isError) {
          referenceReadErrors.push({ url: refUrl, reason: res.content?.[0]?.text || "Read failed" });
          return;
        }
        const sc = res.structuredContent || {};
        const finalUrl = sc.finalUrl || refUrl;
        const canon = canonicalizeWebSearchUrl(finalUrl) || finalUrl;
        const fullText = String(res?._fullMarkdown || sc.passageText || "");
        seenUrls.add(canon);
        refPassages.push({ ...sc, finalUrl, passageText: fullText });
        passageMap.set(finalUrl, { title: sc.title, passageText: fullText, publishedAt: sc.publishedDate || "" });
        passageMap.set(canon, { title: sc.title, passageText: fullText, publishedAt: sc.publishedDate || "" });
        refHits.push({
          title: sc.title || extractDomainFromUrl(refUrl),
          url: finalUrl,
          canonicalUrl: canon,
          domain: extractDomainFromUrl(finalUrl),
          snippet: String(sc.passageText || "").slice(0, 260),
          quoteSpan: String(sc.quoteSpan || sc.passageText || "").slice(0, 260),
          ...(typeof sc.quoteOffset === "number" ? { quoteOffset: sc.quoteOffset } : {}),
          ...(typeof sc.quoteLength === "number" ? { quoteLength: sc.quoteLength } : {}),
          ...(sc.quoteFingerprint ? { quoteFingerprint: sc.quoteFingerprint } : {}),
          ...(sc.contentFingerprint || sc.fingerprint
            ? { contentFingerprint: String(sc.contentFingerprint || sc.fingerprint) }
            : {}),
          ...(sc.publishedDate ? { publishedAt: sc.publishedDate, publishedDate: sc.publishedDate } : {}),
          prefetched: true,
          provider: "direct_fetch",
        });
      });
    }

    // Check cached full-text chunks from earlier web_search_realtime prefetches / web_read_passage calls
    const cachedMatched = enableCache
      ? selectRelevantCachedPassagesForClaims(claims, passageCache.listValues(), { maxPassages: 4 }).filter(
          e => !seenUrls.has(e.canonicalUrl)
        )
      : [];
    for (const cEntry of cachedMatched) {
      seenUrls.add(cEntry.canonicalUrl);
      const u = cEntry.resolvedUrl;
      if (!filterSafePublicWebHits([{ url: u }], { allowLoopbackForTest }).hits.length) continue;
      const body = sanitizeWebEvidenceField(String(cEntry.fullMarkdown || ""), {
        maxChars: 12_000,
        fieldName: "cached_passage_body",
        preserveNewlines: true,
      }).cleanText;
      const pubDate = String(cEntry.publishedDate || cEntry.publishedAt || "").trim();
      const locatedSpan = locateVerbatimQuoteSpan({
        sourceText: body,
        query: claims.join(" "),
        maxChars: 240,
      });
      refPassages.push({ finalUrl: u, title: cEntry.title, passageText: body, publishedDate: pubDate });
      passageMap.set(u, { title: cEntry.title, passageText: body, publishedAt: pubDate });
      passageMap.set(cEntry.canonicalUrl, { title: cEntry.title, passageText: body, publishedAt: pubDate });
      refHits.push({
        title: cEntry.title || extractDomainFromUrl(u),
        url: u,
        canonicalUrl: cEntry.canonicalUrl,
        domain: extractDomainFromUrl(u),
        snippet: body.slice(0, 260),
        ...(locatedSpan.quoteSpan ? { quoteSpan: locatedSpan.quoteSpan } : {}),
        quoteOffset: locatedSpan.quoteOffset,
        quoteLength: locatedSpan.quoteLength,
        quoteFingerprint: locatedSpan.quoteFingerprint,
        contentFingerprint: locatedSpan.contentFingerprint,
        ...(pubDate ? { publishedAt: pubDate, publishedDate: pubDate } : {}),
        prefetched: true,
        provider: "direct_fetch",
      });
    }
    const usedCachedChunksCount = cachedMatched.length;

    // SemanticCite fast cached-chunk audit path before escalating to slow web grounding
    const baselineHits = assignWebCiteKeys(refHits);
    if (baselineHits.length > 0 && !rawArgs?.forceLiveSearch) {
      const cachedConflicts = detectWebSourceContradictions(baselineHits, passageMap, claims.join(" "));
      let llmAuditVerdicts = null;
      if (resolveKeys().length > 0 && !signal?.aborted) {
        const evidenceEntries = baselineHits.map(h => {
          const canon = canonicalizeWebSearchUrl(h.url) || h.url;
          const p = passageMap.get(h.url) || passageMap.get(canon);
          return {
            citeKey: h.citeKey,
            url: h.url,
            title: h.title,
            publishedDate: h.publishedDate || h.publishedAt || "",
            passageText: String(p?.passageText || h.quoteSpan || h.snippet || ""),
          };
        });
        const auditPrompt = buildWebClaimVerificationPrompt({
          claims,
          evidenceEntries,
          todayIso: new Date(nowFn()).toISOString().slice(0, 10),
        });
        const filterOut = await runGeminiFilterPass({
          prompt: auditPrompt,
          responseSchema: WEB_CLAIM_VERIFICATION_RESPONSE_SCHEMA,
          thinkingLevel: "HIGH",
          signal,
        });
        if (Array.isArray(filterOut?.verdicts) && filterOut.verdicts.length) {
          llmAuditVerdicts = filterOut.verdicts;
        }
      }
      const cachedAudit = auditClaimsAgainstEvidence({
        claims,
        hits: baselineHits,
        passageMap,
        conflicts: cachedConflicts,
        llmVerdicts: llmAuditVerdicts || [],
      });
      const allResolved = cachedAudit.verdicts.every(v => v.verdict !== "unverified");
      if (allResolved || referenceUrls.length > 0) {
        const promoBackend = referenceUrls.length > 0 ? "direct_fetch" : "cached_chunks";
        const kbPromotion = await maybePromoteVerifiedPassages({
          verdicts: cachedAudit.verdicts,
          hits: baselineHits,
          passageMap,
          conflicts: cachedConflicts,
          query: claims.join(" "),
          backend: promoBackend,
          reason: `web_verify_claims:${promoBackend}`,
          allowOfficialAuthorityPrefetch: false,
          signal,
        });
        return formatVerifyClaimsMcpResult({
          verdicts: cachedAudit.verdicts,
          hits: baselineHits,
          backend: promoBackend,
          referenceReadErrors,
          conflicts: cachedConflicts,
          summaryStats: cachedAudit.summaryStats,
          usedCachedChunksCount,
          kbPromotion,
          allowLoopbackForTest,
        });
      }
    }

    const verifyPrompt = [
      `Today's date: ${new Date(nowFn()).toISOString().slice(0, 10)}.`,
      "Fact-check each atomic claim below using Google Search and any provided reference excerpts.",
      "Classify each claim using SemanticCite 4-tier verdicts: supported, partially_supported, contradicted, unverified.",
      "Return ONLY valid JSON matching: {\"verdicts\":[{\"claim\":\"...\",\"verdict\":\"supported|partially_supported|contradicted|unverified\",\"confidence\":0.0,\"rationale\":\"...\",\"evidenceQuote\":\"...\",\"sourceIndices\":[1]}]}",
      refPassages.length
        ? `\nReference Excerpts:\n${refPassages.map((p, idx) => `[Ref ${idx + 1}] ${p.finalUrl}\n${String(p.passageText || "").slice(0, 2000)}`).join("\n\n")}`
        : "",
      `\nClaims:\n${claims.map((c, idx) => `${idx + 1}. ${c}`).join("\n")}`,
    ]
      .filter(Boolean)
      .join("\n");

    const geminiRes = await runGeminiGroundedSearch({ prompt: verifyPrompt, signal });
    const safeGeminiHits = geminiRes.ok
      ? filterSafePublicWebHits(geminiRes.hits, { allowLoopbackForTest }).hits
      : [];
    let combinedHits = assignWebCiteKeys([...refHits, ...safeGeminiHits]);
    let backend = geminiRes.ok ? "gemini_grounding" : refHits.length ? "direct_fetch" : "none";

    if (geminiRes.ok) {
      const jsonOut = parseJsonObjectFromText(geminiRes.answerSummary);
      const rawVerdicts = Array.isArray(jsonOut?.verdicts) ? jsonOut.verdicts : [];
      if (!rawVerdicts.length && geminiRes.answerSummary && combinedHits.length > 0) {
        const firstUrl = combinedHits[0].url;
        if (!passageMap.has(firstUrl)) {
          passageMap.set(firstUrl, { title: combinedHits[0].title, passageText: geminiRes.answerSummary });
        }
      }
      const conflicts = detectWebSourceContradictions(combinedHits, passageMap, claims.join(" "));
      const audited = auditClaimsAgainstEvidence({
        claims,
        hits: combinedHits,
        passageMap,
        conflicts,
        llmVerdicts: rawVerdicts,
      });
      const kbPromotion = await maybePromoteVerifiedPassages({
        verdicts: audited.verdicts,
        hits: combinedHits,
        passageMap,
        conflicts,
        query: claims.join(" "),
        backend,
        reason: `web_verify_claims:${backend}`,
        allowOfficialAuthorityPrefetch: false,
        signal,
      });
      return formatVerifyClaimsMcpResult({
        verdicts: audited.verdicts,
        hits: combinedHits,
        backend,
        referenceReadErrors,
        conflicts,
        summaryStats: audited.summaryStats,
        usedCachedChunksCount,
        kbPromotion,
        allowLoopbackForTest,
      });
    }

    const serpRes = await runSerpFallback({ query: claims.join(" OR "), limit: 6, signal });
    if (serpRes.ok) {
      const safeSerpHits = filterSafePublicWebHits(serpRes.hits, { allowLoopbackForTest }).hits;
      combinedHits = assignWebCiteKeys([...refHits, ...safeSerpHits]);
      backend = serpRes.backend;
    }

    if (!combinedHits.length && !refPassages.length) {
      return {
        isError: true,
        content: [
          {
            type: "text",
            text: `Unable to verify claims: ${geminiRes.error || serpRes.error || "No live evidence source available."}`,
          },
        ],
      };
    }

    const postSerpConflicts = detectWebSourceContradictions(combinedHits, passageMap, claims.join(" "));
    const audited = auditClaimsAgainstEvidence({
      claims,
      hits: combinedHits,
      passageMap,
      conflicts: postSerpConflicts,
    });
    const kbPromotion = await maybePromoteVerifiedPassages({
      verdicts: audited.verdicts,
      hits: combinedHits,
      passageMap,
      conflicts: postSerpConflicts,
      query: claims.join(" "),
      backend,
      reason: `web_verify_claims:${backend}`,
      allowOfficialAuthorityPrefetch: false,
      signal,
    });
    return formatVerifyClaimsMcpResult({
      verdicts: audited.verdicts,
      hits: combinedHits,
      backend,
      referenceReadErrors,
      conflicts: postSerpConflicts,
      summaryStats: audited.summaryStats,
      usedCachedChunksCount,
      kbPromotion,
      allowLoopbackForTest,
    });
  }

  async function executeWatchDelta(rawArgs = {}, { signal = null } = {}) {
    const ktState = enableKnowledgeTracing ? resolveKnowledgeTracingState() : null;
    const refreshQueue = ktState ? rankProactiveWatchDeltaQueue(ktState, { maxItems: 6 }) : [];
    const wantsKtQueueTarget =
      String(rawArgs?.target || "").trim().toLowerCase() === "kt_queue" ||
      (Boolean(rawArgs?.prioritizeFromRadar) && !String(rawArgs?.target || "").trim());
    const effectiveRawArgs =
      wantsKtQueueTarget && refreshQueue.length > 0
        ? {
            ...rawArgs,
            target: refreshQueue[0].recommendedQuery,
          }
        : rawArgs;
    const parsed = normalizeWatchDeltaArgs(effectiveRawArgs, { allowLoopbackForTest, nowMs: nowFn() });
    if (!parsed.ok) {
      return { isError: true, content: [{ type: "text", text: parsed.error }] };
    }
    const { target, isUrl, sinceIso } = parsed.args;
    const recencyDays =
      wantsKtQueueTarget && refreshQueue.length > 0 && !parsed.args.sinceIso
        ? refreshQueue[0].recencyDays
        : parsed.args.recencyDays;
    const warnings = [];
    if (wantsKtQueueTarget && refreshQueue.length > 0) {
      warnings.push(
        `KT/CPF/KARL proactive refresh selected "${refreshQueue[0].topic}" (priority ${refreshQueue[0].refreshPriority.toFixed(2)}, ${recencyDays}d window).`
      );
    }

    if (isUrl) {
      const canonTarget = canonicalizeWebSearchUrl(target) || target;
      const priorCachedPassage = passageCache.get(canonTarget);
      const passageRes = await executeReadPassage(
        { url: target, focusQuery: "changelog release update latest 2026", maxChars: 4800 },
        { signal, bypassCache: true, skipCacheWrite: true, internalFullCapture: true }
      );
      if (passageRes.isError) return passageRes;
      const sc = passageRes.structuredContent || {};
      const freshUrl = sc.finalUrl || target;
      const freshFullText = String(passageRes._fullMarkdown || sc.passageText || "");
      const freshPubDate = String(sc.publishedDate || sc.publishedAt || "");
      const domain = extractDomainFromUrl(freshUrl);
      const nowIso = new Date(nowFn()).toISOString();
      const urlHit = {
        title: sc.title || domain || target,
        url: freshUrl,
        domain,
        snippet: String(sc.passageText || "").slice(0, 260),
        ...(freshPubDate ? { publishedAt: freshPubDate, publishedDate: freshPubDate } : {}),
        ...(sc.quoteSpan ? { quoteSpan: sc.quoteSpan } : {}),
        ...(typeof sc.quoteOffset === "number" ? { quoteOffset: sc.quoteOffset } : {}),
        ...(typeof sc.quoteLength === "number" ? { quoteLength: sc.quoteLength } : {}),
        ...(sc.quoteFingerprint ? { quoteFingerprint: sc.quoteFingerprint } : {}),
        ...(sc.contentFingerprint || sc.fingerprint
          ? { contentFingerprint: String(sc.contentFingerprint || sc.fingerprint) }
          : {}),
        provider: "direct_fetch",
      };
      let extraHits = [];
      let backend = "direct_fetch";
      let summary = String(sc.passageText || "").slice(0, 3200);

      const searchPrompt = buildGroundedSearchPrompt({
        query: `latest updates releases changes on ${target}${sinceIso ? ` since ${sinceIso}` : ""}`,
        recencyDays,
        mode: "fast",
        domains: domain ? [domain] : [],
        todayIso: nowIso.slice(0, 10),
      });
      const geminiRes = await runGeminiGroundedSearch({ prompt: searchPrompt, domains: domain ? [domain] : [], signal });
      if (geminiRes.ok && (geminiRes.answerSummary || geminiRes.hits.length)) {
        backend = "gemini_grounding";
        extraHits = geminiRes.hits;
        if (geminiRes.answerSummary) {
          summary = `${geminiRes.answerSummary.slice(0, 1800)}\n\n### Current Page Snapshot\n${summary.slice(0, 1800)}`;
        }
      } else if (geminiRes.error) {
        warnings.push(`Search delta enrichment skipped: ${geminiRes.error}`);
      }

      const watchHits = [urlHit, ...extraHits];
      const comparePassageMap = new Map();
      comparePassageMap.set(freshUrl, {
        title: sc.title,
        passageText: freshFullText || String(sc.passageText || ""),
        publishedAt: freshPubDate,
      });
      const compareHits = [...watchHits];
      const priorText = String(priorCachedPassage?.passageText || priorCachedPassage?.fullMarkdown || "");
      const priorPubDate = String(priorCachedPassage?.publishedDate || priorCachedPassage?.publishedAt || "");
      const priorFingerprint = String(
        priorCachedPassage?.fingerprint ||
          priorCachedPassage?.contentFingerprint ||
          (priorText ? computeContentFingerprint(priorText) : "")
      );
      const freshCompareText = priorCachedPassage?.fullMarkdown ? freshFullText : String(sc.passageText || freshFullText);
      const freshCompareFp = computeContentFingerprint(freshCompareText);
      if (priorCachedPassage && priorText && priorFingerprint !== freshCompareFp) {
        const priorSyntheticUrl = `${canonTarget}${canonTarget.includes("?") ? "&" : "?"}__prior_snapshot=1`;
        compareHits.push({
          title: priorCachedPassage.title || `${domain || target} (Previous Snapshot)`,
          url: priorSyntheticUrl,
          domain,
          snippet: priorText.slice(0, 260),
          ...(priorPubDate ? { publishedAt: priorPubDate, publishedDate: priorPubDate } : {}),
          provider: "direct_fetch",
        });
        comparePassageMap.set(priorSyntheticUrl, {
          title: priorCachedPassage.title,
          passageText: priorText,
          publishedAt: priorPubDate,
        });
      }

      const watchConflicts = detectWebSourceContradictions(compareHits, comparePassageMap, "");
      const freshFacts = extractBiTemporalFactsFromText({
        text: freshFullText || String(sc.passageText || ""),
        url: freshUrl,
        title: sc.title || domain,
        publishedDate: freshPubDate,
        ingestedAt: nowIso,
      });
      const priorFacts =
        priorCachedPassage && priorText
          ? extractBiTemporalFactsFromText({
              text: priorText,
              url: freshUrl,
              title: priorCachedPassage.title || domain,
              publishedDate: priorPubDate,
              ingestedAt: priorCachedPassage.cachedAtMs
                ? new Date(priorCachedPassage.cachedAtMs).toISOString()
                : nowIso,
            })
          : [];
      const extraFacts = extraHits.slice(0, 4).flatMap(h =>
        extractBiTemporalFactsFromText({
          text: `${h.title || ""}\n${h.snippet || ""}`,
          url: h.url || "",
          title: h.title || "",
          publishedDate: String(h.publishedDate || h.publishedAt || ""),
          ingestedAt: nowIso,
        })
      );
      const temporalConflicts = watchConflicts.filter(c => c?.supersessionEdge?.isTemporalSupersession);
      const allFacts = [...priorFacts, ...freshFacts, ...extraFacts];
      const supersessions =
        allFacts.length > 0 || temporalConflicts.length > 0
          ? await maybeRecordBiTemporalSupersessions({
              facts: allFacts,
              conflictEdges: temporalConflicts,
              reason: `web_watch_delta:${backend}`,
            })
          : null;

      let cacheInvalidation = null;
      if (
        (supersessions && Array.isArray(supersessions.edges) && supersessions.edges.length > 0) ||
        temporalConflicts.length > 0
      ) {
        const olderOnlyUrls = Array.from(
          new Set(
            [
              ...(Array.isArray(supersessions?.edges) ? supersessions.edges.map(e => String(e?.older_url || "").trim()) : []),
              ...temporalConflicts.map(c => String(c?.olderUrl || "").trim()),
            ].filter(Boolean)
          )
        );
        const olderCanonSet = new Set(
          olderOnlyUrls.flatMap(u => [u, canonicalizeWebSearchUrl(u) || u].filter(Boolean))
        );
        const newerUrls = Array.from(
          new Set(
            [
              ...(Array.isArray(supersessions?.edges) ? supersessions.edges.map(e => String(e?.newer_url || "").trim()) : []),
              ...temporalConflicts.map(c => String(c?.newerUrl || "").trim()),
              freshUrl,
              canonTarget,
            ].filter(Boolean)
          )
        );
        const strictNewerUrls = newerUrls.filter(u => {
          const cu = canonicalizeWebSearchUrl(u) || u;
          return !olderCanonSet.has(u) && !olderCanonSet.has(cu);
        });
        const fallbackOlderUrls =
          olderOnlyUrls.length > 0
            ? olderOnlyUrls
            : (supersessions?.invalidatedUrls || []).filter(u => {
                const cu = canonicalizeWebSearchUrl(u) || u;
                return !strictNewerUrls.includes(u) && !strictNewerUrls.includes(cu);
              });
        cacheInvalidation = invalidateCachesForSupersession({
          urls: fallbackOlderUrls,
          excludePassageUrls: strictNewerUrls,
          factKeys: supersessions?.invalidatedFactKeys || [],
          topicTerms: supersessions?.invalidatedTopicTerms || [],
        });
        const edgeCount = Array.isArray(supersessions?.edges) ? supersessions.edges.length : temporalConflicts.length;
        warnings.push(
          `Bi-temporal supersession: recorded ${edgeCount} edge(s) in MVCC delta layer; invalidated ${cacheInvalidation.searchEntriesInvalidated} search and ${cacheInvalidation.passageEntriesInvalidated} passage cache entry(ies).`
        );
      }

      if (enableCache && passageRes._cachePayload?.key && passageRes._cachePayload?.value) {
        passageCache.set(
          passageRes._cachePayload.key,
          passageRes._cachePayload.value,
          passageRes._cachePayload.ttlMs
        );
      }

      const kbIndexDelta = maybeIngestBankingHits({
        hits: watchHits,
        query: target,
        reason: `web_watch_delta:${backend}`,
      });
      if (kbIndexDelta && kbIndexDelta.upserts > 0) {
        warnings.push(
          `Indexed ${kbIndexDelta.upserts} authoritative banking hit(s) into MVCC live KB shard (epoch ${kbIndexDelta.epoch}, total ${kbIndexDelta.totalIndexed}).`
        );
      }

      const watchOut = formatWatchDeltaMcpResult({
        target,
        sinceIso,
        recencyDays,
        isUrl: true,
        backend,
        summary,
        fingerprint: sc.fingerprint || computeContentFingerprint(sc.passageText || ""),
        hits: watchHits,
        warnings,
        conflicts: watchConflicts,
        supersessions,
        cacheInvalidation,
        refreshQueue,
        allowLoopbackForTest,
      });
      if (kbIndexDelta && watchOut?.structuredContent) {
        watchOut.structuredContent.kbIndexDelta = kbIndexDelta;
      }
      return watchOut;
    }

    const searchRes = await executeRealtimeSearch(
      {
        query: target,
        recencyDays,
        mode: wantsKtQueueTarget && refreshQueue[0]?.recommendedMode ? refreshQueue[0].recommendedMode : "balanced",
        bypassCache: true,
      },
      { signal }
    );
    if (searchRes.isError) return searchRes;
    const sc = searchRes.structuredContent || {};
    return formatWatchDeltaMcpResult({
      target,
      sinceIso,
      recencyDays,
      isUrl: false,
      backend: sc.backend || "gemini_grounding",
      summary: sc.answerSummary || sc.hits?.map(h => `- ${h.title}: ${h.snippet}`).join("\n") || "Fresh sources retrieved.",
      fingerprint: computeContentFingerprint(sc.hits?.map(h => h.url).join("|") || sc.answerSummary || ""),
      hits: sc.hits || [],
      warnings: [...warnings, ...(sc.warnings || [])],
      conflicts: sc.conflicts || [],
      supersessions: sc.supersessions || null,
      cacheInvalidation: sc.cacheInvalidation || null,
      refreshQueue,
      allowLoopbackForTest,
    });
  }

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
