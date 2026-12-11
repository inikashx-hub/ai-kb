import fs from 'fs';
import path from 'path';
import {
  ballCarving,
  bm25fScore,
  buildMuveraProjectionTables,
  decodeInt8B64,
  decomposeQueryClauses,
  normalizeCommaNumsJs,
  packBinarySignWords,
  rrfFuseCandidates,
  selectStage1Shards,
  siftMaxScoreItem,
  sliceAnchorBlock,
  tokenizeQuery,
} from './web/lib/search-core.mjs';
import { mergeToolSources } from './web/lib/project-core.mjs';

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
      shards: new Map(),
      vecShards: new Map(),
      queryVecCache: new Map(),
      packs: new Map(),
    });
  }
  return kbCacheByRoot.get(realRoot);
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
    const maxBytes = relTarget.endsWith('.json') ? 6_000_000 : 1_500_000;
    if (!st.isFile() || st.size > maxBytes) return '';
    return fs.readFileSync(realTarget, 'utf8');
  } catch {
    return '';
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

function getDecodedShardVecs(vecData) {
  if (!vecData) return null;
  if (!vecData.decoded) {
    vecData.decoded = (vecData.vecs || []).map(v => {
      const d = decodeInt8B64(v.b, v.s);
      return {
        f: v.f || 'concept',
        d,
        b1: packBinarySignWords(d),
      };
    });
  }
  return vecData.decoded;
}

async function embedQueryClausesServer(state, query, ctx) {
  const clean = String(query || '').trim();
  if (!clean) return null;
  if (typeof ctx?.embedClauses !== 'function') return null;

  const cacheKey = clean.toLowerCase();
  if (state.queryVecCache.has(cacheKey)) {
    return state.queryVecCache.get(cacheKey);
  }
  try {
    const clauses = decomposeQueryClauses(clean);
    const vecs = await ctx.embedClauses(clauses);
    if (Array.isArray(vecs) && vecs.length > 0) {
      const carved = ballCarving(vecs, 0.85);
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
  const s = String(rawUrl || '').trim();
  if (!s) return '';
  if (!/^https?:\/\//i.test(s)) return s.replace(/^\/+/, '');
  const idx = s.indexOf('/_ai_bundles/');
  if (idx !== -1) return s.slice(idx + 1);
  const b2 = String(b2BaseUrl || '').trim().replace(/\/+$/, '');
  if (b2 && s.startsWith(`${b2}/`)) return s.slice(b2.length + 1);
  return '';
}

async function loadPackContent(state, urlOrRel, b2BaseUrl = '') {
  const rawInput = String(urlOrRel || '').trim();
  if (!rawInput) return '';
  if (state.packs.has(rawInput)) return state.packs.get(rawInput);

  const rel = extractRelPathFromUrl(rawInput, b2BaseUrl);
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
    try {
      const resp = await fetch(remoteUrl, { signal: AbortSignal.timeout(4500) });
      if (resp.ok) {
        const text = await resp.text();
        if (text) {
          state.packs.set(rawInput, text);
          return text;
        }
      }
    } catch {}
  }
  return '';
}

export async function executeServerKbTool(name, args = {}, ctx = {}) {
  const t0 = Date.now();
  const rootDir = ctx.rootDir || process.cwd();
  const state = getRootState(rootDir);
  const catalog = loadCatalog(state);
  const kbData = loadEmbeddedKbData(state);
  const b2BaseUrl = String(kbData.b2_base_url || '');
  const existingSources = Array.isArray(ctx.citedSources) ? ctx.citedSources : [];

  if (name === 'search_kb_hybrid') {
    const query = String(args?.query || '').trim();
    const topicKeyFilter = String(args?.topicKey || '').trim();
    const topK = Math.max(1, Math.min(8, Number(args?.topK) || 5));

    const qLow = normalizeCommaNumsJs(query.toLowerCase());
    const qTokObj = tokenizeQuery(qLow);
    const tokens = qTokObj.allTokens;

    const topics = Array.isArray(catalog.topics) ? catalog.topics : [];
    const generalShards = Array.isArray(catalog.general_shards) ? catalog.general_shards : [];

    const router = loadFdeRouter(state, catalog);
    const queryVecs = await embedQueryClausesServer(state, query, ctx);
    const qSignWords = queryVecs?.length ? queryVecs.map(packBinarySignWords) : null;
    const hasVecs = Boolean(queryVecs?.length);

    const stage1 = selectStage1Shards({
      allTopics: topics,
      generalShards,
      fdeEntries: router?.entries || [],
      fdeTables: state.fdeTables,
      queryVecs,
      qTokObj,
      activeSearchSubj: 'all-study',
      activeSearchTopicKey: topicKeyFilter,
      minTopics: 4,
      maxTopics: 8,
      includeMisc: false,
    });

    const shardDescriptors = [
      ...stage1.targetTopics.map(t => ({ idx_path: t.idx_path, vecs_path: t.vecs_path })),
      ...stage1.targetGeneral.map(s => ({ idx_path: s.idx_path, vecs_path: s.vecs_path })),
    ];

    const rawEntries = [];
    const seenIdxPaths = new Set();
    for (const sd of shardDescriptors) {
      if (!sd?.idx_path || seenIdxPaths.has(sd.idx_path)) continue;
      seenIdxPaths.add(sd.idx_path);
      const shard = loadShard(state, sd.idx_path);
      if (!shard?.items) continue;
      const vecShard = hasVecs && sd.vecs_path ? loadVecShard(state, sd.vecs_path) : null;
      const decodedVecs = vecShard ? getDecodedShardVecs(vecShard) : null;
      for (const it of shard.items) {
        if (it.subject === 'miscellaneous') continue;
        rawEntries.push({ it, vecShard, decodedVecs });
      }
    }

    let sumLen = 0;
    const df = {};
    const globalDf = catalog.global_df || {};
    const nItems = Math.max(catalog.total_units || 0, rawEntries.length, 1);

    for (const { it } of rawEntries) {
      sumLen += Math.max(20, String(it.body_tf || '').split(/\s+/).length || 80);
      const hay = `${it.title || ''} ${(it.keywords || []).join(' ')} ${(it.concepts || []).join(' ')}`.toLowerCase();
      for (const tok of tokens) {
        if (hay.includes(tok)) df[tok] = (df[tok] || 0) + 1;
      }
    }
    const avgDocLen = rawEntries.length ? sumLen / rawEntries.length : 280;
    const idfMap = {};
    for (const tok of tokens) {
      const effDf = Math.max(globalDf[tok] || 0, df[tok] || 0);
      idfMap[tok] = Math.log((nItems + 1) / (effDf + 0.5)) + 0.5;
    }

    const scored = [];
    let pruneFloor = 0.24;
    let siftPruned = 0;
    let siftRefined = 0;
    let spikeDampedCount = 0;

    for (const { it, vecShard, decodedVecs } of rawEntries) {
      const bm = bm25fScore(it, qTokObj, qLow, idfMap, avgDocLen);
      let chamfer = 0;
      let vecReason = '';
      let spikeFlagged = false;

      if (hasVecs && vecShard?.p2v && decodedVecs && it.vecs_idx !== undefined && it.vecs_idx !== null) {
        const vecIdxs = vecShard.p2v[it.vecs_idx] || [];
        const docVecs = vecIdxs.map(vi => decodedVecs[vi]).filter(Boolean);
        if (docVecs.length) {
          const sm = siftMaxScoreItem({
            queryVecs,
            qSignWords,
            docVecs,
            dim: vecShard.dim || 256,
            boundMargin: 0.24,
            pruneFloor,
            forceExact: bm.score > 0,
          });
          if (sm.pruned) siftPruned++;
          if (sm.refined) siftRefined++;
          chamfer = sm.chamfer;
          vecReason = sm.vecReason || '';
          spikeFlagged = Boolean(sm.spikeFlagged);
          if (spikeFlagged) spikeDampedCount++;
          if (chamfer > 0.55) {
            pruneFloor = Math.max(pruneFloor, Math.min(0.45, chamfer * 0.55));
          }
        }
      }

      if (bm.score > 0 || chamfer >= 0.42 || !tokens.length) {
        scored.push({
          it,
          bm: bm.score,
          chamfer,
          vecReason,
          spikeFlagged,
          matchedQs: bm.matchedQs || [],
        });
      }
    }

    const fused = rrfFuseCandidates(scored, hasVecs, { intent: 'tutor' }).slice(0, topK);
    const retrievalLabel = hasVecs ? 'MUVERA + SiftMax Chamfer + RRF' : 'BM25F + Outcome RRF';
    const results = fused.map(c => {
      const it = c.it || {};
      const relPath = extractRelPathFromUrl(it.url || '', b2BaseUrl);
      return {
        docId: it.doc_id || it.url || '',
        url: it.url || '',
        relPath,
        title: it.title || it.session || 'Study Unit',
        subject: it.subject || '',
        topicKey: it.topic_key || '',
        category: it.kind === 'topic_rollup' ? 'L1 Mastery' : it.kind === 'distilled' ? 'L2 Digest' : 'L3 Study Part',
        outcome: it.outcome || '',
        score: Number((c.rrf || c.bm || 0).toFixed(4)),
        chamfer: Number((c.chamfer || 0).toFixed(4)),
        vecReason: c.vecReason || '',
        spikeFlagged: Boolean(c.spikeFlagged),
        retrievalLayer: retrievalLabel,
        matchedQuestions: (c.matchedQs || []).slice(0, 3).map(mq => mq.q),
        summary: String(it.summary || '').slice(0, 260),
      };
    });

    const summaryText = results.length
      ? `${results.length} hit${results.length === 1 ? '' : 's'} for "${query.slice(0, 40)}"`
      : `0 hits for "${query.slice(0, 40)}"`;

    return {
      toolResult: {
        query,
        topicKey: topicKeyFilter,
        totalScanned: rawEntries.length,
        siftMaxStats: hasVecs ? { refined: siftRefined, pruned: siftPruned, spikeDamped: spikeDampedCount } : null,
        results,
      },
      addedSources: [],
      summary: summaryText,
      layerLabel: hasVecs ? 'MUVERA + SiftMax' : 'BM25F + RRF',
      durationMs: Date.now() - t0,
    };
  }

  if (name === 'read_topic_mastery') {
    const topicKey = String(args?.topicKey || '').trim();
    const topics = Array.isArray(kbData.topics) && kbData.topics.length
      ? kbData.topics
      : (Array.isArray(catalog.topics) ? catalog.topics : []);

    const matched = topicKey
      ? topics.find(t =>
          t.topic_key === topicKey ||
          t.topic_slug === topicKey ||
          String(t.title || '').toLowerCase() === topicKey.toLowerCase()
        )
      : null;

    if (!matched) {
      return {
        toolResult: {
          found: false,
          requestedTopicKey: topicKey,
          availableTopics: topics.slice(0, 25).map(t => ({
            topic_key: t.topic_key,
            title: t.title,
            subject: t.subject,
          })),
        },
        addedSources: [],
        summary: topicKey ? `Topic "${topicKey}" not found (${topics.length} available)` : `Listed ${topics.length} KB topics`,
        layerLabel: 'L1 Catalog',
        durationMs: Date.now() - t0,
      };
    }

    const masteryTarget = matched.l1_rel_path || matched.l1_url || '';
    const md = await loadPackContent(state, masteryTarget, b2BaseUrl);
    if (!md) {
      return {
        toolResult: { found: false, topicKey: matched.topic_key, error: 'L1 Mastery file unavailable' },
        addedSources: [],
        summary: `L1 Mastery missing for ${matched.title}`,
        layerLabel: 'L1 Mastery',
        durationMs: Date.now() - t0,
      };
    }

    const excerpt = md.slice(0, 8500);
    const merged = mergeToolSources(existingSources, [
      {
        id: `tool-l1-${matched.topic_key}`,
        title: `L1 Mastery: ${matched.title}`,
        category: 'L1 Mastery',
        url: matched.l1_url || '',
        relPath: matched.l1_rel_path || extractRelPathFromUrl(masteryTarget, b2BaseUrl),
        text: excerpt,
      },
    ]);
    ctx.citedSources = merged.allSources;
    const assigned =
      merged.addedSources[0] ||
      merged.allSources.find(s => s.id === `tool-l1-${matched.topic_key}` || s.relPath === matched.l1_rel_path);

    return {
      toolResult: {
        found: true,
        citeKey: assigned?.citeKey || '',
        topicKey: matched.topic_key,
        title: matched.title,
        content: excerpt,
      },
      addedSources: merged.addedSources,
      summary: `Loaded L1 Mastery: ${matched.title}${assigned?.citeKey ? ` [${assigned.citeKey}]` : ''}`,
      layerLabel: 'L1 Precache',
      durationMs: Date.now() - t0,
    };
  }

  if (name === 'read_pack_section') {
    const urlOrDocId = String(args?.urlOrDocId || '').trim();
    const query = String(args?.query || '').trim();
    const maxChars = Math.max(800, Math.min(9000, Number(args?.maxChars) || 4800));

    if (!urlOrDocId) {
      return {
        toolResult: { found: false, error: 'urlOrDocId is required' },
        addedSources: [],
        summary: 'Missing pack identifier',
        layerLabel: 'B2 / Pack',
        durationMs: Date.now() - t0,
      };
    }

    let resolvedUrl = urlOrDocId;
    let resolvedTitle = '';
    let resolvedCategory = 'L3 Study Part';

    // Lookup metadata from shards if urlOrDocId matches a known item
    const allShardMeta = [
      ...(catalog.topics || []).map(t => ({ idx_path: t.idx_path })),
      ...(catalog.general_shards || []).map(s => ({ idx_path: s.idx_path })),
    ];
    for (const sm of allShardMeta) {
      const shard = loadShard(state, sm.idx_path);
      const hit = shard?.items?.find(
        it => it.url === urlOrDocId || it.doc_id === urlOrDocId || extractRelPathFromUrl(it.url, b2BaseUrl) === urlOrDocId.replace(/^\/+/, '')
      );
      if (hit) {
        resolvedUrl = hit.url || urlOrDocId;
        resolvedTitle = hit.title || hit.session || '';
        resolvedCategory = hit.kind === 'topic_rollup' ? 'L1 Mastery' : hit.kind === 'distilled' ? 'L2 Digest' : hit.kind === 'semantic' ? 'Semantic Cluster' : 'L3 Study Part';
        break;
      }
    }

    const md = await loadPackContent(state, resolvedUrl, b2BaseUrl);
    if (!md) {
      return {
        toolResult: { found: false, urlOrDocId, error: 'Pack content not found locally or on remote B2 storage' },
        addedSources: [],
        summary: `Pack not found: ${urlOrDocId.slice(0, 42)}`,
        layerLabel: 'B2 / Pack',
        durationMs: Date.now() - t0,
      };
    }

    const relPath = extractRelPathFromUrl(resolvedUrl, b2BaseUrl);
    const title = resolvedTitle || path.basename(relPath || resolvedUrl).replace(/\.md$/i, '') || 'Study Pack';
    const excerpt = sliceAnchorBlock(md, query, maxChars);

    const merged = mergeToolSources(existingSources, [
      {
        id: `tool-pack-${relPath || resolvedUrl}`,
        title,
        category: resolvedCategory,
        url: /^https?:\/\//i.test(resolvedUrl) ? resolvedUrl : '',
        relPath,
        text: excerpt,
      },
    ]);
    ctx.citedSources = merged.allSources;
    const assigned =
      merged.addedSources[0] ||
      merged.allSources.find(s => (relPath && s.relPath === relPath) || s.title === title);

    return {
      toolResult: {
        found: true,
        citeKey: assigned?.citeKey || '',
        title,
        category: resolvedCategory,
        url: /^https?:\/\//i.test(resolvedUrl) ? resolvedUrl : '',
        relPath,
        chars: excerpt.length,
        excerpt,
      },
      addedSources: merged.addedSources,
      summary: `Read "${title.slice(0, 36)}" (${excerpt.length} chars)${assigned?.citeKey ? ` [${assigned.citeKey}]` : ''}`,
      layerLabel: relPath ? 'Local + B2 Pack' : 'B2 / Remote',
      durationMs: Date.now() - t0,
    };
  }

  if (name === 'get_weak_radar_and_clusters') {
    const subjectFilter = String(args?.subject || '').trim().toLowerCase();
    const journey = kbData.journey && typeof kbData.journey === 'object' ? kbData.journey : {};
    const clusters = Array.isArray(kbData.semantic_clusters) ? kbData.semantic_clusters : [];

    const filteredClusters = clusters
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

    const summaryLines = [
      '# Weak Areas & Semantic Cluster Radar',
      topTopics.length ? `Top Recurring Topics: ${topTopics.map(([k, v]) => `${k} (${v})`).join(', ')}` : 'Top Recurring Topics: None logged yet',
      ...(mistakes.length
        ? ['## Recent Mistakes', ...mistakes.map(m => `- [${m.subject || 'Study'} / ${m.topic || 'General'}] ${m.error || 'Gap'}: ${m.action || ''}`)]
        : []),
      ...(filteredClusters.length
        ? ['## Semantic Clusters', ...filteredClusters.map(c => `- ${c.label}: ${c.concepts.slice(0, 4).join('; ')}`)]
        : []),
    ];

    const summaryMd = summaryLines.join('\n');
    const merged = mergeToolSources(existingSources, [
      {
        id: `tool-radar-${subjectFilter || 'all'}`,
        title: `Weak Radar & Semantic Clusters${subjectFilter ? ` (${subjectFilter})` : ''}`,
        category: 'Tracker + Semantic',
        relPath: '_ai_bundles/hot-core.md',
        text: summaryMd,
      },
    ]);
    ctx.citedSources = merged.allSources;
    const assigned =
      merged.addedSources[0] ||
      merged.allSources.find(s => s.id === `tool-radar-${subjectFilter || 'all'}`);

    return {
      toolResult: {
        citeKey: assigned?.citeKey || '',
        recurringWeakTopics: topTopics,
        recentMistakes: mistakes,
        semanticClusters: filteredClusters,
      },
      addedSources: merged.addedSources,
      summary: `Radar: ${topTopics.length} weak topics, ${filteredClusters.length} clusters${assigned?.citeKey ? ` [${assigned.citeKey}]` : ''}`,
      layerLabel: 'Semantic + Radar',
      durationMs: Date.now() - t0,
    };
  }

  return {
    toolResult: { error: `Unknown KB tool: ${name}` },
    addedSources: [],
    summary: `Unknown tool: ${name}`,
    layerLabel: 'Unknown',
    durationMs: Date.now() - t0,
  };
}
