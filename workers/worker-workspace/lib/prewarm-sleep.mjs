import {
  DEFAULT_PREWARM_POLICY,
  computeIdlePrewarmBudget,
  extractPrewarmCandidates,
  mergePrewarmCacheEntries,
  normalizePrewarmCacheEntries,
  planIdlePrewarmBatch,
  selectPrewarmedEvidenceForQuery,
} from "../../../web/lib/duet-core.mjs";
import { executeMorningBriefSync } from "../../../web/lib/workspace-core.mjs";
import { sha256HexSync } from "../../../web/lib/agent-libos-core.mjs";

export function createWorkerPrewarmSleep({ collectGeminiKeys } = {}) {
  function getLastUserActivityMs() {
    try {
      const raw = this.getMeta("proact_last_user_activity_json", "null");
      const parsed = JSON.parse(raw);
      const ts = Number(parsed?.tsMs || 0);
      return Number.isFinite(ts) && ts > 0 ? ts : 0;
    } catch (err) {
      console.warn("[worker-prewarm] invalid proact_last_user_activity_json:", String(err?.message || err));
      return 0;
    }
  }

  function recordUserActivity(nowMs = Date.now(), source = "interactive") {
    const cleanTs = Number.isFinite(Number(nowMs)) && Number(nowMs) > 0 ? Math.floor(Number(nowMs)) : Date.now();
    this.setMeta(
      "proact_last_user_activity_json",
      JSON.stringify({ tsMs: cleanTs, source: String(source || "interactive").slice(0, 48) }),
      new Date(cleanTs).toISOString()
    );
    return cleanTs;
  }

  function getPrewarmBriefRecord() {
    try {
      const parsed = JSON.parse(this.getMeta("proact_prewarm_brief_json", "null"));
      if (!parsed || typeof parsed !== "object" || !parsed.brief) return null;
      return {
        brief: parsed.brief,
        focusSlot: String(parsed.focusSlot || "all").trim() || "all",
        packId: String(parsed.packId || "").trim(),
        warmedAtMs: Number(parsed.warmedAtMs || 0),
        source: String(parsed.source || "idle_prewarm"),
      };
    } catch (err) {
      console.warn("[worker-prewarm] invalid proact_prewarm_brief_json:", String(err?.message || err));
      return null;
    }
  }

  function getPrewarmedMorningBrief(
    focusSlot = "all",
    { packId = "", maxAgeMs = DEFAULT_PREWARM_POLICY.briefTtlMs, nowMs = Date.now() } = {}
  ) {
    const rec = this.getPrewarmBriefRecord();
    if (!rec?.brief) return null;
    const reqSlot = String(focusSlot || "all").trim().toLowerCase() || "all";
    const cachedSlot = String(rec.focusSlot || "all").trim().toLowerCase() || "all";
    if (reqSlot !== cachedSlot) return null;
    const cleanPack = String(packId || "").trim();
    if (cleanPack && rec.packId && cleanPack !== rec.packId) return null;
    const ageMs = nowMs - Number(rec.warmedAtMs || 0);
    if (!Number.isFinite(ageMs) || ageMs < 0 || ageMs > Math.max(30_000, Number(maxAgeMs) || DEFAULT_PREWARM_POLICY.briefTtlMs)) {
      return null;
    }
    return {
      ...rec,
      ageMs,
      prewarmed: true,
    };
  }

  function savePrewarmedMorningBrief({ brief, focusSlot = "all", packId = "", warmedAtMs = Date.now(), source = "idle_prewarm" } = {}) {
    if (!brief || typeof brief !== "object") return null;
    const cleanMs = Number.isFinite(Number(warmedAtMs)) && Number(warmedAtMs) > 0 ? Math.floor(Number(warmedAtMs)) : Date.now();
    const record = {
      brief,
      focusSlot: String(focusSlot || "all").trim() || "all",
      packId: String(packId || "").trim(),
      warmedAtMs: cleanMs,
      source: String(source || "idle_prewarm").slice(0, 48),
    };
    this.setMeta("proact_prewarm_brief_json", JSON.stringify(record), new Date(cleanMs).toISOString());
    return record;
  }

  function getPrewarmState(nowMs = Date.now()) {
    let entries = [];
    let stats = {};
    try {
      const parsedEntries = JSON.parse(this.getMeta("proact_prewarm_evidence_json", "[]"));
      entries = normalizePrewarmCacheEntries(parsedEntries, nowMs);
    } catch (err) {
      console.warn("[worker-prewarm] invalid proact_prewarm_evidence_json:", String(err?.message || err));
      entries = [];
    }
    try {
      const parsedStats = JSON.parse(this.getMeta("proact_prewarm_stats_json", "{}"));
      stats = parsedStats && typeof parsedStats === "object" ? parsedStats : {};
    } catch (err) {
      console.warn("[worker-prewarm] invalid proact_prewarm_stats_json:", String(err?.message || err));
      stats = {};
    }
    const entriesByKey = Object.fromEntries(entries.map((e) => [e.candidateKey, e]));
    return {
      entries,
      entriesByKey,
      stats: {
        lastRunAtMs: Number(stats.lastRunAtMs || 0),
        lastDecision: String(stats.lastDecision || "never"),
        lastReason: String(stats.lastReason || ""),
        budgetTier: String(stats.budgetTier || "nominal"),
        warmedCount: Number(stats.warmedCount || 0),
        cacheHits: Number(stats.cacheHits || 0),
        cacheMisses: Number(stats.cacheMisses || 0),
        budgetSkipped: Number(stats.budgetSkipped || 0),
        lastAcquiredKeys: Array.isArray(stats.lastAcquiredKeys) ? stats.lastAcquiredKeys : [],
      },
    };
  }

  function savePrewarmState({ entries = null, statsPatch = null } = {}, nowMs = Date.now()) {
    const cur = this.getPrewarmState(nowMs);
    const nowIso = new Date(nowMs).toISOString();
    const nextEntries = entries !== null ? normalizePrewarmCacheEntries(entries, nowMs) : cur.entries;
    const nextStats = statsPatch ? { ...cur.stats, ...statsPatch } : cur.stats;
    if (entries !== null) {
      this.setMeta("proact_prewarm_evidence_json", JSON.stringify(nextEntries), nowIso);
    }
    if (statsPatch) {
      this.setMeta("proact_prewarm_stats_json", JSON.stringify(nextStats), nowIso);
    }
    return { entries: nextEntries, stats: nextStats };
  }

  function recordPrewarmCacheHit(matchedKeys = [], source = "query", nowMs = Date.now()) {
    const cur = this.getPrewarmState(nowMs);
    const keySet = new Set((Array.isArray(matchedKeys) ? matchedKeys : []).map((k) => String(k || "")).filter(Boolean));
    const isHit = keySet.size > 0;
    const updatedEntries = isHit
      ? cur.entries.map((e) =>
          keySet.has(e.candidateKey)
            ? { ...e, hitCount: Number(e.hitCount || 0) + 1, lastHitAtMs: nowMs }
            : e
        )
      : null;
    this.savePrewarmState(
      {
        entries: updatedEntries,
        statsPatch: {
          cacheHits: Number(cur.stats.cacheHits || 0) + (isHit ? 1 : 0),
          cacheMisses: Number(cur.stats.cacheMisses || 0) + (isHit ? 0 : 1),
          lastHitSource: String(source || "query").slice(0, 48),
          lastHitAtMs: isHit ? nowMs : Number(cur.stats.lastHitAtMs || 0),
        },
      },
      nowMs
    );
  }

  function invalidatePrewarmCaches({ clearBrief = true, clearEvidence = false } = {}, nowMs = Date.now()) {
    const nowIso = new Date(nowMs).toISOString();
    if (clearBrief) {
      this.setMeta("proact_prewarm_brief_json", "null", nowIso);
    }
    if (clearEvidence) {
      this.setMeta("proact_prewarm_evidence_json", "[]", nowIso);
    }
  }

  function selectPrewarmedEvidence({ queryText = "", topicScope = "", maxItems = 4, nowMs = Date.now() } = {}) {
    const cur = this.getPrewarmState(nowMs);
    const briefRec = this.getPrewarmBriefRecord();
    return selectPrewarmedEvidenceForQuery({
      entries: cur.entries,
      briefCache: briefRec,
      queryText,
      topicScope,
      maxItems,
      nowMs,
    });
  }

  async function runWorkerIdlePrewarmPassAsync({ force = false, reason = "alarm_idle", nowMs = Date.now(), policy = {} } = {}) {
    if (this.idlePrewarmInFlight && !force) return this.idlePrewarmInFlight;
    const job = (async () => {
      const quotaSummary = this.getQuotaSummary(nowMs);
      const lastUserActivityMs = this.getLastUserActivityMs();
      const cal = this.getProactiveCalibration();
      const focusState = cal?.dndEnabled ? "dnd" : "idle";
      const budget = computeIdlePrewarmBudget({
        quotaSummary,
        quotaToday: null,
        lastUserActivityMs,
        focusState,
        nowMs,
        force,
        policy,
      });

      const curState = this.getPrewarmState(nowMs);
      if (!budget.allowed) {
        const statsPatch = {
          lastRunAtMs: nowMs,
          lastDecision: "skipped",
          lastReason: budget.reason,
          budgetTier: budget.tier,
          budgetSkipped: Number(curState.stats.budgetSkipped || 0) + 1,
        };
        const saved = this.savePrewarmState({ statsPatch }, nowMs);
        return {
          ok: true,
          skipped: budget.reason,
          budget,
          acquired: [],
          stats: saved.stats,
        };
      }

      const activePack = this.getActiveDomainPack("");
      const vaultedTokens = await this.resolveVaultedTokensAsync({
        packId: activePack.id,
        slotDefs: activePack.workspaceSlots,
        nowMs,
      }).catch(() => ({}));
      const hasVaultTokens = Object.keys(vaultedTokens || {}).length > 0;

      let weakRadar = { topTopics: [], mistakes: [] };
      try {
        const rOut = await this.executeWorkerKbTool("get_weak_radar_and_clusters", {}, {});
        weakRadar = {
          topTopics: rOut?.toolResult?.recurringWeakTopics || [],
          mistakes: rOut?.toolResult?.recentMistakes || [],
        };
      } catch (err) {
        console.warn("[worker-prewarm] weak radar lookup failed:", String(err?.message || err));
      }

      let scheduleDigest = null;
      try {
        const raw = this.getMeta("scheduleDigestJson", "");
        if (raw) scheduleDigest = JSON.parse(raw);
      } catch (err) {
        console.warn("[worker-prewarm] invalid scheduleDigestJson:", String(err?.message || err));
      }

      const routines = this.listRoutines();
      const followups = this.listFollowups({ status: "pending", limit: 25 });
      let reminders = [];
      try {
        reminders = this.sql
          .exec("SELECT id, thread_id AS threadId, fire_at_ms AS fireAtMs, message, status FROM reminders WHERE status = 'pending' LIMIT 25")
          .toArray();
      } catch (err) {
        console.warn("[worker-prewarm] pending reminders query failed:", String(err?.message || err));
      }
      const telemetry = this.getStudyTelemetrySnapshot();
      const intentions = this.getProspectiveIntentions();
      const recentIngestedEvents = this.listRecentIngestedEvents({ limit: 15, maxAgeMs: 24 * 3_600_000 });

      const candidates = extractPrewarmCandidates({
        scheduleDigest,
        routines,
        followups,
        reminders,
        telemetry,
        weakRadar,
        intentions,
        recentIngestedEvents,
        hasVaultTokens,
        nowMs,
        policy,
      });

      const briefRec = this.getPrewarmBriefRecord();
      const plan = planIdlePrewarmBatch({
        candidates,
        budget,
        existingEvidenceByKey: curState.entriesByKey,
        briefCache: briefRec,
        nowMs,
        policy,
      });

      const acquired = [];
      const newEntries = [];

      for (const item of plan.selected) {
        if (item.action === "morning_brief") {
          try {
            if (hasVaultTokens && budget.allowRemoteFetch) {
              const refRes = await this.refreshScheduleDigestFromVaultAsync({ force: true, packId: activePack.id });
              if (refRes?.brief) {
                acquired.push({
                  candidateKey: item.candidateKey,
                  kind: item.kind,
                  action: item.action,
                  remoteFetched: true,
                  netValue: item.netValue,
                });
              }
            } else {
              const statuses = this.getWorkspaceVaultStatusesSync({ packId: activePack.id, slotDefs: activePack.workspaceSlots, nowMs });
              const connectedSlotProfiles = Object.fromEntries(
                statuses.map((s) => [s.slot, { email: s.email, displayName: s.displayName, connected: s.connected }])
              );
              const localBrief = await executeMorningBriefSync({
                tokensMap: {},
                focusSlot: "all",
                weakTopics: weakRadar.topTopics || [],
                recentMistakes: weakRadar.mistakes || [],
                connectedSlotProfiles,
                slotDefs: activePack.workspaceSlots,
                pack: activePack,
              });
              this.savePrewarmedMorningBrief({
                brief: localBrief,
                focusSlot: "all",
                packId: activePack.id,
                warmedAtMs: nowMs,
                source: "idle_prewarm_local",
              });
              acquired.push({
                candidateKey: item.candidateKey,
                kind: item.kind,
                action: item.action,
                remoteFetched: false,
                netValue: item.netValue,
              });
            }
          } catch (err) {
            console.warn("[worker-prewarm] morning brief warm failed:", String(err?.message || err));
          }
          continue;
        }

        const snippets = [];
        const sources = [];
        try {
          const kgCtx = this.kgStore.queryRelevantGraphContext({
            query: item.queryText || item.title,
            topicScope: item.topicKey || "",
            limitEntities: 5,
            limitEpisodes: 3,
          });
          if (kgCtx?.contextText) {
            snippets.push(String(kgCtx.contextText).replace(/\s+/g, " ").trim().slice(0, 320));
            sources.push("knowledge_graph");
          }
        } catch (err) {
          console.warn("[worker-prewarm] knowledge graph query failed:", String(err?.message || err));
        }

        try {
          const kbOut = await this.executeWorkerKbTool(
            "search_kb_hybrid",
            { query: item.queryText || item.topicKey || item.title, topK: 3 },
            { filterEnabled: true }
          );
          const kbHits = kbOut?.toolResult?.results || kbOut?.toolResult?.hits || kbOut?.results || [];
          if (Array.isArray(kbHits) && kbHits.length > 0) {
            for (const h of kbHits.slice(0, 2)) {
              const title = String(h?.title || h?.relPath || h?.id || "KB Note").trim();
              const text = String(h?.snippet || h?.excerpt || h?.text || "").replace(/\s+/g, " ").trim().slice(0, 240);
              if (text || title) snippets.push(`${title}${text ? `: ${text}` : ""}`);
              if (h?.relPath || title) sources.push(String(h?.relPath || title));
            }
          }
        } catch (err) {
          console.warn("[worker-prewarm] KB hybrid warm failed:", String(err?.message || err));
        }

        try {
          const sc = this.studyChats.getCandidateChunksForSearch({
            query: item.queryText || item.topicKey || item.title,
            ftsLimit: 2,
            fallbackLimit: 0,
          });
          const scChunks = Array.isArray(sc?.chunks) ? sc.chunks.slice(0, 2) : [];
          for (const ch of scChunks) {
            const snippet = String(ch?.text || ch?.content || "").replace(/\s+/g, " ").trim().slice(0, 200);
            if (snippet) {
              snippets.push(`Prior session: ${snippet}`);
              sources.push(`study_chat:${ch?.threadId || ch?.id || "chunk"}`);
            }
          }
        } catch (err) {
          console.warn("[worker-prewarm] study chat lookup failed:", String(err?.message || err));
        }

        if (snippets.length > 0 || item.topicKey || item.title) {
          const summary = snippets.length > 0
            ? `${item.title} (${snippets.length} verified signals)`
            : `${item.title} (queued candidate ready)`;
          const entry = {
            candidateKey: item.candidateKey,
            kind: item.kind,
            title: item.title,
            topicKey: item.topicKey,
            queryText: item.queryText,
            summary,
            snippets: snippets.slice(0, 4),
            sources: Array.from(new Set(sources)).slice(0, 5),
            verified: true,
            verifiedAtMs: nowMs,
            warmedAtMs: nowMs,
            valueScore: item.valueScore,
            netValue: item.netValue,
            digest: sha256HexSync(`${item.candidateKey}|${summary}|${snippets.join("|")}`).slice(0, 24),
          };
          newEntries.push(entry);
          acquired.push({
            candidateKey: item.candidateKey,
            kind: item.kind,
            action: item.action,
            netValue: item.netValue,
            snippetCount: entry.snippets.length,
          });
        }
      }

      const mergedEntries = mergePrewarmCacheEntries(curState.entries, newEntries, nowMs);
      const statsPatch = {
        lastRunAtMs: nowMs,
        lastDecision: acquired.length > 0 ? "acquired" : plan.reason,
        lastReason: String(reason || plan.reason).slice(0, 48),
        budgetTier: budget.tier,
        warmedCount: Number(curState.stats.warmedCount || 0) + acquired.length,
        lastAcquiredKeys: acquired.map((a) => a.candidateKey),
      };
      const saved = this.savePrewarmState({ entries: mergedEntries, statsPatch }, nowMs);
      if (acquired.length > 0) {
        this.broadcast({ type: "proactive_prewarm_updated", acquiredCount: acquired.length, reason });
      }
      return {
        ok: true,
        budget,
        candidateCount: candidates.length,
        selectedCount: plan.selected.length,
        skippedFreshCount: plan.skippedFresh.length,
        skippedOverBudgetCount: plan.skippedOverBudget.length,
        acquired,
        stats: saved.stats,
      };
    })().finally(() => {
      this.idlePrewarmInFlight = null;
    });
    if (!force) this.idlePrewarmInFlight = job;
    return job;
  }

  function getPrewarmStatus(nowMs = Date.now()) {
    const st = this.getPrewarmState(nowMs);
    const briefRec = this.getPrewarmBriefRecord();
    const quota = this.getQuotaSummary(nowMs);
    const budget = computeIdlePrewarmBudget({
      quotaSummary: quota,
      quotaToday: null,
      lastUserActivityMs: this.getLastUserActivityMs(),
      focusState: this.getProactiveCalibration().dndEnabled ? "dnd" : "idle",
      nowMs,
    });
    return {
      budget,
      stats: st.stats,
      cachedEvidenceCount: st.entries.length,
      cachedKeys: st.entries.map((e) => e.candidateKey),
      briefCached: Boolean(briefRec?.brief && Number(briefRec?.warmedAtMs)),
      briefWarmedAtMs: Number(briefRec?.warmedAtMs || 0),
      briefAgeMs: briefRec?.warmedAtMs ? Math.max(0, nowMs - Number(briefRec.warmedAtMs)) : null,
    };
  }

  async function runWorkerSleepComputePassAsync({
    triggerKind = "idle_gap",
    force = false,
    threadId = "",
    topicScope = "",
    recentMessages = null,
    ingestedEvents = null,
    ignoreIdleGapCheck = false,
    nowMs = Date.now(),
  } = {}) {
    const cleanThread = String(threadId || this.lastSettledSleepContext?.threadId || "").slice(0, 80);
    const cleanTopic = String(topicScope || this.lastSettledSleepContext?.topicScope || "").slice(0, 120);
    let turns = Array.isArray(recentMessages) ? recentMessages : [];
    if (!turns.length && cleanThread) {
      try {
        const tRows = this.sql.exec("SELECT data_json FROM threads WHERE id = ?", cleanThread).toArray();
        if (tRows.length) {
          const parsed = JSON.parse(tRows[0].data_json || "{}");
          turns = Array.isArray(parsed.nodes)
            ? parsed.nodes.slice(-6).map((n) => ({ role: n.role === "model" ? "assistant" : "user", text: n.text || "" }))
            : [];
        }
      } catch (err) {
        console.warn("[worker-sleep] thread turns lookup failed:", String(err?.message || err));
      }
    }
    if (!turns.length && Array.isArray(this.lastSettledSleepContext?.messages) && this.lastSettledSleepContext.messages.length) {
      turns = this.lastSettledSleepContext.messages;
    }

    const recentEvents = Array.isArray(ingestedEvents)
      ? ingestedEvents
      : this.listRecentIngestedEvents({ limit: 12, maxAgeMs: 24 * 3_600_000 });
    let scheduleDigest = null;
    try {
      const digestRaw = this.getMeta("scheduleDigestJson", "");
      if (digestRaw) scheduleDigest = JSON.parse(digestRaw);
    } catch (err) {
      console.warn("[worker-sleep] invalid scheduleDigestJson:", String(err?.message || err));
    }
    const routines = this.listRoutines();
    const pendingFollowups = this.listFollowups({ status: "pending", limit: 6 });
    let pendingReminders = [];
    try {
      pendingReminders = this.sql
        .exec("SELECT id, thread_id, message, fire_at_ms FROM reminders WHERE status = 'pending' ORDER BY fire_at_ms ASC LIMIT 6")
        .toArray();
    } catch (err) {
      console.warn("[worker-sleep] pending reminders query failed:", String(err?.message || err));
    }
    let kgContext = "";
    try {
      kgContext =
        this.kgStore.queryRelevantGraphContext({
          query: cleanTopic || "workspace schedule recent updates",
          topicScope: cleanTopic,
          limitEntities: 8,
          limitEpisodes: 6,
        })?.contextText || "";
    } catch (err) {
      console.warn("[worker-sleep] KG context query failed:", String(err?.message || err));
    }

    let weakRadar = null;
    try {
      const telemetry = this.getStudyTelemetrySnapshot();
      weakRadar = {
        topTopics: telemetry?.weakTopics || [],
        mistakes: telemetry?.mistakes || [],
      };
    } catch (err) {
      console.warn("[worker-sleep] telemetry snapshot failed:", String(err?.message || err));
    }

    let activeRunsCount = 0;
    try {
      const rRow = this.sql.exec("SELECT COUNT(*) AS cnt FROM jobs WHERE status = 'running'").toArray()[0];
      activeRunsCount = Number(rRow?.cnt || 0);
    } catch (err) {
      console.warn("[worker-sleep] running job count failed:", String(err?.message || err));
    }

    const cal = this.getProactiveCalibration();
    const focusState = cal?.dndEnabled ? "dnd" : "idle";
    const keys = collectGeminiKeys(this.env);
    const fetcher = typeof this.env?.__FETCH_GEMINI === "function" ? this.env.__FETCH_GEMINI : fetch;

    const out = await this.sleepCompute.runPass({
      contextInput: {
        threadId: cleanThread,
        topicScope: cleanTopic,
        recentMessages: turns,
        ingestedEvents: recentEvents,
        scheduleDigest,
        kgContext,
        weakRadar,
        routines,
        pendingFollowups,
        reminders: pendingReminders,
        projectMemory: this.getMeta("projectMemory", ""),
      },
      lastUserActivityMs: ignoreIdleGapCheck ? 0 : this.getLastUserActivityMs(),
      quotaSummary: this.getQuotaSummary(nowMs),
      focusState,
      activeRunsCount,
      triggerKind,
      force: force === true,
      keys,
      cooldownTracker: this.cooldownTracker,
      fetcher,
    });

    if (out && !out.skipped) {
      this.broadcast({
        type: "sleep_compute_updated",
        triggerKind,
        inferencesCount: out.inferencesCount || 0,
        draftsCount: out.draftsCount || 0,
      });
    }
    return out;
  }

  return {
    getLastUserActivityMs,
    recordUserActivity,
    getPrewarmBriefRecord,
    getPrewarmedMorningBrief,
    savePrewarmedMorningBrief,
    getPrewarmState,
    savePrewarmState,
    recordPrewarmCacheHit,
    invalidatePrewarmCaches,
    selectPrewarmedEvidence,
    runWorkerIdlePrewarmPassAsync,
    getPrewarmStatus,
    runWorkerSleepComputePassAsync,
  };
}
