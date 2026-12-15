import fs from 'fs';
import path from 'path';
import {
  ballCarving,
  buildMuveraProjectionTables,
  centerQueryVecs,
  decomposeQueryClauses,
  decomposeQueryClausesDetailed,
  hydrateFdeRouterBinarySlab,
} from './web/lib/search-core.mjs';
import {
  executeKbToolCore,
  extractRelPathFromUrl as extractRelPathCore,
} from './web/lib/kb-tools-core.mjs';
import { createSnapshotMap } from './web/lib/transient-seq-core.mjs';
import { createPermArtShardRegistry } from './web/lib/permart-contree-core.mjs';
import { buildQbatAeroObservation } from './web/lib/qbat-core.mjs';

const kbCacheByRoot = new Map();

function getRootState(rootDir) {
  const realRoot = fs.realpathSync(rootDir);
  if (!kbCacheByRoot.has(realRoot)) {
    kbCacheByRoot.set(realRoot, {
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
    });
  }
  return kbCacheByRoot.get(realRoot);
}

export function applyServerKbShardDelta(rootDir = process.cwd(), delta = {}) {
  const state = getRootState(rootDir);
  return state.mvccRegistry.applyShardDelta(delta);
}

export function consolidateServerKbDeltas(rootDir = process.cwd(), opts = {}) {
  const state = getRootState(rootDir);
  return state.mvccRegistry.consolidate(opts);
}

export function getServerKbMvccStats(rootDir = process.cwd()) {
  const state = getRootState(rootDir);
  return {
    ...state.mvccRegistry.getStats(),
    cachedShards: state.shards.size,
    cachedVecShards: state.vecShards.size,
    recentDeltas: state.mvccRegistry.getRecentDeltas(12),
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
  } catch {
    return '';
  }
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
  } catch {
    return '';
  }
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
  } catch {
    return [];
  }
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
  } catch {
    return [];
  } finally {
    if (fd !== null) {
      try { fs.closeSync(fd); } catch {}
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
  } catch {}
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
    } catch {}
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
  } catch {
    return null;
  }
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
  } catch {
    return null;
  }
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
      const centered = centerQueryVecs(vecs, state.fdeTables?.meanVec || null);
      const weights = centered.length === decomp.weights?.length ? decomp.weights : null;
      const carved = ballCarving(centered, 0.85, weights);
      if (state.queryVecCache.size >= 60) {
        const firstKey = state.queryVecCache.keys().next().value;
        state.queryVecCache.delete(firstKey);
      }
      state.queryVecCache.set(cacheKey, carved);
      return carved;
    }
  } catch {}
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
  const catalog = loadCatalog(state);
  const kbData = loadEmbeddedKbData(state);
  const b2BaseUrl = String(kbData.b2_base_url || '');
  const abortSignal = ctx?.abortSignal || null;
  const mvccSnap = state.mvccRegistry.beginSnapshot(ctx?.snapshotVersion ?? args?.snapshotVersion ?? null);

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
        state.mvccRegistry.materializeShardSnapshot(p, loadShard(state, p), snap || mvccSnap),
      loadBootstrap: () => {
        const fdeRouter = loadFdeRouter(state, catalog);
        return {
          catalog,
          fdeRouter,
          fdeTables: state.fdeTables,
          sessions: kbData.sessions || catalog.sessions || [],
        };
      },
      embedQuery: ({ query: q, signal }) => embedQueryClausesServer(state, q, ctx, signal),
      loadShards: (descriptors, { loadVecs }) => {
        for (const d of descriptors) {
          if (d?.idx_path) loadShard(state, d.idx_path);
          if (loadVecs && d?.vecs_path) loadVecShard(state, d.vecs_path);
        }
      },
      getShard: p => state.mvccRegistry.materializeShardSnapshot(p, loadShard(state, p), mvccSnap),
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
        : Array.isArray(catalog.topics)
        ? catalog.topics
        : [],
    loadPackText: (targetUrl, opts = {}) =>
      loadPackContent(state, targetUrl, b2BaseUrl, opts?.signal || abortSignal),
    loadMasteryMarkdown: (matched, opts = {}) =>
      loadPackContent(state, matched.l1_rel_path || matched.l1_url || '', b2BaseUrl, opts?.signal || abortSignal),
    getLoadedShards: () =>
      Array.from(state.shards.snapshotEntries(), ([p, sh]) =>
        state.mvccRegistry.materializeShardSnapshot(p, sh, mvccSnap)
      ),
    loadShardsForLookup: () => {
      const allShardMeta = [
        ...(catalog.topics || []).map(t => ({ idx_path: t.idx_path })),
        ...(catalog.general_shards || []).map(s => ({ idx_path: s.idx_path })),
      ];
      const loaded = [];
      for (const sm of allShardMeta) {
        if (!sm?.idx_path) continue;
        const clean = String(sm.idx_path).replace(/^\/+/, '');
        if (state.shards.has(clean)) continue;
        const sh = loadShard(state, clean);
        if (sh) loaded.push(state.mvccRegistry.materializeShardSnapshot(clean, sh, mvccSnap));
      }
      return loaded;
    },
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
        .filter(m => !subjectFilter || String(m.subject || '').toLowerCase().includes(subjectFilter))
        .slice(0, 10);
      return { topTopics, mistakes, semanticClusters };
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
      } catch {}
    }
    return out;
  } finally {
    mvccSnap.release();
  }
}
