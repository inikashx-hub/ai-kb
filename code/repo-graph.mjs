import { normalizeWorkspacePath } from './workspace-core.mjs';

export const DEFAULT_PPR_ITERATIONS = 10;
export const DEFAULT_PPR_DAMPING = 0.65;
export const DEFAULT_LOCALIZE_TOP_K = 5;

const STOP_WORDS = new Set([
  'the', 'and', 'for', 'with', 'that', 'this', 'from', 'into', 'when', 'where',
  'what', 'how', 'fix', 'bug', 'add', 'update', 'change', 'make', 'file', 'files',
  'code', 'in', 'on', 'of', 'to', 'a', 'an', 'is', 'are', 'be', 'it', 'by', 'or',
]);

function normalizeFilesMap(filesInput) {
  if (filesInput instanceof Map) return filesInput;
  const map = new Map();
  if (filesInput && typeof filesInput === 'object') {
    for (const [k, v] of Object.entries(filesInput)) {
      const rel = normalizeWorkspacePath(k);
      if (rel) map.set(rel, String(v ?? ''));
    }
  }
  return map;
}

function tokenize(text = '') {
  const raw = String(text || '');
  const exact = raw
    .toLowerCase()
    .split(/[^a-z0-9_]+/)
    .filter(tok => tok.length >= 2 && !STOP_WORDS.has(tok));
  const split = raw
    .replace(/([a-z0-9])([A-Z])/g, '$1 $2')
    .toLowerCase()
    .split(/[^a-z0-9_]+/)
    .filter(tok => tok.length >= 2 && !STOP_WORDS.has(tok));
  return [...exact, ...split];
}

function dirnamePosix(relPath = '') {
  const idx = relPath.lastIndexOf('/');
  return idx >= 0 ? relPath.slice(0, idx) : '';
}

function joinPosix(baseDir = '', relative = '') {
  const raw = `${baseDir ? `${baseDir}/` : ''}${relative}`;
  const parts = raw.split('/');
  const out = [];
  for (const part of parts) {
    if (!part || part === '.') continue;
    if (part === '..') out.pop();
    else out.push(part);
  }
  return out.join('/');
}

/**
 * Resolves a relative import specifier to a known workspace path when present.
 */
export function resolveImportPath(fromPath, rawSpecifier, knownPaths) {
  const spec = String(rawSpecifier || '').trim();
  if (!spec || (!spec.startsWith('./') && !spec.startsWith('../'))) return null;
  const base = joinPosix(dirnamePosix(normalizeWorkspacePath(fromPath)), spec);
  const candidates = [
    base,
    `${base}.js`,
    `${base}.mjs`,
    `${base}.cjs`,
    `${base}.ts`,
    `${base}.tsx`,
    `${base}.jsx`,
    `${base}/index.js`,
    `${base}/index.mjs`,
    `${base}/index.ts`,
    `${base}/index.tsx`,
  ];
  for (const c of candidates) {
    if (knownPaths.has(c)) return c;
  }
  return null;
}

/**
 * Regex-extracts import/export edges and top-level function/class/const definitions.
 */
export function extractFileGraphInfo(content = '', filePath = '') {
  const rel = normalizeWorkspacePath(filePath);
  const src = String(content ?? '').replace(/\r\n/g, '\n');
  const imports = new Set();
  const exports = new Set();
  const symbols = new Set();

  const importPatterns = [
    /\b(?:import|export)\s+(?:type\s+)?(?:[\s\S]*?\s+from\s+)?['"]([^'"]+)['"]/g,
    /\bimport\s*\(\s*['"]([^'"]+)['"]\s*\)/g,
    /\brequire\s*\(\s*['"]([^'"]+)['"]\s*\)/g,
  ];
  for (const rx of importPatterns) {
    let m;
    while ((m = rx.exec(src)) !== null) {
      if (m[1]) imports.add(m[1].trim());
    }
  }

  const declRe = /^[ \t]*(export\s+(?:default\s+)?)?(?:async\s+)?(?:function|class|const|let|var)\s+([A-Za-z_$][A-Za-z0-9_$]*)\b/gm;
  let dm;
  while ((dm = declRe.exec(src)) !== null) {
    const isExported = Boolean(dm[1]);
    const name = dm[2];
    if (!name) continue;
    symbols.add(name);
    if (isExported) exports.add(name);
  }

  const namedExportRe = /^[ \t]*export\s*\{([^}]+)\}/gm;
  let em;
  while ((em = namedExportRe.exec(src)) !== null) {
    for (const part of em[1].split(',')) {
      const clean = part.trim().split(/\s+as\s+/i).pop()?.trim();
      if (clean && /^[A-Za-z_$][A-Za-z0-9_$]*$/.test(clean)) {
        exports.add(clean);
        symbols.add(clean);
      }
    }
  }

  return {
    path: rel,
    imports: Array.from(imports),
    resolvedImports: [],
    symbols: Array.from(symbols),
    exports: Array.from(exports),
    lineCount: src.length === 0 ? 0 : src.split('\n').length,
  };
}

/**
 * Builds a lightweight in-memory code graph (RepoGraph / LocAgent style) with zero external deps.
 */
export function buildCodeGraph(filesInput) {
  const filesMap = normalizeFilesMap(filesInput);
  const knownPaths = new Set(filesMap.keys());
  const nodes = new Map();
  const symbolIndex = new Map();
  let edgeCount = 0;

  for (const [rel, content] of filesMap.entries()) {
    const info = extractFileGraphInfo(content, rel);
    const resolved = [];
    for (const spec of info.imports) {
      const target = resolveImportPath(rel, spec, knownPaths);
      if (target && target !== rel && !resolved.includes(target)) {
        resolved.push(target);
      }
    }
    edgeCount += resolved.length;
    nodes.set(rel, {
      ...info,
      resolvedImports: resolved,
      importedBy: [],
    });

    for (const sym of info.symbols) {
      const key = sym.toLowerCase();
      let list = symbolIndex.get(key);
      if (!list) {
        list = [];
        symbolIndex.set(key, list);
      }
      if (!list.includes(rel)) list.push(rel);
    }
  }

  for (const node of nodes.values()) {
    for (const dep of node.resolvedImports) {
      const target = nodes.get(dep);
      if (target && !target.importedBy.includes(node.path)) {
        target.importedBy.push(node.path);
      }
    }
  }

  return {
    nodes,
    symbolIndex,
    stats: {
      fileCount: nodes.size,
      edgeCount,
      symbolCount: symbolIndex.size,
    },
  };
}

/**
 * Lightweight BM25 keyword scorer over path, symbol definitions, and file contents.
 */
export function rankFilesBM25(graph, filesInput, query = '') {
  const filesMap = normalizeFilesMap(filesInput);
  const qTokens = Array.from(new Set(tokenize(query)));
  const paths = Array.from(graph.nodes.keys());
  const N = paths.length;
  const scores = new Map();
  const matchedTermsMap = new Map();

  if (N === 0 || qTokens.length === 0) {
    for (const p of paths) {
      scores.set(p, 0);
      matchedTermsMap.set(p, []);
    }
    return { scores, matchedTerms: matchedTermsMap, queryTokens: qTokens };
  }

  const docs = new Map();
  const df = new Map();
  let totalLen = 0;

  for (const p of paths) {
    const node = graph.nodes.get(p);
    // Boost path and symbol tokens naturally by repeating them in the indexed doc tokens.
    const pathToks = tokenize(p);
    const symToks = tokenize(node.symbols.join(' '));
    const bodyToks = tokenize(filesMap.get(p) || '');
    const allToks = [...pathToks, ...pathToks, ...symToks, ...symToks, ...symToks, ...bodyToks];
    const tf = new Map();
    for (const t of allToks) tf.set(t, (tf.get(t) || 0) + 1);
    docs.set(p, { tf, len: allToks.length });
    totalLen += allToks.length;

    for (const qt of qTokens) {
      if (tf.has(qt)) df.set(qt, (df.get(qt) || 0) + 1);
    }
  }

  const avgdl = Math.max(1, totalLen / N);
  const k1 = 1.5;
  const b = 0.75;

  for (const p of paths) {
    const doc = docs.get(p);
    let score = 0;
    const matched = [];
    for (const qt of qTokens) {
      const freq = doc.tf.get(qt) || 0;
      if (freq === 0) continue;
      matched.push(qt);
      const docFreq = df.get(qt) || 0;
      const idf = Math.log(1 + (N - docFreq + 0.5) / (docFreq + 0.5));
      const denom = freq + k1 * (1 - b + b * (doc.len / avgdl));
      score += idf * ((freq * (k1 + 1)) / denom);
    }
    scores.set(p, score);
    matchedTermsMap.set(p, matched);
  }

  return { scores, matchedTerms: matchedTermsMap, queryTokens: qTokens };
}

/**
 * Runs BM25 seeding + 10-iteration Personalized PageRank over the import/export graph
 * to deterministically localize the top 3-5 structurally relevant files/symbols.
 */
export function localizeRelevantFiles(graphOrFiles, query = '', options = {}) {
  const isGraph = graphOrFiles && graphOrFiles.nodes instanceof Map;
  const filesMap = normalizeFilesMap(options?.files || (isGraph ? {} : graphOrFiles));
  const graph = isGraph ? graphOrFiles : buildCodeGraph(filesMap);

  const topK = Math.max(1, Math.min(20, Number(options?.topK) || DEFAULT_LOCALIZE_TOP_K));
  const iterations = Math.max(1, Math.min(30, Number(options?.iterations) || DEFAULT_PPR_ITERATIONS));
  const damping = Number.isFinite(Number(options?.damping)) ? Number(options.damping) : DEFAULT_PPR_DAMPING;

  const paths = Array.from(graph.nodes.keys());
  if (paths.length === 0) {
    return { query: String(query || ''), topK, iterations, results: [], promptContext: 'OK: workspace has 0 files to localize.' };
  }

  const { scores: bm25Scores, matchedTerms } = rankFilesBM25(graph, filesMap, query);
  const seedSum = Array.from(bm25Scores.values()).reduce((a, b) => a + b, 0);

  const teleport = new Map();
  for (const p of paths) {
    teleport.set(p, seedSum > 0 ? bm25Scores.get(p) / seedSum : 1 / paths.length);
  }

  // Bidirectional adjacency list so imports AND callers share graph relevance.
  const neighbors = new Map();
  for (const p of paths) {
    const node = graph.nodes.get(p);
    neighbors.set(p, Array.from(new Set([...node.resolvedImports, ...node.importedBy])));
  }

  let rank = new Map(paths.map(p => [p, teleport.get(p)]));
  for (let iter = 0; iter < iterations; iter += 1) {
    const next = new Map(paths.map(p => [p, (1 - damping) * teleport.get(p)]));
    let danglingMass = 0;

    for (const p of paths) {
      const r = rank.get(p);
      const adj = neighbors.get(p);
      if (!adj.length) {
        danglingMass += r;
        continue;
      }
      const share = (damping * r) / adj.length;
      for (const nb of adj) {
        next.set(nb, (next.get(nb) || 0) + share);
      }
    }

    if (danglingMass > 0) {
      for (const p of paths) {
        next.set(p, next.get(p) + damping * danglingMass * teleport.get(p));
      }
    }
    rank = next;
  }

  const ranked = paths
    .map(p => {
      const node = graph.nodes.get(p);
      const bm25 = bm25Scores.get(p) || 0;
      const ppr = rank.get(p) || 0;
      const matched = matchedTerms.get(p) || [];
      const normBm25 = seedSum > 0 ? bm25 / seedSum : 0;
      // Blend normalized BM25 (definition/filename precision) with 10-iter PPR (structural neighbor recall).
      const score = Number((normBm25 * 0.65 + ppr * 0.35).toFixed(4));
      const reason = matched.length
        ? `keyword match (${matched.join(', ')}) + graph rank`
        : (node.resolvedImports.length || node.importedBy.length)
          ? 'linked via import graph'
          : 'baseline graph score';
      return {
        path: p,
        score,
        bm25Score: Number(bm25.toFixed(4)),
        pprScore: Number(ppr.toFixed(4)),
        symbols: node.symbols.slice(0, 12),
        imports: node.resolvedImports,
        importedBy: node.importedBy,
        matchedTerms: matched,
        reason,
      };
    })
    .sort((a, b) => b.score - a.score || a.path.localeCompare(b.path))
    .slice(0, topK);

  const lines = [
    `Localized top ${ranked.length} file(s) for "${String(query || '').trim()}" (${iterations}-iter PPR):`,
    ...ranked.map((r, i) => {
      const syms = r.symbols.length ? ` [symbols: ${r.symbols.slice(0, 6).join(', ')}]` : '';
      return `${i + 1}. ${r.path} (score ${r.score})${syms} — ${r.reason}`;
    }),
  ];

  return {
    query: String(query || '').trim(),
    topK,
    iterations,
    results: ranked,
    promptContext: lines.join('\n'),
  };
}

/**
 * Parses `/fix <task>` command for the Agentless 3-phase pipeline.
 */
export function parseFixCommand(raw = '') {
  const trimmed = String(raw || '').trim();
  if (!/^\/fix\b/i.test(trimmed)) return { matched: false, task: '' };
  return { matched: true, task: trimmed.slice(4).trim() };
}
