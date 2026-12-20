/**
 * lib/coding-localization.mjs
 *
 * Extracted session localization & heterogeneous call-graph / Personalized
 * PageRank (PPR) / BM25 neighborhood expansion subsystem from server-coding.mjs.
 */

import fs from 'node:fs';
import path from 'node:path';
import { evaluateExpectedWorktreeEpoch } from '../web/lib/coding-session-core.mjs';
import {
  buildCodeGraph,
  expandGraphNeighborhood,
  localizeRelevantFiles,
  searchGraphEntities,
} from '../code/repo-graph.mjs';

export function createCodingLocalizationManager({
  requireSession,
  sessionCodeGraphs,
  walkTrackableFiles,
  loadStratumStore,
}) {
  const localizeSessionFiles = ({
    workspaceId = 'default',
    sessionId = '',
    query = '',
    mode = 'localize',
    seedEntities = [],
    hops = 2,
    direction = 'both',
    edgeKinds = [],
    kinds = [],
    maxNodes = 24,
    pprAlpha = undefined,
    includeEntities = true,
    topK = 5,
    maxFiles = 2_000,
    expectedEpoch = undefined,
  } = {}) => {
    const chk = requireSession(workspaceId, sessionId);
    if (!chk.ok) return chk;
    const s = chk.session;
    const epChk = evaluateExpectedWorktreeEpoch(s.worktreeEpoch, expectedEpoch);
    if (!epChk.ok) return epChk;
    const normMode =
      mode === 'search_entity' || mode === 'expand_call_graph' ? mode : 'localize';
    const cleanQuery = String(query || '').trim();
    const normalizedSeeds = Array.isArray(seedEntities)
      ? seedEntities.map(v => String(v || '').trim()).filter(Boolean)
      : [];
    if (normMode !== 'expand_call_graph' && !cleanQuery) {
      return {
        ok: true,
        sessionId: s.sessionId,
        mode: normMode,
        query: '',
        worktreeEpoch: epChk.currentEpoch,
        topK: Number(topK) || 5,
        results: [],
        entityResults: [],
        promptContext: '',
      };
    }
    if (normMode === 'expand_call_graph' && normalizedSeeds.length === 0 && !cleanQuery) {
      return {
        ok: false,
        status: 400,
        error: 'expand_call_graph requires seedEntities or a query to seed the neighborhood.',
      };
    }
    const currentEpoch = epChk.currentEpoch;
    let cached = sessionCodeGraphs.get(s.sessionId);
    if (!cached || cached.epoch !== currentEpoch) {
      const buildEpoch = currentEpoch;
      const paths = walkTrackableFiles(s.worktreeDir, s.worktreeDir, [], 0, {
        maxFiles: Math.max(10, Math.min(10_000, Number(maxFiles) || 2_000)),
        maxDepth: 8,
        includeAllText: false,
      });
      const filesMap = new Map();
      for (const rel of paths) {
        try {
          const raw = fs.readFileSync(path.join(s.worktreeDir, rel), 'utf8');
          if (raw.includes('\0')) continue;
          filesMap.set(rel, raw);
        } catch (err) {
          if (err?.code !== 'ENOENT') {
            console.warn(`[coding-localization] Failed reading file ${rel}:`, String(err?.message || err));
          }
        }
      }
      cached = {
        graph: buildCodeGraph(filesMap, { worktreeEpoch: buildEpoch }),
        files: filesMap,
        epoch: buildEpoch,
      };
      if ((Math.max(0, Number(s.worktreeEpoch) || 0)) === buildEpoch) {
        sessionCodeGraphs.set(s.sessionId, cached);
      }
    }
    let coChangeEdges = [];
    try {
      const store = loadStratumStore(workspaceId, s.repoRoot || s.worktreeDir);
      coChangeEdges = Array.isArray(store?.l0?.coChangeEdges) ? store.l0.coChangeEdges : [];
    } catch (err) {
      console.warn('[coding-localization] Failed loading Stratum co-change edges:', String(err?.message || err));
    }

    if (normMode === 'search_entity') {
      const searched = searchGraphEntities(cached.graph, cleanQuery, {
        topK: Math.max(1, Math.min(40, Number(topK) || 12)),
        kinds: Array.isArray(kinds) ? kinds : [],
        expectedEpoch: currentEpoch,
      });
      return {
        ...searched,
        sessionId: s.sessionId,
        mode: normMode,
        worktreeEpoch: currentEpoch,
        graphStats: cached.graph.stats,
        coChangeEdgeCount: coChangeEdges.length,
      };
    }

    if (normMode === 'expand_call_graph') {
      const effectiveSeeds =
        normalizedSeeds.length > 0
          ? normalizedSeeds
          : searchGraphEntities(cached.graph, cleanQuery, { topK: 3, expectedEpoch: currentEpoch }).results.map(r => r.id);
      const expanded = expandGraphNeighborhood(cached.graph, effectiveSeeds, {
        hops,
        direction,
        edgeKinds: Array.isArray(edgeKinds) ? edgeKinds : [],
        maxNodes,
        coChangeEdges,
        expectedEpoch: currentEpoch,
      });
      return {
        ...expanded,
        sessionId: s.sessionId,
        mode: normMode,
        worktreeEpoch: currentEpoch,
        graphStats: cached.graph.stats,
        coChangeEdgeCount: coChangeEdges.length,
      };
    }

    const localized = localizeRelevantFiles(cached.graph, cleanQuery, {
      files: cached.files,
      topK: Math.max(1, Math.min(20, Number(topK) || 6)),
      coChangeEdges,
      pprAlpha,
      includeEntities,
      expectedEpoch: currentEpoch,
    });
    return {
      ...localized,
      sessionId: s.sessionId,
      mode: normMode,
      worktreeEpoch: currentEpoch,
      graphStats: cached.graph.stats,
      coChangeEdgeCount: coChangeEdges.length,
    };
  };

  return {
    localizeSessionFiles,
  };
}
