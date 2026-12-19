import path from 'node:path';

const IMPORT_RE = /(?:import\s+(?:[\s\S]*?\s+from\s+)?|export\s+[\s\S]*?\s+from\s+|require\s*\(\s*)['"]([^'"]+)['"]/g;
const SYMBOL_RE = /(?:export\s+)?(?:async\s+)?(?:function|class)\s+([A-Za-z_$][A-Za-z0-9_$]*)|export\s+(?:const|let|var|type|interface|enum)\s+([A-Za-z_$][A-Za-z0-9_$]*)/g;

function resolveImportPath(fromFile, spec, allPaths) {
  if (!spec.startsWith('.')) return null;
  const dir = path.posix.dirname(fromFile);
  const raw = path.posix.normalize(path.posix.join(dir, spec));
  const candidates = [
    raw,
    raw.replace(/\.js$/, '.ts'),
    raw.replace(/\.js$/, '.tsx'),
    raw.replace(/\.mjs$/, '.ts'),
    `${raw}.ts`,
    `${raw}.tsx`,
    `${raw}.js`,
    `${raw}.mjs`,
    `${raw}/index.ts`,
    `${raw}/index.js`,
    `${raw}/index.mjs`,
  ];
  for (const c of candidates) {
    if (allPaths.has(c)) return c;
  }
  return null;
}

export function buildCodeGraph(filesInput = new Map()) {
  const entries = filesInput instanceof Map
    ? Array.from(filesInput.entries())
    : Object.entries(filesInput || {});
  const allPaths = new Set(entries.map(([p]) => String(p).replace(/\\/g, '/')));
  const nodesMap = new Map();
  const edges = [];

  for (const [rawPath, content] of entries) {
    const filePath = String(rawPath).replace(/\\/g, '/');
    const text = String(content ?? '');
    const symbols = [];
    const symSet = new Set();
    let m;
    SYMBOL_RE.lastIndex = 0;
    while ((m = SYMBOL_RE.exec(text)) && symbols.length < 80) {
      const name = m[1] || m[2];
      if (name && !symSet.has(name)) {
        symSet.add(name);
        symbols.push(name);
      }
    }
    nodesMap.set(filePath, {
      path: filePath,
      symbols,
      imports: [],
      importedBy: [],
      inDegree: 0,
      outDegree: 0,
      lines: text ? text.split(/\r?\n/).length : 0,
    });
  }

  for (const [rawPath, content] of entries) {
    const filePath = String(rawPath).replace(/\\/g, '/');
    const text = String(content ?? '');
    const fromNode = nodesMap.get(filePath);
    if (!fromNode) continue;
    let m;
    IMPORT_RE.lastIndex = 0;
    const seen = new Set();
    while ((m = IMPORT_RE.exec(text))) {
      const target = resolveImportPath(filePath, m[1], allPaths);
      if (!target || target === filePath || seen.has(target)) continue;
      seen.add(target);
      fromNode.imports.push(target);
      fromNode.outDegree += 1;
      const toNode = nodesMap.get(target);
      if (toNode) {
        toNode.importedBy.push(filePath);
        toNode.inDegree += 1;
      }
      edges.push({ from: filePath, to: target, kind: 'import' });
    }
  }

  const nodes = Array.from(nodesMap.values());
  const totalSymbols = nodes.reduce((acc, n) => acc + n.symbols.length, 0);
  return {
    nodes,
    files: nodesMap,
    edges,
    stats: {
      files: nodes.length,
      symbols: totalSymbols,
      edges: edges.length,
    },
  };
}

export function localizeRelevantFiles(graph, query = '', opts = {}) {
  const tokens = String(query || '')
    .toLowerCase()
    .split(/[^a-z0-9_./-]+/)
    .filter(t => t.length >= 2);
  const topK = Math.max(1, Math.min(30, Number(opts.topK) || 6));
  const filesMap = opts.files instanceof Map ? opts.files : null;
  const coChangeEdges = Array.isArray(opts.coChangeEdges) ? opts.coChangeEdges : [];
  const nodes = Array.isArray(graph?.nodes) ? graph.nodes : [];

  const scored = nodes.map(node => {
    let score = 0;
    const matchedSymbols = [];
    const pathLower = node.path.toLowerCase();
    for (const tok of tokens) {
      if (pathLower.includes(tok)) score += 6;
      for (const sym of node.symbols || []) {
        if (sym.toLowerCase().includes(tok)) {
          score += 5;
          if (!matchedSymbols.includes(sym)) matchedSymbols.push(sym);
        }
      }
      if (filesMap && filesMap.has(node.path)) {
        const body = String(filesMap.get(node.path) || '').toLowerCase();
        if (body.includes(tok)) score += 2;
      }
    }
    score += Math.min(4, (node.inDegree || 0) * 0.5);
    return {
      path: node.path,
      score,
      symbols: node.symbols.slice(0, 12),
      matchedSymbols: matchedSymbols.slice(0, 10),
      imports: node.imports.slice(0, 8),
      importedBy: node.importedBy.slice(0, 8),
      lines: node.lines,
    };
  });

  scored.sort((a, b) => b.score - a.score);
  const top = scored.filter(x => x.score > 0).slice(0, topK);
  const topPaths = new Set(top.map(x => x.path));
  const coChanged = [];
  for (const e of coChangeEdges) {
    if (topPaths.has(e.a) && !topPaths.has(e.b)) coChanged.push(e.b);
    else if (topPaths.has(e.b) && !topPaths.has(e.a)) coChanged.push(e.a);
  }

  const promptContext = top
    .map(r => `- ${r.path} (score ${r.score.toFixed(1)}, symbols: ${(r.matchedSymbols.length ? r.matchedSymbols : r.symbols).slice(0, 5).join(', ') || 'n/a'})`)
    .join('\n');

  return {
    query: String(query || ''),
    topK,
    results: top,
    coChangeSuggestions: Array.from(new Set(coChanged)).slice(0, 6),
    promptContext,
  };
}
