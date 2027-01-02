// KB catalog, knowledge tracing, bi-temporal supersession, auto-indexing, and local hybrid search bridge.

import fs from "fs";
import path from "path";
import {
  executeServerKbTool,
  getServerMuveraProjectionTables,
  ingestServerBankingWebHits,
  promoteVerifiedServerWebPassagesAsync,
  recordServerBiTemporalSupersessions,
  recordServerMisconceptionTraps,
} from "../server-kb-tools.mjs";
import { buildKnowledgeTracingState, buildMuveraProjectionTables, extractWebTrapPatterns } from "../web/lib/search-core.mjs";
import {
  LIVE_BANKING_WEB_SHARD_ID,
  LIVE_BANKING_WEB_SHARD_PATH,
  buildBiTemporalSupersessionPlan,
  buildBiTemporalSupersessionShardItems,
  canonicalizeWebSearchUrl,
  planVerifiedWebPassagePromotion,
  shouldConsolidateWebDeltas,
} from "../web/lib/web-search-mcp-core.mjs";

export function createWebSearchKbBridge({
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
}) {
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
    } catch (err) {
      // Fall back to BM25F-only if embedding service fails, without silently hiding the error
      const msg = String(err?.message || err || "unknown error").slice(0, 200);
      console.warn(`[batchEmbedTexts] falling back to BM25F-only: ${msg}`);
    } finally {
      if (timer) clearTimeout(timer);
    }

    return clean.map(txt => (txt ? uniqueVecs[indexByText.get(txt)] || null : null));
  }

  return {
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
  };
}
