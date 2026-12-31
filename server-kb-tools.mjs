import fs from 'fs';
import path from 'path';
import {
  ballCarving,
  buildBipartiteEntityPassageGraph,
  buildDualHypergraphIndex,
  buildMuveraProjectionTables,
  centerQueryVecs,
  decomposeQueryClauses,
  decomposeQueryClausesDetailed,
  extractWebTrapPatterns,
  hydrateFdeRouterBinarySlab,
  mergeDualHypergraphDelta,
  normalizeConfidenceLevel,
  normalizeErrorCategory,
  parseTrackTagEntries,
  runHybridSearchPipeline,
} from './web/lib/search-core.mjs';
import {
  executeKbToolCore,
  extractRelPathFromUrl as extractRelPathCore,
} from './web/lib/kb-tools-core.mjs';
import { createSnapshotMap } from './web/lib/transient-seq-core.mjs';
import { createPermArtShardRegistry } from './web/lib/permart-contree-core.mjs';
import { buildQbatAeroObservation } from './web/lib/qbat-core.mjs';
import {
  LIVE_BANKING_WEB_SHARD_ID,
  LIVE_BANKING_WEB_SHARD_PATH,
  buildBiTemporalSupersessionPlan,
  buildBiTemporalSupersessionShardItems,
  buildConsolidatedDeltaSlab,
  computeContentFingerprint,
  detectHistoricalComparisonIntent,
  filterBiTemporalFactsForQuery,
  normalizeTemporalDateIso,
  planBankingIndexDelta,
  planVerifiedWebPassagePromotion,
  shouldConsolidateWebDeltas,
} from './web/lib/web-search-mcp-core.mjs';
import {
  evaluateConsolidationRegressionGate,
  evaluateConsolidationRegressionGateAsync,
} from './web/lib/kb-eval-core.mjs';
import { logSwallowed } from './lib/error-log.mjs';

const DUAL_HYPERGRAPH_WEB_TRAPS_REL = 'tracker/dual_hypergraph_web_traps.json';
const LIVE_WEB_INDEX_STATE_REL = 'tracker/live_web_index_state.json';
const LIVE_WEB_INDEX_MAX_BYTES = 16_000_000;

const MAX_KB_ROOT_CACHE_ENTRIES = 16;
const kbCacheByRoot = new Map();

function createEmptyLiveWebIndex() {
  return {
    entriesByDocId: {},
    shardDescriptor: null,
    lastEpoch: 0,
    totalUpserts: 0,
    totalSkipped: 0,
    totalRejected: 0,
    lastIngestedAt: '',
    pendingDeltaCount: 0,
    consolidationCount: 0,
    lastConsolidatedAt: '',
    lastConsolidatedEpoch: 0,
    verifiedPromotionsCount: 0,
    rejectedPromotionsCount: 0,
    consolidatedSlab: null,
    residualTree: {},
    lastPromotionSummary: null,
    factsById: {},
    supersessionEdges: [],
    dualHypergraph: null,
    mentorRadarLoaded: false,
    mentorRadarTracks: [],
    lastRegressionEval: null,
    cachedEntityPassageGraphKey: '',
    cachedEntityPassageGraph: null,
  };
}

function readPersistedLiveWebIndexState(realRoot) {
  const trackerDir = path.resolve(realRoot, 'tracker');
  const targetPath = path.join(realRoot, LIVE_WEB_INDEX_STATE_REL);
  if (!fs.existsSync(targetPath)) return null;
  try {
    const realTarget = fs.realpathSync(targetPath);
    if (!realTarget.startsWith(trackerDir + path.sep)) return null;
    const st = fs.statSync(realTarget);
    if (!st.isFile() || st.size <= 0 || st.size > LIVE_WEB_INDEX_MAX_BYTES) return null;
    const parsed = JSON.parse(fs.readFileSync(realTarget, 'utf8'));
    if (!parsed || typeof parsed !== 'object' || parsed.version !== 1) return null;
    return parsed;
  } catch (err) {
    console.warn('[server-kb-tools] Failed to load persisted live web index state:', String(err?.message || err));
    return null;
  }
}

function stripTransientRuntimeFields(item) {
  if (!item || typeof item !== 'object') return item;
  const out = {};
  for (const [k, v] of Object.entries(item)) {
    if (k === '_bm' || k === '_bmPrep') continue;
    out[k] = v;
  }
  return out;
}

function hydrateLiveWebIndexState(state) {
  const saved = readPersistedLiveWebIndexState(state.realRoot);
  if (!saved) return false;
  const meta = state.liveWebIndex;
  const savedItems = Array.isArray(saved.shard_items)
    ? saved.shard_items.filter(it => it && typeof it === 'object').map(stripTransientRuntimeFields)
    : [];
  let hydratedEpoch = 0;
  if (savedItems.length > 0) {
    const res = state.mvccRegistry.applyShardDelta({
      idxPath: LIVE_BANKING_WEB_SHARD_PATH,
      shardId: LIVE_BANKING_WEB_SHARD_ID,
      upserts: savedItems,
      reason: 'hydrate_persisted_live_web_index',
      updatedAtMs: Date.parse(String(saved.updated_at || '')) || Date.now(),
    });
    if (res?.ok) {
      hydratedEpoch = Number(res.epoch || 0);
    }
  }
  const counters = saved.counters && typeof saved.counters === 'object' ? saved.counters : {};
  meta.entriesByDocId = saved.entries_by_doc_id && typeof saved.entries_by_doc_id === 'object' ? saved.entries_by_doc_id : {};
  meta.shardDescriptor = saved.shard_descriptor && typeof saved.shard_descriptor === 'object' ? saved.shard_descriptor : null;
  meta.consolidatedSlab = saved.consolidated_slab && typeof saved.consolidated_slab === 'object' ? saved.consolidated_slab : null;
  meta.residualTree = saved.residual_tree && typeof saved.residual_tree === 'object' ? saved.residual_tree : {};
  meta.lastPromotionSummary = saved.last_promotion_summary && typeof saved.last_promotion_summary === 'object' ? saved.last_promotion_summary : null;
  meta.lastRegressionEval = saved.last_regression_eval && typeof saved.last_regression_eval === 'object' ? saved.last_regression_eval : null;
  meta.factsById = saved.facts_by_id && typeof saved.facts_by_id === 'object' ? saved.facts_by_id : {};
  meta.supersessionEdges = Array.isArray(saved.supersession_edges) ? saved.supersession_edges.slice(0, 500) : [];
  meta.lastEpoch = Math.max(Number(counters.lastEpoch || 0), hydratedEpoch);
  meta.totalUpserts = Math.max(0, Number(counters.totalUpserts || 0));
  meta.totalSkipped = Math.max(0, Number(counters.totalSkipped || 0));
  meta.totalRejected = Math.max(0, Number(counters.totalRejected || 0));
  meta.verifiedPromotionsCount = Math.max(0, Number(counters.verifiedPromotionsCount || 0));
  meta.rejectedPromotionsCount = Math.max(0, Number(counters.rejectedPromotionsCount || 0));
  meta.pendingDeltaCount = Math.max(0, Number(counters.pendingDeltaCount || 0));
  meta.consolidationCount = Math.max(0, Number(counters.consolidationCount || 0));
  meta.lastConsolidatedAt = String(counters.lastConsolidatedAt || '');
  meta.lastConsolidatedEpoch = Math.max(0, Number(counters.lastConsolidatedEpoch || 0));
  meta.lastIngestedAt = String(counters.lastIngestedAt || '');
  meta.cachedEntityPassageGraphKey = '';
  meta.cachedEntityPassageGraph = null;
  return true;
}

function persistLiveWebIndexState(state) {
  const trackerDir = path.resolve(state.realRoot, 'tracker');
  const targetPath = path.join(state.realRoot, LIVE_WEB_INDEX_STATE_REL);
  let shardItems = [];
  const snap = state.mvccRegistry.beginSnapshot();
  try {
    const mat = state.mvccRegistry.materializeShardSnapshot(LIVE_BANKING_WEB_SHARD_PATH, null, snap);
    if (Array.isArray(mat?.items)) shardItems = mat.items.map(stripTransientRuntimeFields);
  } finally {
    snap.release();
  }
  const meta = state.liveWebIndex;
  const payload = {
    version: 1,
    updated_at: new Date().toISOString(),
    shard_path: LIVE_BANKING_WEB_SHARD_PATH,
    shard_id: LIVE_BANKING_WEB_SHARD_ID,
    shard_items: shardItems,
    entries_by_doc_id: meta.entriesByDocId || {},
    shard_descriptor: meta.shardDescriptor || null,
    consolidated_slab: meta.consolidatedSlab || null,
    residual_tree: meta.residualTree || {},
    last_promotion_summary: meta.lastPromotionSummary || null,
    last_regression_eval: meta.lastRegressionEval || null,
    facts_by_id: meta.factsById || {},
    supersession_edges: Array.isArray(meta.supersessionEdges) ? meta.supersessionEdges.slice(0, 500) : [],
    counters: {
      lastEpoch: meta.lastEpoch || 0,
      totalUpserts: meta.totalUpserts || 0,
      totalSkipped: meta.totalSkipped || 0,
      totalRejected: meta.totalRejected || 0,
      verifiedPromotionsCount: meta.verifiedPromotionsCount || 0,
      rejectedPromotionsCount: meta.rejectedPromotionsCount || 0,
      pendingDeltaCount: meta.pendingDeltaCount || 0,
      consolidationCount: meta.consolidationCount || 0,
      lastConsolidatedAt: meta.lastConsolidatedAt || '',
      lastConsolidatedEpoch: meta.lastConsolidatedEpoch || 0,
      lastIngestedAt: meta.lastIngestedAt || '',
    },
  };
  const tmpPath = `${targetPath}.${process.pid}.${Date.now()}.${Math.random().toString(36).slice(2, 8)}.tmp`;
  try {
    const serialized = JSON.stringify(payload);
    if (Buffer.byteLength(serialized, 'utf8') > LIVE_WEB_INDEX_MAX_BYTES) {
      console.warn('[server-kb-tools] Skipping live web index persist: payload exceeds byte limit.');
      return false;
    }
    fs.mkdirSync(trackerDir, { recursive: true });
    fs.writeFileSync(tmpPath, serialized, 'utf8');
    fs.renameSync(tmpPath, targetPath);
    return true;
  } catch (err) {
    try {
      if (fs.existsSync(tmpPath)) fs.unlinkSync(tmpPath);
    } catch (unlinkErr) {
      void String(unlinkErr);
    }
    console.warn('[server-kb-tools] Failed to persist live web index state:', String(err?.message || err));
    return false;
  }
}

export function persistServerLiveWebIndexState(rootDir = process.cwd()) {
  const state = getRootState(rootDir);
  return persistLiveWebIndexState(state);
}

export function resetServerKbCacheForTest(rootDir = '') {
  if (!rootDir) {
    kbCacheByRoot.clear();
    return;
  }
  try {
    kbCacheByRoot.delete(fs.realpathSync(rootDir));
  } catch {
    kbCacheByRoot.delete(path.resolve(rootDir));
  }
}

function getRootState(rootDir) {
  const realRoot = fs.realpathSync(rootDir);
  if (!kbCacheByRoot.has(realRoot)) {
    const state = {
      realRoot,
      catalog: null,
      dataJson: null,
      fdeRouter: null,
      fdeTables: null,
      shards: createSnapshotMap(),
      vecShards: createSnapshotMap(),
      mvccRegistry: createPermArtShardRegistry(),
      queryVecCache: new Map(),
      packs: new Map(),
      liveWebIndex: createEmptyLiveWebIndex(),
    };
    hydrateLiveWebIndexState(state);
    if (kbCacheByRoot.size >= MAX_KB_ROOT_CACHE_ENTRIES) {
      const oldest = kbCacheByRoot.keys().next().value;
      if (oldest !== undefined) kbCacheByRoot.delete(oldest);
    }
    kbCacheByRoot.set(realRoot, state);
  }
  return kbCacheByRoot.get(realRoot);
}

export function getServerMuveraProjectionTables(rootDir = process.cwd()) {
  const state = getRootState(rootDir);
  const catalog = loadCatalog(state);
  loadFdeRouter(state, catalog);
  if (!state.fdeTables) {
    state.fdeTables = buildMuveraProjectionTables({ mrl_dim: 256, reps: 8, ksim: 4, proj: 8 });
  }
  return state.fdeTables;
}

export function applyServerKbShardDelta(rootDir = process.cwd(), delta = {}) {
  const state = getRootState(rootDir);
  const res = state.mvccRegistry.applyShardDelta(delta);
  const cleanIdx = String(delta?.idxPath || delta?.shardId || delta?.id || delta?.path || '')
    .trim()
    .replace(/^\/+/, '');
  if (res?.ok && (cleanIdx === LIVE_BANKING_WEB_SHARD_PATH || cleanIdx === LIVE_BANKING_WEB_SHARD_ID)) {
    state.liveWebIndex.lastEpoch = res.epoch;
    state.liveWebIndex.pendingDeltaCount += 1;
    state.liveWebIndex.lastIngestedAt = new Date(delta?.updatedAtMs || Date.now()).toISOString();
    if (delta?.persist !== false && delta?.skipPersist !== true) {
      persistLiveWebIndexState(state);
    }
  }
  return res;
}

function filterShardItemsBiTemporal(sh, { effectiveAsOf = '', allowSuperseded = false } = {}) {
  if (!sh || !Array.isArray(sh.items)) return sh;
  if (allowSuperseded && !effectiveAsOf) return sh;
  const hasTemporalItems = sh.items.some(
    it => it && (it.is_current === false || typeof it.valid_from === 'string')
  );
  if (!hasTemporalItems) return sh;
  const filtered = sh.items.filter(it => {
    if (!it || (it.is_current === undefined && typeof it.valid_from !== 'string')) return true;
    if (effectiveAsOf) {
      if (it.valid_from && it.valid_from > effectiveAsOf) return false;
      if (it.valid_to && effectiveAsOf >= it.valid_to) return false;
      return true;
    }
    return it.is_current !== false;
  });
  if (filtered.length === sh.items.length) return sh;
  const { _flix: _droppedFlix, _flixRuntime: _droppedFlixRuntime, ...rest } = sh;
  return { ...rest, items: filtered };
}

function goldenHitToPipelineItem(h, idx, sourceKind) {
  const id = String(h?.doc_id || h?.docId || h?.id || h?.url || `${sourceKind}-${idx + 1}`);
  const summary = String(h?.summary || h?.snippet || h?.text || '').trim();
  const markdown = String(h?.markdown || '').trim();
  const exam = String(h?.syllabusMeta?.exam || h?.exam || '').trim();
  const stage = String(h?.syllabusMeta?.stage || h?.stage || '').trim();
  const subject = String(h?.syllabusMeta?.subject || h?.subject || '').trim();
  const isSuperseded = Boolean(
    h?.isSuperseded === true ||
      h?.is_current === false ||
      h?.isCurrent === false ||
      (h?.valid_to && String(h.valid_to).trim() !== '' && h?.is_current !== true)
  );
  const title = String(h?.title || '').trim();
  const kwRaw = Array.isArray(h?.keywords)
    ? h.keywords
    : `${title} ${summary}`
        .toLowerCase()
        .split(/[^a-z0-9%]+/)
        .filter(w => w.length >= 2)
        .slice(0, 18);
  return {
    doc_id: id,
    id,
    url: String(h?.url || `golden://${id}`),
    title,
    summary: summary || markdown.slice(0, 320),
    snippet: summary,
    quote_span: String(h?.quoteSpan || summary.slice(0, 320)),
    markdown: markdown || summary,
    ...(exam ? { exam } : {}),
    ...(stage ? { stage } : {}),
    ...(subject ? { subject } : {}),
    ...(Array.isArray(h?.syllabus_nodes) ? { syllabus_nodes: h.syllabus_nodes } : {}),
    authority_tier: h?.authorityTier || h?.authority_tier || 'standard',
    authority_score: h?.authorityScore ?? h?.authority_score,
    is_current: !isSuperseded,
    is_superseded: isSuperseded,
    ...(h?.valid_from ? { valid_from: h.valid_from } : {}),
    ...(h?.valid_to ? { valid_to: h.valid_to } : {}),
    ...(h?.publishedAt || h?.published_date || h?.effective_date
      ? { date: String(h.publishedAt || h.published_date || h.effective_date) }
      : {}),
    ...(h?.rawChars ?? h?.raw_chars ? { raw_chars: Number(h.rawChars ?? h.raw_chars) } : {}),
    ...(h?.prunedChars ?? h?.pruned_chars ? { pruned_chars: Number(h.prunedChars ?? h.pruned_chars) } : {}),
    keywords: kwRaw,
    _goldenSource: sourceKind,
  };
}

function pipelineItemToGoldenHit(it) {
  const id = String(it?.doc_id || it?.id || it?.url || '');
  const isSuperseded = Boolean(it?.is_superseded === true || it?.is_current === false);
  return {
    id,
    docId: id,
    url: String(it?.url || ''),
    title: String(it?.title || ''),
    snippet: String(it?.snippet || it?.summary || ''),
    quoteSpan: String(it?.quote_span || it?.snippet || it?.summary || '').slice(0, 320),
    markdown: String(it?.markdown || it?.summary || ''),
    exam: it?.exam || undefined,
    stage: it?.stage || undefined,
    subject: it?.subject || undefined,
    authorityTier: it?.authority_tier || undefined,
    authorityScore: it?.authority_score,
    isCurrent: !isSuperseded,
    isSuperseded,
    publishedAt: it?.date || '',
    rawChars: it?.raw_chars,
    prunedChars: it?.pruned_chars,
  };
}

export function createLivePipelineGoldenRetriever(candidateItems = []) {
  const normCandidates = (Array.isArray(candidateItems) ? candidateItems : []).map((it, idx) =>
    goldenHitToPipelineItem(it, idx, 'candidate')
  );
  return async (gCase) => {
    const fixtureItems = (Array.isArray(gCase?.fixturePool) ? gCase.fixturePool : []).map((h, idx) =>
      goldenHitToPipelineItem(h, idx, 'fixture')
    );
    const combinedItems = [...fixtureItems, ...normCandidates];
    const shardId = 'golden_eval';
    const idxPath = '_ai_bundles/idx/golden_eval.json';
    const shard = filterShardItemsBiTemporal(
      { shard_id: shardId, idx_path: idxPath, items: combinedItems },
      { effectiveAsOf: '', allowSuperseded: false }
    );
    const catalog = {
      topics: [],
      general_shards: [{ shard_id: shardId, idx_path: idxPath, units_count: shard.items.length }],
      global_df: {},
      total_units: shard.items.length,
    };
    const out = await runHybridSearchPipeline(
      {
        query: gCase.query,
        intent: 'search',
        exam: gCase.targetExam,
        activeExam: gCase.targetExam,
        stage: gCase.targetStage,
        curriculumStrict: false,
        includeMisc: false,
        topKCutoff: 12,
        cduTopN: 6,
        maxCdus: 6,
        filterEnabled: false,
        enableResidualHop: false,
      },
      {
        loadBootstrap: () => ({ catalog, fdeRouter: { entries: [] }, fdeTables: null, sessions: [] }),
        loadShards: () => {},
        getShard: p => (String(p).replace(/^\/+/, '') === idxPath ? shard : null),
        getVecShard: () => null,
      }
    );
    const candidates = Array.isArray(out?.candidates) ? out.candidates : [];
    const seen = new Set();
    const mapped = [];
    for (const c of candidates) {
      const it = c?.it;
      if (!it) continue;
      // Production AuthGR suppression: low-trust SEO spam is excluded from promoted/served golden hits.
      if (String(it.authority_tier || '').toLowerCase() === 'low_trust_seo') continue;
      const id = String(it.doc_id || it.id || it.url || '');
      if (!id || seen.has(id)) continue;
      seen.add(id);
      mapped.push({
        hit: pipelineItemToGoldenHit(it),
        score: Number(c?.rrf || c?.score || c?.bm || 0),
        auth: Number(it.authority_score ?? (it.authority_tier === 'primary_authority' ? 0.92 : 0.55)),
      });
    }
    // Keep genuine pipeline ranking, using AuthGR authority only to break near-ties.
    mapped.sort((a, b) => {
      const diff = b.score - a.score;
      if (Math.abs(diff) > 0.002) return diff;
      return b.auth - a.auth;
    });
    return mapped.slice(0, 5).map(m => m.hit);
  };
}

function recordLastRegressionEval(state, regressionEval, evalMode) {
  state.liveWebIndex.lastRegressionEval = {
    evalMode,
    gatePassed: regressionEval.gatePassed,
    evaluatedAt: regressionEval.evaluatedAt,
    candidateItemCount: regressionEval.candidateItemCount,
    directDefectCount: regressionEval.directDefectCount,
    directDefects: regressionEval.directDefects,
    gateFailures: regressionEval.gateFailures,
    summaryLine: regressionEval.summaryLine,
    passRatePct: regressionEval.suiteReport.passRatePct,
    curriculumLeakageRate: regressionEval.suiteReport.curriculumLeakageRate,
    staleFactErrorRate: regressionEval.suiteReport.staleFactErrorRate,
    tableCellExactMatch: regressionEval.suiteReport.tableCellExactMatch,
    distractorResilience: regressionEval.suiteReport.distractorResilience,
    meanCompressionPct: regressionEval.suiteReport.meanCompressionPct,
    meanTermRetention: regressionEval.suiteReport.meanTermRetention,
  };
}

function buildBlockedConsolidationResult(prevVersion, pendingDeltaCount, regressionEval, evalMode) {
  return {
    ok: false,
    blockedByRegressionGate: true,
    activeSlabVersion: prevVersion,
    pendingDeltaCount,
    evalMode,
    gateFailures: regressionEval.gateFailures,
    directDefects: regressionEval.directDefects,
    summaryLine: regressionEval.summaryLine,
    regressionEval,
  };
}

function finalizeServerKbConsolidation(state, mvccRes, {
  shouldRebuildSlab,
  hasMaterialized,
  materializedItems,
  prevVersion,
  nowMs,
  opts,
  regressionEval,
  evalMode,
}) {
  let webSlab = null;
  if (shouldRebuildSlab && hasMaterialized) {
    if (materializedItems.length > 0 || opts?.forceWebSlab === true) {
      const built = buildConsolidatedDeltaSlab({
        items: materializedItems,
        existingEntriesByDocId: state.liveWebIndex.entriesByDocId,
        prevSlabVersion: prevVersion,
        nowMs,
      });
      state.liveWebIndex.consolidatedSlab = built;
      state.liveWebIndex.residualTree = built.residualTree;
      state.liveWebIndex.shardDescriptor = built.shardDescriptor;
      state.liveWebIndex.pendingDeltaCount = 0;
      state.liveWebIndex.consolidationCount += 1;
      state.liveWebIndex.lastConsolidatedAt = built.consolidatedAt;
      state.liveWebIndex.lastConsolidatedEpoch = mvccRes.epoch;
      if (opts?.persist !== false) {
        persistLiveWebIndexState(state);
      }
      webSlab = {
        slabVersion: built.slabVersion,
        docCount: built.docCount,
        verifiedDocCount: built.verifiedDocCount,
        embeddedCount: built.embeddedCount,
        muveraFdeCount: built.muveraFdeCount,
        lshBucketCount: built.lshBucketCount,
        residualTopicsCount: Object.keys(built.residualTree).length,
        pcaSummary: built.pcaSummary,
        consolidatedAt: built.consolidatedAt,
      };
    }
  }
  return {
    ...mvccRes,
    ...(evalMode ? { evalMode } : {}),
    ...(webSlab ? { webSlab } : {}),
    ...(regressionEval ? { regressionEval } : {}),
  };
}

function prepareConsolidationSnapshot(state, opts = {}) {
  const shouldRebuildSlab =
    opts?.rebuildWebSlab !== false &&
    (state.liveWebIndex.pendingDeltaCount > 0 ||
      Object.keys(state.liveWebIndex.entriesByDocId || {}).length > 0 ||
      opts?.forceWebSlab === true);
  let materializedItems = [];
  let hasMaterialized = false;
  const nowMs = Number(opts?.nowMs || Date.now()) || Date.now();
  const prevVersion = Number(state.liveWebIndex.consolidatedSlab?.slabVersion || 0);
  if (shouldRebuildSlab) {
    const snap = state.mvccRegistry.beginSnapshot();
    let materialized = null;
    try {
      materialized = state.mvccRegistry.materializeShardSnapshot(LIVE_BANKING_WEB_SHARD_PATH, null, snap);
    } finally {
      snap.release();
    }
    materializedItems = Array.isArray(materialized?.items) ? materialized.items : [];
    hasMaterialized = true;
  }
  return { shouldRebuildSlab, materializedItems, hasMaterialized, nowMs, prevVersion };
}

export function consolidateServerKbDeltas(rootDir = process.cwd(), opts = {}) {
  const state = getRootState(rootDir);
  const { shouldRebuildSlab, materializedItems, hasMaterialized, nowMs, prevVersion } =
    prepareConsolidationSnapshot(state, opts);
  let regressionEval = null;
  let evalMode = null;

  if (
    shouldRebuildSlab &&
    (materializedItems.length > 0 || opts?.forceWebSlab === true) &&
    opts?.skipRegressionGate !== true
  ) {
    evalMode = typeof opts?.regressionRetrieve === 'function' ? 'custom' : 'default_retriever';
    const previousSlabItems = Object.values(state.liveWebIndex.entriesByDocId || {});
    regressionEval = evaluateConsolidationRegressionGate({
      slabItems: materializedItems,
      previousSlabItems,
      thresholds: opts?.regressionThresholds,
      retrieve: opts?.regressionRetrieve,
      nowMs,
    });
    recordLastRegressionEval(state, regressionEval, evalMode);
    if (
      !regressionEval.gatePassed &&
      opts?.blockOnRegression !== false &&
      opts?.forceReplaceOnRegression !== true
    ) {
      if (opts?.persist !== false) {
        persistLiveWebIndexState(state);
      }
      return buildBlockedConsolidationResult(
        prevVersion,
        state.liveWebIndex.pendingDeltaCount,
        regressionEval,
        evalMode
      );
    }
  }

  const mvccRes = state.mvccRegistry.consolidate(opts);
  return finalizeServerKbConsolidation(state, mvccRes, {
    shouldRebuildSlab,
    hasMaterialized,
    materializedItems,
    prevVersion,
    nowMs,
    opts,
    regressionEval,
    evalMode,
  });
}

export async function consolidateServerKbDeltasAsync(rootDir = process.cwd(), opts = {}) {
  const state = getRootState(rootDir);
  const { shouldRebuildSlab, materializedItems, hasMaterialized, nowMs, prevVersion } =
    prepareConsolidationSnapshot(state, opts);
  let regressionEval = null;
  let evalMode = null;

  if (
    shouldRebuildSlab &&
    (materializedItems.length > 0 || opts?.forceWebSlab === true) &&
    opts?.skipRegressionGate !== true
  ) {
    const useCustom = typeof opts?.regressionRetrieve === 'function';
    const useLivePipeline = !useCustom && opts?.useLivePipelineGate !== false;
    evalMode = useCustom ? 'custom' : useLivePipeline ? 'live_pipeline' : 'default_retriever';
    const retrieveFn = useCustom
      ? opts.regressionRetrieve
      : useLivePipeline
        ? createLivePipelineGoldenRetriever(materializedItems)
        : undefined;
    const previousSlabItems = Object.values(state.liveWebIndex.entriesByDocId || {});
    regressionEval = await evaluateConsolidationRegressionGateAsync({
      slabItems: materializedItems,
      previousSlabItems,
      thresholds: opts?.regressionThresholds,
      retrieve: retrieveFn,
      nowMs,
    });
    recordLastRegressionEval(state, regressionEval, evalMode);
    if (
      !regressionEval.gatePassed &&
      opts?.blockOnRegression !== false &&
      opts?.forceReplaceOnRegression !== true
    ) {
      if (opts?.persist !== false) {
        persistLiveWebIndexState(state);
      }
      return buildBlockedConsolidationResult(
        prevVersion,
        state.liveWebIndex.pendingDeltaCount,
        regressionEval,
        evalMode
      );
    }
  }

  const mvccRes = state.mvccRegistry.consolidate(opts);
  return finalizeServerKbConsolidation(state, mvccRes, {
    shouldRebuildSlab,
    hasMaterialized,
    materializedItems,
    prevVersion,
    nowMs,
    opts,
    regressionEval,
    evalMode,
  });
}

export function getServerKbMvccStats(rootDir = process.cwd()) {
  const state = getRootState(rootDir);
  const allFacts = Object.values(state.liveWebIndex.factsById || {});
  return {
    ...state.mvccRegistry.getStats(),
    cachedShards: state.shards.size,
    cachedVecShards: state.vecShards.size,
    pendingWebDeltas: state.liveWebIndex.pendingDeltaCount,
    webSlabVersion: state.liveWebIndex.consolidatedSlab?.slabVersion || 0,
    factsTotal: allFacts.length,
    factsCurrent: allFacts.filter(f => f && f.is_current !== false).length,
    factsSuperseded: allFacts.filter(f => f && f.is_current === false).length,
    supersessionEdgesCount: (state.liveWebIndex.supersessionEdges || []).length,
    lastRegressionEval: state.liveWebIndex.lastRegressionEval || null,
    recentDeltas: state.mvccRegistry.getRecentDeltas(12),
  };
}

export function recordServerBiTemporalSupersessions(rootDir = process.cwd(), payload = {}, opts = {}) {
  const state = getRootState(rootDir);
  const nowMs = Number(opts.nowMs || payload.nowMs || Date.now()) || Date.now();
  const nowIso = String(opts.nowIso || payload.nowIso || new Date(nowMs).toISOString());
  const reason = String(payload.reason || opts.reason || 'bi_temporal_supersession');

  const plan = buildBiTemporalSupersessionPlan({
    facts: payload.facts || [],
    existingFactsById: state.liveWebIndex.factsById || {},
    conflictEdges: payload.conflictEdges || payload.conflicts || [],
    nowMs,
    nowIso,
    reason,
  });

  const shardItems = buildBiTemporalSupersessionShardItems({ plan, nowIso });
  let appliedEpoch = state.liveWebIndex.lastEpoch;
  if (shardItems.length > 0) {
    // Non-destructive write: never pass `deletes` — superseded facts are closed via valid_to & is_current: false
    const res = applyServerKbShardDelta(rootDir, {
      idxPath: LIVE_BANKING_WEB_SHARD_PATH,
      shardId: LIVE_BANKING_WEB_SHARD_ID,
      upserts: shardItems,
      reason,
      updatedAtMs: nowMs,
      skipPersist: true,
    });
    appliedEpoch = res.epoch;
    state.liveWebIndex.factsById = plan.nextFactsById;
    for (const item of shardItems) {
      if (!item.doc_id) continue;
      state.liveWebIndex.entriesByDocId[item.doc_id] = {
        docId: item.doc_id,
        fingerprint: item.fingerprint,
        date: item.date,
        effectiveDate: item.effective_date,
        subject: item.subject,
        stage: item.stage,
        stageMask: item.stage_mask,
        syllabusNodes: item.syllabus_nodes,
        syllabusMask: item.syllabus_mask,
        keywords: item.keywords,
        authorityTier: item.authority_tier,
        verified: true,
        hasEmbedding: false,
      };
    }
    const existingEdgeIds = new Set((state.liveWebIndex.supersessionEdges || []).map(e => e.edgeId));
    for (const edge of plan.edges) {
      if (!existingEdgeIds.has(edge.edgeId)) {
        state.liveWebIndex.supersessionEdges.unshift(edge);
        existingEdgeIds.add(edge.edgeId);
      }
    }
    if (state.liveWebIndex.supersessionEdges.length > 500) {
      state.liveWebIndex.supersessionEdges.length = 500;
    }
  } else {
    state.liveWebIndex.factsById = plan.nextFactsById;
  }

  let persistedState = false;
  if (opts.persist !== false && (shardItems.length > 0 || plan.upsertedFacts.length > 0 || plan.invalidatedFacts.length > 0)) {
    persistedState = persistLiveWebIndexState(state);
  }

  const allFacts = Object.values(state.liveWebIndex.factsById || {});
  const currentFacts = allFacts.filter(f => f && f.is_current !== false).length;
  const supersededFacts = allFacts.filter(f => f && f.is_current === false).length;

  return {
    ok: true,
    epoch: appliedEpoch,
    edges: plan.edges,
    invalidatedCount: plan.invalidatedFacts.length,
    invalidatedFactIds: plan.invalidatedFacts.map(f => f.factId),
    upsertedCount: plan.upsertedFacts.length,
    upsertedFactIds: plan.upsertedFacts.map(f => f.factId),
    invalidatedUrls: plan.invalidatedUrls,
    invalidatedFactKeys: plan.invalidatedFactKeys,
    invalidatedTopicTerms: plan.invalidatedTopicTerms,
    totalFacts: allFacts.length,
    currentFacts,
    supersededFacts,
    shardItemsWritten: shardItems.length,
    persistedState,
  };
}

export function queryServerBiTemporalFacts(rootDir = process.cwd(), opts = {}) {
  const state = getRootState(rootDir);
  const allFacts = Object.values(state.liveWebIndex.factsById || {});
  return filterBiTemporalFactsForQuery({
    facts: allFacts,
    query: String(opts.query || ''),
    asOfDate: String(opts.asOfDate || ''),
    includeSuperseded: opts.includeSuperseded,
  });
}

function normalizePersistedWebTrapForNode(raw) {
  if (!raw || typeof raw !== 'object') return null;
  const trapText = String(raw.trapText || raw.trap_text || '').trim();
  if (!trapText) return null;
  const topic = String(raw.topic || 'General').trim();
  const normalizedTopic = String(raw.normalizedTopic || raw.normalized_topic || topic).toLowerCase().trim() || 'general';
  const pairSource = String(raw.pairSource || raw.pair_source || '').trim();
  const pairTarget = String(raw.pairTarget || raw.pair_target || '').trim();
  const linkedConcepts = Array.isArray(raw.linkedConcepts)
    ? raw.linkedConcepts
    : Array.isArray(raw.tokens)
      ? raw.tokens
      : [];
  return {
    id: String(raw.id || ''),
    subject: String(raw.subject || 'general awareness'),
    topic,
    normalizedTopic,
    errorType: normalizeErrorCategory(String(raw.errorType || raw.error_type || '')),
    trapText,
    pairSource,
    pairTarget,
    sourceUrl: String(raw.sourceUrl || raw.source_url || ''),
    sourceTitle: String(raw.sourceTitle || raw.source_title || ''),
    date: String(raw.date || '').slice(0, 10),
    linkedConcepts: linkedConcepts.map(String),
    occurrences: Math.max(1, Number(raw.occurrences || 1) || 1),
  };
}

function loadPersistedDualHypergraphWebTraps(realRoot) {
  const raw = readAllowedFile(realRoot, DUAL_HYPERGRAPH_WEB_TRAPS_REL);
  if (!raw) return [];
  try {
    const parsed = JSON.parse(raw);
    const arr = Array.isArray(parsed)
      ? parsed
      : Array.isArray(parsed?.web_traps)
        ? parsed.web_traps
        : Array.isArray(parsed?.webTraps)
          ? parsed.webTraps
          : [];
    return arr.map(normalizePersistedWebTrapForNode).filter(Boolean);
  } catch (_err) { logSwallowed('server-kb-tools:L825', _err); return []; }
}

function persistDualHypergraphWebTraps(realRoot, dualHypergraph) {
  const traps = Array.isArray(dualHypergraph?.webTraps) ? dualHypergraph.webTraps : [];
  const targetPath = path.join(realRoot, DUAL_HYPERGRAPH_WEB_TRAPS_REL);
  const trackerDir = path.dirname(targetPath);
  const payload = {
    version: 1,
    updated_at: new Date().toISOString(),
    web_traps: traps.map(t => ({
      id: String(t.id || ''),
      subject: String(t.subject || ''),
      topic: String(t.topic || ''),
      normalized_topic: String(t.normalizedTopic || ''),
      error_type: String(t.errorType || 'Conceptual'),
      trap_text: String(t.trapText || ''),
      pair_source: String(t.pairSource || ''),
      pair_target: String(t.pairTarget || ''),
      source_url: String(t.sourceUrl || ''),
      source_title: String(t.sourceTitle || ''),
      date: String(t.date || '').slice(0, 10),
      tokens: Array.isArray(t.linkedConcepts) ? t.linkedConcepts.map(String) : [],
      occurrences: Math.max(1, Number(t.occurrences || 1) || 1),
    })),
  };
  try {
    fs.mkdirSync(trackerDir, { recursive: true });
    const tmpPath = `${targetPath}.${process.pid}.${Date.now()}.tmp`;
    fs.writeFileSync(tmpPath, JSON.stringify(payload, null, 2), 'utf8');
    fs.renameSync(tmpPath, targetPath);
    return true;
  } catch (err) {
    console.warn('[server-kb-tools] Failed to persist dual hypergraph web traps:', String(err?.message || err));
    return false;
  }
}

function ensureMentorRadarTracksLoaded(state) {
  if (state.liveWebIndex.mentorRadarLoaded) return state.liveWebIndex.mentorRadarTracks;
  const loaded = [];
  const files = [
    { rel: 'mentor-profile.md', source: 'mentor_profile' },
    { rel: 'core/Weak Areas & Mistake Radar.md', source: 'radar' },
  ];
  for (const item of files) {
    const raw = readAllowedFile(state.realRoot, item.rel);
    if (!raw) continue;
    loaded.push(...parseTrackTagEntries(raw, { source: item.source }));
  }
  const kbData = loadEmbeddedKbData(state);
  const journeyMistakes = Array.isArray(kbData?.journey?.mistakes) ? kbData.journey.mistakes : [];
  for (const m of journeyMistakes) {
    if (!m || !m.topic) continue;
    loaded.push({
      subject: String(m.subject || ''),
      topic: String(m.topic || ''),
      errorType: normalizeErrorCategory(String(m.error || '')),
      conf: normalizeConfidenceLevel(String(m.conf || m.confidence || '')),
      action: String(m.action || ''),
      platform: String(m.platform || 'Self'),
      date: String(m.date || ''),
      source: 'radar',
    });
  }
  const persistedTraps = loadPersistedDualHypergraphWebTraps(state.realRoot);
  state.liveWebIndex.mentorRadarTracks = loaded;
  state.liveWebIndex.mentorRadarLoaded = true;
  if (loaded.length > 0 || persistedTraps.length > 0 || !state.liveWebIndex.dualHypergraph) {
    state.liveWebIndex.dualHypergraph = mergeDualHypergraphDelta(state.liveWebIndex.dualHypergraph, {
      tracks: loaded,
      webTraps: persistedTraps,
    });
  }
  return loaded;
}

export function getServerDualHypergraph(rootDir = process.cwd()) {
  const state = getRootState(rootDir);
  ensureMentorRadarTracksLoaded(state);
  if (!state.liveWebIndex.dualHypergraph) {
    state.liveWebIndex.dualHypergraph = buildDualHypergraphIndex({});
  }
  return state.liveWebIndex.dualHypergraph;
}

export function recordServerMisconceptionTraps(rootDir = process.cwd(), payload = {}, opts = {}) {
  const state = getRootState(rootDir);
  ensureMentorRadarTracksLoaded(state);
  const nowMs = Number(opts.nowMs || payload.nowMs || Date.now()) || Date.now();
  const extractedTraps = [];
  if (Array.isArray(payload.passages)) {
    for (const p of payload.passages) {
      if (!p || !p.text) continue;
      extractedTraps.push(
        ...extractWebTrapPatterns(String(p.text), {
          url: String(p.url || ''),
          title: String(p.title || ''),
          subject: String(p.subject || ''),
          topic: String(p.topic || ''),
          syllabusNodes: Array.isArray(p.syllabusNodes) ? p.syllabusNodes : [],
          date: String(p.date || ''),
        })
      );
    }
  }
  const allTraps = [...(Array.isArray(payload.webTraps) ? payload.webTraps : []), ...extractedTraps];
  const rawTracks = [...(Array.isArray(payload.tracks) ? payload.tracks : [])];
  if (typeof payload.trackMarkdown === 'string' && payload.trackMarkdown.trim()) {
    rawTracks.push(...parseTrackTagEntries(payload.trackMarkdown, { source: 'track_tag' }));
  }
  state.liveWebIndex.dualHypergraph = mergeDualHypergraphDelta(state.liveWebIndex.dualHypergraph, {
    tracks: rawTracks,
    webTraps: allTraps,
    concepts: Array.isArray(payload.concepts) ? payload.concepts : [],
    nowMs,
  });
  let persisted = false;
  if (opts.persist !== false && allTraps.length > 0 && state.liveWebIndex.dualHypergraph.webTraps.length > 0) {
    persisted = persistDualHypergraphWebTraps(state.realRoot, state.liveWebIndex.dualHypergraph);
  }
  return {
    ok: true,
    addedTracks: rawTracks.length,
    extractedTraps: allTraps.length,
    persistedWebTraps: persisted,
    stats: state.liveWebIndex.dualHypergraph.stats,
  };
}

export function getServerDualHypergraphMeta(rootDir = process.cwd()) {
  const dh = getServerDualHypergraph(rootDir);
  const topHighConfErrors = (dh.errorInstances || [])
    .filter(e => e.conf === 'High')
    .sort((a, b) => b.count - a.count)
    .slice(0, 6)
    .map(e => ({
      topic: e.topic,
      subject: e.subject,
      errorType: e.errorType,
      action: e.action,
      count: e.count,
    }));
  const topWebTraps = (dh.webTraps || []).slice(0, 6).map(t => ({
    topic: t.topic,
    pairSource: t.pairSource,
    pairTarget: t.pairTarget,
    errorType: t.errorType,
    trapText: t.trapText,
    sourceUrl: t.sourceUrl,
  }));
  return {
    stats: dh.stats,
    topHighConfErrors,
    topWebTraps,
  };
}

function applyVerifiedPromotionPlan(rootDir, state, payload, opts, nowMs, nowIso, policy) {
  const catalog = loadCatalog(state);
  const fdeTables = opts.fdeTables || getServerMuveraProjectionTables(rootDir);
  const plan = planVerifiedWebPassagePromotion({
    verdicts: payload.verdicts || [],
    hits: payload.hits || [],
    fullTextByUrl: payload.fullTextByUrl || {},
    vecsByUrl: payload.vecsByUrl || {},
    conflictedUrls: payload.conflictedUrls || [],
    fdeTables,
    catalogTopics: Array.isArray(catalog?.topics) ? catalog.topics : [],
    existingEntriesByDocId: state.liveWebIndex.entriesByDocId,
    query: String(payload.query || opts.query || ''),
    backend: String(payload.backend || opts.backend || ''),
    reason: String(payload.reason || opts.reason || 'verified_web_promotion'),
    nowIso,
    nowMs,
    policy,
  });

  let appliedEpoch = state.liveWebIndex.lastEpoch;
  if (plan.upserts.length > 0) {
    const prevByDocId = new Map();
    const needsCarryForward = plan.upserts.some(u => !Array.isArray(u.vec) || u.vec.length === 0);
    if (needsCarryForward) {
      const snap = state.mvccRegistry.beginSnapshot();
      try {
        const mat = state.mvccRegistry.materializeShardSnapshot(plan.idxPath, null, snap);
        for (const it of mat?.items || []) {
          if (it?.doc_id) prevByDocId.set(it.doc_id, it);
        }
      } finally {
        snap.release();
      }
    }
    const mergedUpserts = plan.upserts.map(u => {
      if (Array.isArray(u.vec) && u.vec.length > 0) return u;
      const prev = prevByDocId.get(u.doc_id);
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
    const res = applyServerKbShardDelta(rootDir, {
      idxPath: plan.idxPath,
      shardId: plan.shardId,
      upserts: mergedUpserts,
      reason: plan.reason,
      updatedAtMs: nowMs,
      skipPersist: true,
    });
    appliedEpoch = res.epoch;
    state.liveWebIndex.entriesByDocId = plan.nextEntriesByDocId;
    state.liveWebIndex.shardDescriptor = plan.shardDescriptor;
    state.liveWebIndex.totalUpserts += plan.upserts.length;
    state.liveWebIndex.verifiedPromotionsCount += plan.upserts.filter(
      u => u.delta_layer === 'web_verified_delta'
    ).length;
    for (const link of plan.residualLinks || []) {
      if (!link.baseTopicKey) continue;
      if (!state.liveWebIndex.residualTree[link.baseTopicKey]) {
        state.liveWebIndex.residualTree[link.baseTopicKey] = {
          baseConceptKey: link.baseConceptKey,
          docIds: [],
          updatedAt: new Date(nowMs).toISOString(),
        };
      }
      if (!state.liveWebIndex.residualTree[link.baseTopicKey].docIds.includes(link.docId)) {
        state.liveWebIndex.residualTree[link.baseTopicKey].docIds.push(link.docId);
        state.liveWebIndex.residualTree[link.baseTopicKey].updatedAt = new Date(nowMs).toISOString();
      }
    }
  }
  state.liveWebIndex.totalSkipped += plan.skipped.length;
  state.liveWebIndex.totalRejected += plan.rejected.length;
  state.liveWebIndex.rejectedPromotionsCount += plan.rejected.length;
  return { plan, appliedEpoch };
}

function finalizePromotionSummary(rootDir, state, payload, opts, plan, appliedEpoch, nowMs, nowIso, consolidationOutcome) {
  const rejectionReasons = {};
  for (const r of plan.rejected) {
    rejectionReasons[r.reason] = (rejectionReasons[r.reason] || 0) + 1;
  }
  const totalIndexed = Object.keys(state.liveWebIndex.entriesByDocId).length;
  const {
    consolidated = false,
    blockedByRegressionGate = false,
    regressionEval = null,
    gateFailures = null,
    directDefects = null,
    summaryLine = '',
    evalMode = null,
    consolidationReason = '',
    slabVersion = state.liveWebIndex.consolidatedSlab?.slabVersion || 0,
    webSlab = null,
  } = consolidationOutcome || {};

  // MisEdu-RAG: auto-extract distractor/trap patterns from promoted web explanations into the error hypergraph.
  let extractedTrapsCount = 0;
  let dualHypergraphStats = state.liveWebIndex.dualHypergraph?.stats || null;
  if (plan.upserts.length > 0 || (payload.fullTextByUrl && Object.keys(payload.fullTextByUrl).length > 0)) {
    const trapPassages = [];
    const seenTrapUrls = new Set();
    const hitsArr = Array.isArray(payload.hits) ? payload.hits : [];
    const fullMap = payload.fullTextByUrl && typeof payload.fullTextByUrl === 'object' ? payload.fullTextByUrl : {};
    for (const h of hitsArr) {
      const u = String(h?.url || '').trim();
      const body = String((u && fullMap[u]) || h?.snippet || '').trim();
      if (!body || seenTrapUrls.has(u || body.slice(0, 40))) continue;
      seenTrapUrls.add(u || body.slice(0, 40));
      trapPassages.push({
        url: u,
        title: String(h?.title || ''),
        subject: String(h?.syllabusTags?.subject || h?.subject || ''),
        topic: String(h?.title || payload.query || ''),
        syllabusNodes: Array.isArray(h?.syllabusTags?.syllabus_nodes) ? h.syllabusTags.syllabus_nodes : [],
        date: String(h?.publishedDate || h?.effectiveDate || nowIso || ''),
        text: body,
      });
    }
    if (trapPassages.length > 0) {
      const dhRes = recordServerMisconceptionTraps(
        rootDir,
        { passages: trapPassages },
        { nowMs, persist: opts.persistTraps !== false }
      );
      extractedTrapsCount = dhRes.extractedTraps;
      dualHypergraphStats = dhRes.stats;
    }
  }

  const summary = {
    ok: true,
    idxPath: plan.idxPath,
    shardId: plan.shardId,
    epoch: appliedEpoch,
    promotedCount: plan.upserts.length,
    upserts: plan.upserts.length,
    skippedCount: plan.skipped.length,
    skipped: plan.skipped.length,
    rejectedCount: plan.rejected.length,
    rejected: plan.rejected.length,
    rejectionReasons,
    totalIndexed,
    withEmbeddingsCount: plan.withEmbeddingsCount,
    withMuveraFdeCount: plan.withMuveraFdeCount,
    withLshCount: plan.withLshCount,
    extractedTrapsCount,
    ...(dualHypergraphStats ? { dualHypergraphStats } : {}),
    baseConceptsLinked: Array.from(
      new Set((plan.residualLinks || []).map(l => l.baseTopicKey).filter(Boolean))
    ),
    pendingDeltaCount: state.liveWebIndex.pendingDeltaCount,
    consolidated,
    ...(blockedByRegressionGate ? { blockedByRegressionGate: true } : {}),
    ...(Array.isArray(gateFailures) && gateFailures.length > 0 ? { gateFailures } : {}),
    ...(Array.isArray(directDefects) && directDefects.length > 0 ? { directDefects } : {}),
    ...(summaryLine ? { summaryLine } : {}),
    ...(evalMode ? { evalMode } : {}),
    ...(regressionEval ? { regressionEval } : {}),
    ...(consolidationReason ? { consolidationReason } : {}),
    ...(slabVersion > 0 ? { slabVersion } : {}),
    ...(webSlab ? { webSlab } : {}),
    shardDescriptor: state.liveWebIndex.shardDescriptor,
  };
  state.liveWebIndex.lastPromotionSummary = summary;
  if (opts.persist !== false && (plan.upserts.length > 0 || plan.rejected.length > 0 || consolidated)) {
    summary.persistedState = persistLiveWebIndexState(state);
  }
  return summary;
}

function resolveConsolidationOutcome(cRes, decisionReason, fallbackSlabVersion) {
  const blocked = Boolean(cRes?.blockedByRegressionGate);
  const regEval = cRes?.regressionEval || null;
  return {
    consolidated: Boolean(cRes?.ok),
    blockedByRegressionGate: blocked,
    regressionEval: regEval,
    gateFailures: cRes?.gateFailures || regEval?.gateFailures || null,
    directDefects: cRes?.directDefects || regEval?.directDefects || null,
    summaryLine: cRes?.summaryLine || regEval?.summaryLine || '',
    evalMode: cRes?.evalMode || null,
    consolidationReason: blocked ? 'blocked_by_regression_gate' : decisionReason,
    slabVersion: cRes?.webSlab?.slabVersion || fallbackSlabVersion,
    webSlab: cRes?.webSlab || null,
  };
}

export function promoteVerifiedServerWebPassages(rootDir = process.cwd(), payload = {}, opts = {}) {
  const state = getRootState(rootDir);
  const nowMs = Number(opts.nowMs || payload.nowMs || Date.now()) || Date.now();
  const nowIso = opts.nowIso || payload.nowIso || new Date(nowMs).toISOString().slice(0, 10);
  const policy = opts.policy || payload.policy || undefined;
  const { plan, appliedEpoch } = applyVerifiedPromotionPlan(rootDir, state, payload, opts, nowMs, nowIso, policy);
  const totalIndexed = Object.keys(state.liveWebIndex.entriesByDocId).length;
  const fallbackSlabVersion = state.liveWebIndex.consolidatedSlab?.slabVersion || 0;
  let consolidationOutcome = { slabVersion: fallbackSlabVersion };

  if (opts.autoConsolidate !== false && plan.upserts.length > 0) {
    const decision = opts.forceConsolidate
      ? { shouldConsolidate: true, reason: 'forced' }
      : shouldConsolidateWebDeltas({
          pendingDeltaCount: state.liveWebIndex.pendingDeltaCount,
          indexedCount: totalIndexed,
          policy,
        });
    if (decision.shouldConsolidate) {
      const cRes = consolidateServerKbDeltas(rootDir, {
        pruneOldEpochs: true,
        rebuildWebSlab: true,
        nowMs,
      });
      consolidationOutcome = resolveConsolidationOutcome(cRes, decision.reason, fallbackSlabVersion);
    }
  }
  return finalizePromotionSummary(rootDir, state, payload, opts, plan, appliedEpoch, nowMs, nowIso, consolidationOutcome);
}

export async function promoteVerifiedServerWebPassagesAsync(rootDir = process.cwd(), payload = {}, opts = {}) {
  const state = getRootState(rootDir);
  const nowMs = Number(opts.nowMs || payload.nowMs || Date.now()) || Date.now();
  const nowIso = opts.nowIso || payload.nowIso || new Date(nowMs).toISOString().slice(0, 10);
  const policy = opts.policy || payload.policy || undefined;
  const { plan, appliedEpoch } = applyVerifiedPromotionPlan(rootDir, state, payload, opts, nowMs, nowIso, policy);
  const totalIndexed = Object.keys(state.liveWebIndex.entriesByDocId).length;
  const fallbackSlabVersion = state.liveWebIndex.consolidatedSlab?.slabVersion || 0;
  let consolidationOutcome = { slabVersion: fallbackSlabVersion };

  if (opts.autoConsolidate !== false && plan.upserts.length > 0) {
    const decision = opts.forceConsolidate
      ? { shouldConsolidate: true, reason: 'forced' }
      : shouldConsolidateWebDeltas({
          pendingDeltaCount: state.liveWebIndex.pendingDeltaCount,
          indexedCount: totalIndexed,
          policy,
        });
    if (decision.shouldConsolidate) {
      const cRes = await consolidateServerKbDeltasAsync(rootDir, {
        pruneOldEpochs: true,
        rebuildWebSlab: true,
        nowMs,
        useLivePipelineGate: opts.useLivePipelineGate,
      });
      consolidationOutcome = resolveConsolidationOutcome(cRes, decision.reason, fallbackSlabVersion);
    }
  }
  return finalizePromotionSummary(rootDir, state, payload, opts, plan, appliedEpoch, nowMs, nowIso, consolidationOutcome);
}

function toBankingDocId(url, title) {
  const base = String(url || title || 'web-doc')
    .trim()
    .toLowerCase()
    .replace(/^https?:\/\//, '')
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 72);
  return `web:${base || 'doc'}`;
}

export function ingestServerBankingWebHits(rootDir = process.cwd(), hits = [], opts = {}) {
  const state = getRootState(rootDir);
  const nowMs = Number(opts.updatedAtMs || opts.nowMs || Date.now()) || Date.now();
  const nowIso = String(opts.nowIso || new Date(nowMs).toISOString().slice(0, 10));
  const nextEntriesByDocId = { ...(state.liveWebIndex.entriesByDocId || {}) };
  const existingUrls = Object.values(nextEntriesByDocId)
    .map(entry => String(entry?.url || entry?.sourceUrl || '').trim())
    .filter(Boolean);

  const rawHits = Array.isArray(hits) ? hits : [];
  const candidates = [];
  const rejected = [];

  for (const hit of rawHits) {
    if (!hit || typeof hit !== 'object') {
      rejected.push({ url: '', reason: 'invalid_hit' });
      continue;
    }
    const url = String(hit.url || hit.sourceUrl || '').trim();
    const title = String(hit.title || '').trim();
    const summary = String(hit.summary || hit.snippet || hit.text || '').trim();
    const authorityTier = String(hit.authorityTier || hit.authority_tier || 'standard').toLowerCase();
    if (!url || !/^https?:\/\//i.test(url)) {
      rejected.push({ url, reason: 'invalid_url' });
      continue;
    }
    if (!title && !summary) {
      rejected.push({ url, reason: 'empty_content' });
      continue;
    }
    if (authorityTier === 'low_trust_seo') {
      rejected.push({ url, reason: 'low_trust_seo_blocked' });
      continue;
    }
    candidates.push(hit);
  }

  const deltaPlan = planBankingIndexDelta({ hits: candidates, existingUrls });
  const upserts = [];
  let skippedCount = Number(deltaPlan.skippedDuplicates || 0);

  for (const hit of deltaPlan.addItems) {
    const url = String(hit.url || hit.sourceUrl || '').trim();
    const title = String(hit.title || '').trim();
    const summary = String(hit.summary || hit.snippet || hit.text || '').trim();
    const docId = toBankingDocId(url, title);
    const fingerprint = String(
      hit.fingerprint ||
        hit.evidence_fingerprint ||
        computeContentFingerprint(`${url}|${title}|${summary}`)
    );
    const prevEntry = nextEntriesByDocId[docId];
    if (
      prevEntry &&
      String(prevEntry.evidence_fingerprint || prevEntry.fingerprint || '') === fingerprint
    ) {
      skippedCount += 1;
      continue;
    }

    const meta =
      (hit.syllabusMeta && typeof hit.syllabusMeta === 'object' ? hit.syllabusMeta : null) ||
      (hit.syllabusTags && typeof hit.syllabusTags === 'object' ? hit.syllabusTags : null) ||
      {};
    const exam = String(meta.exam || hit.exam || 'sbi-po');
    const stage = String(meta.stage || hit.stage || 'mains');
    const subject = String(meta.subject || hit.subject || 'general-awareness');
    const syllabusNodes = Array.isArray(meta.syllabusNodes)
      ? meta.syllabusNodes.map(String)
      : Array.isArray(meta.syllabus_nodes)
        ? meta.syllabus_nodes.map(String)
        : [];
    const authorityTier = String(hit.authorityTier || hit.authority_tier || 'standard').toLowerCase();
    const authorityScore = Number(hit.authorityScore ?? hit.authority_score ?? 0.65);
    const keywords = Array.isArray(hit.keywords)
      ? hit.keywords.map(String)
      : `${title} ${summary}`
          .toLowerCase()
          .split(/[^a-z0-9%]+/)
          .filter(w => w.length >= 2)
          .slice(0, 18);

    const item = {
      doc_id: docId,
      id: docId,
      url,
      title,
      summary: summary || title,
      snippet: summary || title,
      exam,
      stage,
      stages: [stage],
      subject,
      ...(syllabusNodes.length ? { syllabus_nodes: syllabusNodes } : {}),
      authority_tier: authorityTier,
      authority_score: Number.isFinite(authorityScore) ? authorityScore : 0.65,
      delta_layer: 'web_banking_delta',
      is_current: true,
      date: String(meta.effectiveDate || hit.publishedAt || hit.date || nowIso).slice(0, 10),
      fingerprint,
      evidence_fingerprint: fingerprint,
      keywords,
    };
    upserts.push(item);
    nextEntriesByDocId[docId] = {
      doc_id: docId,
      url,
      title,
      fingerprint,
      evidence_fingerprint: fingerprint,
      updated_at: nowIso,
      authority_tier: authorityTier,
    };
  }

  const totalIndexed = Object.keys(nextEntriesByDocId).length;
  const nextShardDescriptor = {
    ...(state.liveWebIndex.shardDescriptor || {}),
    shard_id: LIVE_BANKING_WEB_SHARD_ID,
    idx_path: LIVE_BANKING_WEB_SHARD_PATH,
    doc_count: totalIndexed,
    units_count: totalIndexed,
  };

  let appliedEpoch = state.liveWebIndex.lastEpoch;
  if (upserts.length > 0) {
    const res = applyServerKbShardDelta(rootDir, {
      idxPath: LIVE_BANKING_WEB_SHARD_PATH,
      shardId: LIVE_BANKING_WEB_SHARD_ID,
      upserts,
      reason: String(opts.reason || 'banking_web_ingest'),
      updatedAtMs: nowMs,
      skipPersist: true,
    });
    appliedEpoch = Number(res?.epoch ?? appliedEpoch);
    state.liveWebIndex.entriesByDocId = nextEntriesByDocId;
    state.liveWebIndex.shardDescriptor = nextShardDescriptor;
    state.liveWebIndex.totalUpserts += upserts.length;
    state.liveWebIndex.lastIngestedAt = new Date(nowMs).toISOString();
  }
  state.liveWebIndex.totalSkipped += skippedCount;
  state.liveWebIndex.totalRejected += rejected.length;
  if (opts.persist !== false && upserts.length > 0) {
    persistLiveWebIndexState(state);
  }
  return {
    ok: true,
    idxPath: LIVE_BANKING_WEB_SHARD_PATH,
    shardId: LIVE_BANKING_WEB_SHARD_ID,
    epoch: appliedEpoch,
    upserts: upserts.length,
    skipped: skippedCount,
    rejected: rejected.length,
    totalIndexed: Object.keys(state.liveWebIndex.entriesByDocId).length,
    pendingDeltaCount: state.liveWebIndex.pendingDeltaCount,
    shardDescriptor: state.liveWebIndex.shardDescriptor || nextShardDescriptor,
  };
}

export function getServerLiveBankingIndexMeta(rootDir = process.cwd()) {
  const state = getRootState(rootDir);
  const meta = state.liveWebIndex;
  const slab = meta.consolidatedSlab;
  const allFacts = Object.values(meta.factsById || {});
  return {
    idxPath: LIVE_BANKING_WEB_SHARD_PATH,
    totalIndexed: Object.keys(meta.entriesByDocId).length,
    lastEpoch: meta.lastEpoch,
    totalUpserts: meta.totalUpserts,
    totalSkipped: meta.totalSkipped,
    totalRejected: meta.totalRejected,
    verifiedPromotionsCount: meta.verifiedPromotionsCount,
    rejectedPromotionsCount: meta.rejectedPromotionsCount,
    pendingDeltaCount: meta.pendingDeltaCount,
    consolidationCount: meta.consolidationCount,
    lastConsolidatedAt: meta.lastConsolidatedAt || null,
    lastConsolidatedEpoch: meta.lastConsolidatedEpoch,
    lastIngestedAt: meta.lastIngestedAt || null,
    hasMuveraTables: Boolean(state.fdeTables),
    residualTopicsCount: Object.keys(meta.residualTree || {}).length,
    factsTotal: allFacts.length,
    factsCurrent: allFacts.filter(f => f && f.is_current !== false).length,
    factsSuperseded: allFacts.filter(f => f && f.is_current === false).length,
    supersessionEdgesCount: (meta.supersessionEdges || []).length,
    recentSupersessions: (meta.supersessionEdges || []).slice(0, 10),
    consolidatedSlab: slab
      ? {
          slabVersion: slab.slabVersion,
          consolidatedAt: slab.consolidatedAt,
          docCount: slab.docCount,
          verifiedDocCount: slab.verifiedDocCount,
          mrlDim: slab.mrlDim,
          embeddedCount: slab.embeddedCount,
          muveraFdeCount: slab.muveraFdeCount,
          lshBucketCount: slab.lshBucketCount,
          pcaSummary: slab.pcaSummary,
        }
      : null,
    lastPromotionSummary: meta.lastPromotionSummary,
    dualHypergraph: getServerDualHypergraphMeta(rootDir),
    shardDescriptor: meta.shardDescriptor,
  };
}

function readAllowedFile(realRoot, relPath) {
  if (typeof relPath !== 'string' || !relPath.trim()) return '';
  const cleaned = relPath.trim().replace(/^\/+/, '').replace(/\\/g, '/');
  const resolved = path.resolve(realRoot, cleaned);
  if (!fs.existsSync(resolved)) return '';
  let realTarget;
  try {
    realTarget = fs.realpathSync(resolved);
  } catch (_err) { logSwallowed('server-kb-tools:L1333', _err); return ''; }
  const allowedDirs = ['_ai_bundles', 'core', 'distilled', 'tracker'].map(d =>
    path.resolve(realRoot, d)
  );
  const isMentor = realTarget === path.resolve(realRoot, 'mentor-profile.md');
  const isAllowed = isMentor || allowedDirs.some(d => realTarget.startsWith(d + path.sep));
  if (!isAllowed) return '';
  try {
    const st = fs.statSync(realTarget);
    const maxBytes = realTarget.endsWith('.json') ? 6_000_000 : 1_500_000;
    if (!st.isFile() || st.size > maxBytes) return '';
    return fs.readFileSync(realTarget, 'utf8');
  } catch (_err) { logSwallowed('server-kb-tools:L1347', _err); return ''; }
}

export function readVecSlabRanges(realRoot, relPath, ranges = []) {
  if (typeof relPath !== 'string' || !relPath.trim() || !Array.isArray(ranges) || !ranges.length) {
    return [];
  }
  const cleaned = relPath.trim().replace(/^\/+/, '').replace(/\\/g, '/');
  if (!cleaned.startsWith('_ai_bundles/vecs/') || !cleaned.endsWith('.bin')) return [];
  const resolved = path.resolve(realRoot, cleaned);
  if (!fs.existsSync(resolved)) return [];
  let realTarget;
  try {
    realTarget = fs.realpathSync(resolved);
  } catch (_err) { logSwallowed('server-kb-tools:L1363', _err); return []; }
  const vecsDir = path.resolve(realRoot, '_ai_bundles', 'vecs');
  if (!realTarget.startsWith(vecsDir + path.sep)) return [];
  let fd = null;
  try {
    const st = fs.statSync(realTarget);
    if (!st.isFile() || st.size <= 0 || st.size > 64_000_000) return [];
    fd = fs.openSync(realTarget, 'r');
    const out = [];
    for (const r of ranges) {
      const start = Math.max(0, Math.floor(Number(r?.start) || 0));
      const end = Math.min(st.size, Math.max(start, Math.floor(Number(r?.end) || 0)));
      const len = end - start;
      if (len <= 0) {
        out.push(null);
        continue;
      }
      const buf = Buffer.allocUnsafe(len);
      const bytesRead = fs.readSync(fd, buf, 0, len, start);
      const slice = bytesRead === len ? buf : buf.subarray(0, bytesRead);
      out.push({ start, end: start + bytesRead, bytes: slice, bytesTransferred: bytesRead });
    }
    return out;
  } catch (_err) { logSwallowed('server-kb-tools:L1388', _err); return []; } finally {
    if (fd !== null) {
      try { fs.closeSync(fd); } catch (_err) { logSwallowed('server-kb-tools:L1392', _err); }
    }
  }
}

function loadEmbeddedKbData(state) {
  if (state.dataJson) return state.dataJson;
  try {
    const htmlPath = path.join(state.realRoot, 'index.html');
    if (fs.existsSync(htmlPath)) {
      const html = fs.readFileSync(htmlPath, 'utf8');
      const m = html.match(/<script\s+id=["']kb-data["'][^>]*>([\s\S]*?)<\/script>/i);
      if (m && m[1]) {
        state.dataJson = JSON.parse(m[1]);
        return state.dataJson;
      }
    }
  } catch (_err) { logSwallowed('server-kb-tools:L1409', _err); }
  state.dataJson = {};
  return state.dataJson;
}

function loadCatalog(state) {
  if (state.catalog) return state.catalog;
  const raw = readAllowedFile(state.realRoot, '_ai_bundles/idx/catalog.json');
  if (raw) {
    try {
      state.catalog = JSON.parse(raw);
      return state.catalog;
    } catch (_err) { logSwallowed('server-kb-tools:L1421', _err); }
  }
  state.catalog = { topics: [], general_shards: [], global_df: {}, total_units: 0 };
  return state.catalog;
}

function loadShard(state, relPath) {
  if (!relPath) return null;
  const clean = String(relPath).replace(/^\/+/, '');
  if (state.shards.has(clean)) return state.shards.get(clean);
  const raw = readAllowedFile(state.realRoot, clean);
  if (!raw) return null;
  try {
    const parsed = JSON.parse(raw);
    state.shards.set(clean, parsed);
    return parsed;
  } catch (_err) { logSwallowed('server-kb-tools:L1437', _err); return null; }
}

function loadFdeRouter(state, catalog) {
  if (state.fdeRouter) return state.fdeRouter;
  const fdePath = catalog?.fde_router || '_ai_bundles/vecs/fde-router.json';
  const raw = readAllowedFile(state.realRoot, fdePath);
  if (!raw) {
    state.fdeRouter = { entries: [] };
    return state.fdeRouter;
  }
  try {
    const parsed = JSON.parse(raw);
    if (parsed?.fde_slab && Number(parsed.fde_slab_bytes || 0) > 0) {
      const ranges = readVecSlabRanges(state.realRoot, parsed.fde_slab, [
        { start: 0, end: Number(parsed.fde_slab_bytes) },
      ]);
      const chunk = Array.isArray(ranges) ? ranges[0] : null;
      if (chunk?.bytes) {
        hydrateFdeRouterBinarySlab(parsed, chunk.bytes);
      }
    }
    state.fdeRouter = parsed;
    state.fdeTables = buildMuveraProjectionTables(parsed);
    return state.fdeRouter;
  } catch {
    state.fdeRouter = { entries: [] };
    return state.fdeRouter;
  }
}

function loadVecShard(state, relPath) {
  if (!relPath) return null;
  const clean = String(relPath).replace(/^\/+/, '');
  if (state.vecShards.has(clean)) return state.vecShards.get(clean);
  const raw = readAllowedFile(state.realRoot, clean);
  if (!raw) return null;
  try {
    const parsed = JSON.parse(raw);
    state.vecShards.set(clean, parsed);
    return parsed;
  } catch (_err) { logSwallowed('server-kb-tools:L1480', _err); return null; }
}

async function embedQueryClausesServer(state, query, ctx, signal = null) {
  const clean = String(query || '').trim();
  if (!clean || signal?.aborted || ctx?.abortSignal?.aborted) return null;
  if (typeof ctx?.embedClauses !== 'function') return null;

  const cacheKey = clean.toLowerCase();
  if (state.queryVecCache.has(cacheKey)) {
    return state.queryVecCache.get(cacheKey);
  }
  try {
    const decomp = decomposeQueryClausesDetailed(clean);
    const clauses = decomp.clauses.length ? decomp.clauses : decomposeQueryClauses(clean);
    const vecs = await ctx.embedClauses(clauses);
    if (signal?.aborted || ctx?.abortSignal?.aborted) return null;
    if (Array.isArray(vecs) && vecs.length > 0) {
      const centered = centerQueryVecs(vecs, state.fdeTables?.meanVec || null, state.fdeTables?.topPcs || null);
      const weights = centered.length === decomp.weights?.length ? decomp.weights : null;
      const carved = ballCarving(centered, 0.85, weights);
      if (state.queryVecCache.size >= 60) {
        const firstKey = state.queryVecCache.keys().next().value;
        state.queryVecCache.delete(firstKey);
      }
      state.queryVecCache.set(cacheKey, carved);
      return carved;
    }
  } catch (_err) { logSwallowed('server-kb-tools:L1510', _err); }
  return null;
}

export function extractRelPathFromUrl(rawUrl, b2BaseUrl = '') {
  return extractRelPathCore(rawUrl, b2BaseUrl);
}

async function loadPackContent(state, urlOrRel, b2BaseUrl = '', signal = null) {
  if (signal?.aborted) {
    throw Object.assign(new Error('Aborted'), { name: 'AbortError' });
  }
  const rawInput = String(urlOrRel || '').trim();
  if (!rawInput) return '';
  if (state.packs.has(rawInput)) return state.packs.get(rawInput);

  const rel = extractRelPathCore(rawInput, b2BaseUrl);
  if (rel) {
    const localText = readAllowedFile(state.realRoot, rel);
    if (localText) {
      state.packs.set(rawInput, localText);
      return localText;
    }
  }

  const candidateUrls = [];
  if (/^https?:\/\//i.test(rawInput)) candidateUrls.push(rawInput);
  const b2 = String(b2BaseUrl || '').trim().replace(/\/+$/, '');
  if (rel && b2) candidateUrls.push(`${b2}/${rel}`);

  for (const remoteUrl of Array.from(new Set(candidateUrls))) {
    if (signal?.aborted) {
      throw Object.assign(new Error('Aborted'), { name: 'AbortError' });
    }
    const timeoutSig = AbortSignal.timeout(4500);
    const fetchSignal =
      signal && typeof AbortSignal.any === 'function'
        ? AbortSignal.any([signal, timeoutSig])
        : signal || timeoutSig;
    try {
      const resp = await fetch(remoteUrl, { signal: fetchSignal });
      if (resp.ok) {
        const text = await resp.text();
        if (text) {
          state.packs.set(rawInput, text);
          return text;
        }
      }
    } catch (err) {
      if (err?.name === 'AbortError' && signal?.aborted) throw err;
    }
  }
  return '';
}

export async function executeServerKbTool(name, args = {}, ctx = {}) {
  const rootDir = ctx.rootDir || process.cwd();
  const state = getRootState(rootDir);
  const baseCatalog = loadCatalog(state);
  const liveDesc = state.liveWebIndex?.shardDescriptor;
  const liveDescCount = Number(liveDesc?.units_count ?? liveDesc?.doc_count ?? 0);
  const catalog =
    liveDesc && liveDescCount > 0
      ? {
          ...baseCatalog,
          general_shards: [
            ...(Array.isArray(baseCatalog.general_shards)
              ? baseCatalog.general_shards.filter(s => s?.shard_id !== liveDesc.shard_id)
              : []),
            liveDesc,
          ],
        }
      : baseCatalog;
  const kbData = loadEmbeddedKbData(state);
  const b2BaseUrl = String(kbData.b2_base_url || '');
  const abortSignal = ctx?.abortSignal || null;
  let mvccSnap;
  try {
    mvccSnap = state.mvccRegistry.beginSnapshot(ctx?.snapshotVersion ?? args?.snapshotVersion ?? null);
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    if (/evicted/i.test(msg)) {
      return {
        toolResult: {
          ok: false,
          error: 'snapshot_epoch_evicted',
          message: msg,
        },
        sources: [],
      };
    }
    throw err;
  }

  const temporalIntent =
    name === 'search_kb_hybrid'
      ? detectHistoricalComparisonIntent(String(args?.query || ''))
      : { intent: 'current', asOfDate: null, includeSuperseded: false };
  const explicitAsOf = args?.asOfDate ? normalizeTemporalDateIso(args.asOfDate, '') : '';
  const effectiveAsOf = explicitAsOf || temporalIntent.asOfDate || '';
  const allowSuperseded =
    args?.includeSuperseded === true ||
    temporalIntent.includeSuperseded === true ||
    Boolean(effectiveAsOf);
  const filterShardBiTemporal = sh => filterShardItemsBiTemporal(sh, { effectiveAsOf, allowSuperseded });

  let effectiveCatalog = catalog;
  if (name === 'search_kb_hybrid' && liveDesc && liveDescCount > 0) {
    const liveMat = filterShardBiTemporal(
      state.mvccRegistry.materializeShardSnapshot(LIVE_BANKING_WEB_SHARD_PATH, null, mvccSnap)
    );
    if (liveMat && Array.isArray(liveMat.items) && liveMat.items.length > 0) {
      const liveCacheKey = `${state.liveWebIndex.lastEpoch}:${mvccSnap?.version ?? ''}:${effectiveAsOf}:${allowSuperseded ? 1 : 0}:${liveMat.items.length}`;
      if (state.liveWebIndex.cachedEntityPassageGraphKey !== liveCacheKey) {
        state.liveWebIndex.cachedEntityPassageGraph = buildBipartiteEntityPassageGraph({
          existingGraph: baseCatalog.entity_passage_graph || baseCatalog.bipartite_graph || null,
          entityBridge: baseCatalog.entity_bridge || null,
          topicGraph: baseCatalog.topic_graph || {},
          loadedShards: [{ shard_id: liveDesc.shard_id, items: liveMat.items }],
          allTopics: Array.isArray(baseCatalog.topics) ? baseCatalog.topics : [],
          generalShards: catalog.general_shards || [],
          includeDefaultChains: true,
        });
        state.liveWebIndex.cachedEntityPassageGraphKey = liveCacheKey;
      }
      if (state.liveWebIndex.cachedEntityPassageGraph) {
        effectiveCatalog = {
          ...catalog,
          entity_passage_graph: state.liveWebIndex.cachedEntityPassageGraph,
        };
      }
    }
  }

  const adapters = {
    b2BaseUrl,
    activeExam: String(ctx?.activeExam || ''),
    extractRelPath: u => extractRelPathCore(u, b2BaseUrl),
    pipelineAdapters: {
      isAborted: () => Boolean(abortSignal?.aborted),
      beginSearchSnapshot: () => ({
        version: mvccSnap.version,
        root: mvccSnap.root,
        release() {},
      }),
      getShardAtSnapshot: (p, snap) =>
        filterShardBiTemporal(
          state.mvccRegistry.materializeShardSnapshot(p, loadShard(state, p), snap || mvccSnap)
        ),
      loadBootstrap: () => {
        const fdeRouter = loadFdeRouter(state, effectiveCatalog);
        return {
          catalog: effectiveCatalog,
          fdeRouter,
          fdeTables: state.fdeTables,
          sessions: kbData.sessions || effectiveCatalog.sessions || [],
        };
      },
      embedQuery: ({ query: q, signal }) => embedQueryClausesServer(state, q, ctx, signal),
      loadShards: (descriptors, { loadVecs }) => {
        for (const d of descriptors) {
          if (d?.idx_path) loadShard(state, d.idx_path);
          if (loadVecs && d?.vecs_path) loadVecShard(state, d.vecs_path);
        }
      },
      getShard: p =>
        filterShardBiTemporal(
          state.mvccRegistry.materializeShardSnapshot(p, loadShard(state, p), mvccSnap)
        ),
      getVecShard: p => loadVecShard(state, p),
      loadVecSlabRanges: (slabPath, ranges) => readVecSlabRanges(state.realRoot, slabPath, ranges),
      filterCandidates:
        typeof ctx?.filterCandidates === 'function'
          ? ({ query: fq, intent, payloadCandidates, signal }) =>
              ctx.filterCandidates({
                query: fq,
                intent,
                candidates: payloadCandidates,
                isAborted: () => Boolean(signal?.aborted || abortSignal?.aborted),
              })
          : null,
    },
    getTopics: () =>
      Array.isArray(kbData.topics) && kbData.topics.length
        ? kbData.topics
        : Array.isArray(effectiveCatalog.topics)
        ? effectiveCatalog.topics
        : [],
    loadPackText: (targetUrl, opts = {}) =>
      loadPackContent(state, targetUrl, b2BaseUrl, opts?.signal || abortSignal),
    loadMasteryMarkdown: (matched, opts = {}) =>
      loadPackContent(state, matched.l1_rel_path || matched.l1_url || '', b2BaseUrl, opts?.signal || abortSignal),
    getLoadedShards: () =>
      Array.from(state.shards.snapshotEntries(), ([p, sh]) =>
        filterShardBiTemporal(state.mvccRegistry.materializeShardSnapshot(p, sh, mvccSnap))
      ),
    loadShardsForLookup: () => {
      const allShardMeta = [
        ...(effectiveCatalog.topics || []).map(t => ({ idx_path: t.idx_path })),
        ...(effectiveCatalog.general_shards || []).map(s => ({ idx_path: s.idx_path })),
      ];
      const loaded = [];
      for (const sm of allShardMeta) {
        if (!sm?.idx_path) continue;
        const clean = String(sm.idx_path).replace(/^\/+/, '');
        if (clean === LIVE_BANKING_WEB_SHARD_PATH) {
          const matLive = filterShardBiTemporal(
            state.mvccRegistry.materializeShardSnapshot(clean, null, mvccSnap)
          );
          if (matLive) loaded.push(matLive);
          continue;
        }
        if (state.shards.has(clean)) continue;
        const sh = loadShard(state, clean);
        if (sh) {
          loaded.push(
            filterShardBiTemporal(state.mvccRegistry.materializeShardSnapshot(clean, sh, mvccSnap))
          );
        }
      }
      return loaded;
    },
    getDualHypergraph: () => getServerDualHypergraph(rootDir),
    getRadarData: ({ subjectFilter = '' } = {}) => {
      const journey = kbData.journey && typeof kbData.journey === 'object' ? kbData.journey : {};
      const clusters = Array.isArray(kbData.semantic_clusters) ? kbData.semantic_clusters : [];
      const semanticClusters = clusters
        .filter(c => {
          if (!subjectFilter) return true;
          const hay = `${c.label || ''} ${(c.subjects || []).join(' ')} ${(c.concepts || []).join(' ')}`.toLowerCase();
          return hay.includes(subjectFilter);
        })
        .slice(0, 6)
        .map(c => ({
          label: c.label || c.slug || 'Cluster',
          subjects: c.subjects || [],
          concepts: (c.concepts || []).slice(0, 6),
          url: c.url || '',
        }));
      const topTopics = (Array.isArray(journey.top_topics) ? journey.top_topics : []).slice(0, 8);
      const mistakes = (Array.isArray(journey.mistakes) ? journey.mistakes : [])
        .filter(m => !subjectFilter || String(m.subject || '').toLowerCase().includes(subjectFilter));
      return { topTopics, mistakes, semanticClusters, dualHypergraph: getServerDualHypergraph(rootDir) };
    },
  };

  const t0 = Date.now();
  try {
    const out = await executeKbToolCore(name, args, ctx, adapters);
    if (name === 'search_kb_hybrid' && out && (typeof ctx?.onAeroObservation === 'function' || ctx?.aeroSketch)) {
      const obs = buildQbatAeroObservation({
        allocation: out.qbat || null,
        features: out.qbat?.features || null,
        latencyMs: Math.max(0, Date.now() - t0),
        mistakeRate: Number(ctx?.mistakeRate ?? 0),
        quotaPressure: Number(ctx?.quotaPressure ?? 0),
        topic: String(args?.topic_scope || args?.subject || '').slice(0, 80),
        source: 'search_kb_hybrid',
      });
      try {
        if (typeof ctx?.onAeroObservation === 'function') ctx.onAeroObservation(obs);
        else if (typeof ctx?.aeroSketch?.record === 'function') ctx.aeroSketch.record(obs, { streamKey: 'global' });
      } catch (_err) { logSwallowed('server-kb-tools:L1756', _err); }
    }
    return out;
  } finally {
    mvccSnap.release();
  }
}
