// SemanticCite claim verification and proactive watch-delta monitoring tools.

import path from "path";
import { rankProactiveWatchDeltaQueue } from "../web/lib/search-core.mjs";
import {
  WEB_CLAIM_VERIFICATION_RESPONSE_SCHEMA,
  assignWebCiteKeys,
  auditClaimsAgainstEvidence,
  buildGroundedSearchPrompt,
  buildWebClaimVerificationPrompt,
  canonicalizeWebSearchUrl,
  computeContentFingerprint,
  detectWebSourceContradictions,
  extractBiTemporalFactsFromText,
  extractDomainFromUrl,
  filterSafePublicWebHits,
  formatVerifyClaimsMcpResult,
  formatWatchDeltaMcpResult,
  locateVerbatimQuoteSpan,
  normalizeVerifyArgs,
  normalizeWatchDeltaArgs,
  sanitizeWebEvidenceField,
  selectRelevantCachedPassagesForClaims,
} from "../web/lib/web-search-mcp-core.mjs";
import { SEARCH_MODEL, parseJsonObjectFromText } from "./web-search-helpers.mjs";

export function createWebSearchVerifyWatch({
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
  getExecuteRealtimeSearch,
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
}) {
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
      let llmAuditError = "";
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
          onError: msg => {
            llmAuditError = String(msg || "").slice(0, 240);
          },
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
        const out = formatVerifyClaimsMcpResult({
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
        if (llmAuditError && out?.structuredContent) {
          out.structuredContent.llmAuditError = llmAuditError;
          out.structuredContent.usedDeterministicFallback = true;
        }
        return out;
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

    const geminiRes = await runGeminiGroundedSearch({ prompt: verifyPrompt, signal, bypassCooldown: true });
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

    const searchRes = await getExecuteRealtimeSearch()(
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


  return {
    executeVerifyClaims,
    executeWatchDelta,
  };
}
