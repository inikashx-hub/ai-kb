/**
 * code/repo-graph.mjs
 *
 * Lightweight deterministic repository symbol & dependency graph with
 * CuraLoc-style planned fault localization and budgeted RepoMap context.
 */

const STOP_WORDS = new Set([
  'the', 'and', 'for', 'with', 'that', 'this', 'from', 'into', 'when', 'where',
  'what', 'which', 'how', 'fix', 'bug', 'add', 'update', 'change', 'make', 'use',
  'file', 'code', 'function', 'class', 'const', 'let', 'var', 'return', 'error',
  'issue', 'check', 'run', 'test', 'tests', 'please', 'need', 'should', 'could',
]);

const CODE_EXT_RE = /\.(?:js|mjs|cjs|ts|tsx|jsx|mts|cts|py|go|rs)$/i;

function normalizePath(p = '') {
  return String(p || '').replace(/\\/g, '/').replace(/^\.\//, '').replace(/^\/+/, '');
}

function dirnamePosix(p = '') {
  const clean = normalizePath(p);
  const idx = clean.lastIndexOf('/');
  return idx === -1 ? '' : clean.slice(0, idx);
}

function joinPosix(dir = '', rel = '') {
  const stack = (dir ? dir.split('/') : []).concat(String(rel || '').split('/'));
  const out = [];
  for (const seg of stack) {
    if (!seg || seg === '.') continue;
    if (seg === '..') out.pop();
    else out.push(seg);
  }
  return out.join('/');
}

function resolveImportTarget(fromPath, spec, knownPaths) {
  if (!spec || (!spec.startsWith('.') && !spec.startsWith('/'))) return null;
  const base = spec.startsWith('/') ? normalizePath(spec) : joinPosix(dirnamePosix(fromPath), spec);
  const candidates = [base];

  // Handle TypeScript ESM .js -> .ts mapping and extensionless imports
  if (/\.js$/i.test(base)) {
    const stem = base.slice(0, -3);
    candidates.push(`${stem}.ts`, `${stem}.tsx`, `${stem}.mjs`, `${stem}.cjs`, `${stem}.jsx`);
  }
  for (const ext of ['.ts', '.tsx', '.js', '.mjs', '.cjs', '.jsx', '.py', '.go', '.rs']) {
    candidates.push(`${base}${ext}`);
  }
  for (const idx of ['index.ts', 'index.tsx', 'index.js', 'index.mjs']) {
    candidates.push(joinPosix(base, idx));
  }
  for (const c of candidates) {
    if (knownPaths.has(c)) return c;
  }
  return null;
}

function extractSymbolsAndImports(filePath, content = '') {
  const text = String(content || '');
  const lines = text.split(/\r?\n/);
  const symbols = [];
  const rawImports = [];
  const isPy = /\.py$/i.test(filePath);
  const seenSyms = new Set();

  const pushSym = (name, kind, line, exported = false, signature = '') => {
    const cleanName = String(name || '').trim();
    if (!cleanName || cleanName.length < 2) return;
    const key = `${kind}:${cleanName}:${line}`;
    if (seenSyms.has(key)) return;
    seenSyms.add(key);
    symbols.push({
      name: cleanName,
      kind,
      line,
      exported: Boolean(exported),
      signature: String(signature || '').trim().slice(0, 140),
    });
  };

  for (let i = 0; i < lines.length; i++) {
    const line = lines[i];
    const lineNo = i + 1;

    if (isPy) {
      let m = line.match(/^\s*(?:async\s+)?def\s+([A-Za-z_][A-Za-z0-9_]*)\s*\(/);
      if (m) pushSym(m[1], 'function', lineNo, !m[1].startsWith('_'), line);
      m = line.match(/^\s*class\s+([A-Za-z_][A-Za-z0-9_]*)\b/);
      if (m) pushSym(m[1], 'class', lineNo, !m[1].startsWith('_'), line);
      m = line.match(/^\s*from\s+(\.+[A-Za-z0-9_.]*)\s+import\b/);
      if (m) rawImports.push(m[1].replace(/^\.+/, m[1].startsWith('..') ? '../' : './').replace(/\./g, '/'));
      continue;
    }

    // Imports / requires / re-exports
    let m = line.match(/\b(?:import|export)\s+(?:type\s+)?(?:[\s\S]*?\s+from\s+)?['"]([^'"]+)['"]/);
    if (m) rawImports.push(m[1]);
    m = line.match(/\brequire\s*\(\s*['"]([^'"]+)['"]\s*\)/);
    if (m) rawImports.push(m[1]);

    // JS/TS declarations
    m = line.match(/^\s*(export\s+)?(?:default\s+)?(?:async\s+)?function\s+([A-Za-z_$][A-Za-z0-9_$]*)\s*(?:<[^>]*>)?\s*\(/);
    if (m) { pushSym(m[2], 'function', lineNo, Boolean(m[1]), line); continue; }
    m = line.match(/^\s*(export\s+)?(?:default\s+)?(?:abstract\s+)?class\s+([A-Za-z_$][A-Za-z0-9_$]*)\b/);
    if (m) { pushSym(m[2], 'class', lineNo, Boolean(m[1]), line); continue; }
    m = line.match(/^\s*(export\s+)?(?:interface|type|enum)\s+([A-Za-z_$][A-Za-z0-9_$]*)\b/);
    if (m) { pushSym(m[2], 'type', lineNo, Boolean(m[1]), line); continue; }
    m = line.match(/^\s*(export\s+)?(?:const|let|var)\s+([A-Za-z_$][A-Za-z0-9_$]*)\s*(?::[^=]+)?=\s*(?:async\s*)?(?:\([^)]*\)|[A-Za-z_$][A-Za-z0-9_$]*)\s*=>/);
    if (m) { pushSym(m[2], 'function', lineNo, Boolean(m[1]), line); continue; }
    m = line.match(/^\s*(export\s+)(?:const|let|var)\s+([A-Za-z_$][A-Za-z0-9_$]*)\b/);
    if (m) { pushSym(m[2], 'const', lineNo, true, line); continue; }
  }

  return { symbols, rawImports, lineCount: lines.length };
}

function tokenizeQuery(query = '') {
  const raw = String(query || '');
  const parts = raw.match(/[A-Za-z0-9_$]{2,}/g) || [];
  const out = new Set();
  for (const p of parts) {
    const low = p.toLowerCase();
    if (!STOP_WORDS.has(low)) out.add(low);
    // Split camelCase / PascalCase / snake_case identifiers into sub-tokens
    const split = p
      .replace(/([a-z0-9])([A-Z])/g, '$1 $2')
      .split(/[_\-\s]+/)
      .map(s => s.toLowerCase())
      .filter(s => s.length >= 2 && !STOP_WORDS.has(s));
    for (const s of split) out.add(s);
  }
  return Array.from(out);
}

/**
 * Build an in-memory symbol & dependency graph from a Map<relPath, content>
 * (or plain object `{ [relPath]: content }`).
 */
export function buildCodeGraph(filesInput = new Map()) {
  const entries = filesInput instanceof Map
    ? Array.from(filesInput.entries())
    : Object.entries(filesInput || {});

  const knownPaths = new Set(entries.map(([p]) => normalizePath(p)));
  const nodes = new Map();
  const edges = [];
  let totalSymbols = 0;

  for (const [rawPath, rawContent] of entries) {
    const relPath = normalizePath(rawPath);
    const content = String(rawContent ?? '');
    const isCode = CODE_EXT_RE.test(relPath);
    const { symbols, rawImports, lineCount } = isCode
      ? extractSymbolsAndImports(relPath, content)
      : { symbols: [], rawImports: [], lineCount: content.split(/\r?\n/).length };

    totalSymbols += symbols.length;
    nodes.set(relPath, {
      path: relPath,
      symbols,
      imports: [],
      importedBy: [],
      lineCount,
      rawImports,
      bytes: content.length,
    });
  }

  for (const node of nodes.values()) {
    const seen = new Set();
    for (const spec of node.rawImports) {
      const target = resolveImportTarget(node.path, spec, knownPaths);
      if (!target || target === node.path || seen.has(target)) continue;
      seen.add(target);
      node.imports.push(target);
      const targetNode = nodes.get(target);
      if (targetNode) targetNode.importedBy.push(node.path);
      edges.push({ from: node.path, to: target, kind: 'import' });
    }
    delete node.rawImports;
  }

  // Build inverted symbol index for fast localization
  const symbolIndex = new Map();
  for (const node of nodes.values()) {
    for (const sym of node.symbols) {
      const key = sym.name.toLowerCase();
      if (!symbolIndex.has(key)) symbolIndex.set(key, []);
      symbolIndex.get(key).push({ path: node.path, symbol: sym });
    }
  }

  return {
    nodes,
    edges,
    symbolIndex,
    stats: {
      files: nodes.size,
      symbols: totalSymbols,
      edges: edges.length,
    },
  };
}

function buildCompactRepoMapSnippet(node, content = '', matchedSymbols = []) {
  const highlights = matchedSymbols.length > 0
    ? matchedSymbols
    : node.symbols.filter(s => s.exported).slice(0, 6);
  const symText = highlights.length
    ? highlights.slice(0, 6).map(s => `${s.kind} ${s.name}@L${s.line}`).join(', ')
    : '';
  if (symText) return symText;
  const firstLines = String(content || '').split(/\r?\n/).filter(l => l.trim()).slice(0, 2);
  return firstLines.join(' | ').slice(0, 140);
}

/**
 * Localize the most relevant repository files for a natural-language task query
 * using symbol exact matches, path matches, content term hits, and 1-hop graph propagation.
 */
export function localizeRelevantFiles(
  graph,
  query = '',
  { files = new Map(), topK = 5, maxPromptChars = 2400, coChangeEdges = [] } = {}
) {
  if (!graph || !graph.nodes || graph.nodes.size === 0) {
    return { query: String(query || ''), tokens: [], results: [], promptContext: '' };
  }
  const filesMap = files instanceof Map ? files : new Map(Object.entries(files || {}));
  const tokens = tokenizeQuery(query);
  const rawQueryLower = String(query || '').toLowerCase();

  const baseScores = new Map();
  const matchedSymsByFile = new Map();
  const reasonsByFile = new Map();

  for (const [relPath, node] of graph.nodes.entries()) {
    let score = 0;
    const reasons = [];
    const matchedSyms = [];
    const pathLower = relPath.toLowerCase();
    const content = String(filesMap.get(relPath) ?? '');
    const contentLower = content.toLowerCase();

    for (const sym of node.symbols) {
      const symLow = sym.name.toLowerCase();
      if (rawQueryLower.includes(symLow) && symLow.length >= 3) {
        score += sym.exported ? 18 : 12;
        matchedSyms.push(sym);
        reasons.push(`symbol:${sym.name}`);
      } else if (tokens.some(t => symLow.includes(t) && t.length >= 3)) {
        score += sym.exported ? 6 : 4;
        matchedSyms.push(sym);
        reasons.push(`symbol~${sym.name}`);
      }
    }

    for (const tok of tokens) {
      if (pathLower.includes(tok)) {
        score += 5;
        reasons.push(`path:${tok}`);
      }
      if (contentLower) {
        let hits = 0;
        let idx = contentLower.indexOf(tok);
        while (idx !== -1 && hits < 5) {
          hits += 1;
          idx = contentLower.indexOf(tok, idx + tok.length);
        }
        if (hits > 0) {
          score += Math.min(4, hits) * 1.25;
        }
      }
    }

    // Small boost for central well-imported files when query matches exist
    if (score > 0 && node.importedBy.length > 0) {
      score += Math.min(3, node.importedBy.length * 0.6);
    }

    baseScores.set(relPath, score);
    matchedSymsByFile.set(relPath, matchedSyms);
    reasonsByFile.set(relPath, Array.from(new Set(reasons)).slice(0, 5));
  }

  // 1-hop dependency propagation (CuraLoc-style neighborhood expansion)
  const finalScores = new Map(baseScores);
  for (const [relPath, node] of graph.nodes.entries()) {
    const seed = baseScores.get(relPath) || 0;
    if (seed < 6) continue;
    for (const dep of node.imports) {
      finalScores.set(dep, (finalScores.get(dep) || 0) + seed * 0.28);
      const r = reasonsByFile.get(dep) || [];
      if (!r.includes(`dep-of:${relPath}`)) {
        r.push(`dep-of:${relPath}`);
        reasonsByFile.set(dep, r.slice(0, 6));
      }
    }
    for (const caller of node.importedBy) {
      finalScores.set(caller, (finalScores.get(caller) || 0) + seed * 0.22);
      const r = reasonsByFile.get(caller) || [];
      if (!r.includes(`imports:${relPath}`)) {
        r.push(`imports:${relPath}`);
        reasonsByFile.set(caller, r.slice(0, 6));
      }
    }
  }

  // Stratum L0 git co-change frequency propagation
  if (Array.isArray(coChangeEdges) && coChangeEdges.length > 0) {
    for (const edge of coChangeEdges) {
      const a = normalizePath(edge?.from || '');
      const b = normalizePath(edge?.to || '');
      if (!a || !b || a === b || !graph.nodes.has(a) || !graph.nodes.has(b)) continue;
      const count = Math.max(1, Number(edge?.count) || 1);
      const weight = Math.max(0.15, Math.min(1, Number(edge?.weight) || 0.5));
      const seedA = baseScores.get(a) || 0;
      const seedB = baseScores.get(b) || 0;
      if (seedA >= 4) {
        finalScores.set(b, (finalScores.get(b) || 0) + seedA * 0.25 * weight);
        const r = reasonsByFile.get(b) || [];
        const tag = `co-change:${a}(${count}x)`;
        if (!r.includes(tag)) {
          r.push(tag);
          reasonsByFile.set(b, r.slice(0, 6));
        }
      }
      if (seedB >= 4) {
        finalScores.set(a, (finalScores.get(a) || 0) + seedB * 0.25 * weight);
        const r = reasonsByFile.get(a) || [];
        const tag = `co-change:${b}(${count}x)`;
        if (!r.includes(tag)) {
          r.push(tag);
          reasonsByFile.set(a, r.slice(0, 6));
        }
      }
    }
  }

  const ranked = Array.from(graph.nodes.values())
    .map(node => ({
      node,
      score: Number((finalScores.get(node.path) || 0).toFixed(2)),
    }))
    .sort((a, b) => b.score - a.score || b.node.importedBy.length - a.node.importedBy.length || a.node.path.localeCompare(b.node.path))
    .slice(0, Math.max(1, Math.min(20, Number(topK) || 5)));

  const results = ranked.map(({ node, score }) => {
    const matchedSymbols = (matchedSymsByFile.get(node.path) || []).slice(0, 6);
    const content = filesMap.get(node.path) ?? '';
    return {
      path: node.path,
      score,
      lineCount: node.lineCount,
      imports: node.imports,
      importedBy: node.importedBy,
      matchedSymbols: matchedSymbols.map(s => ({ name: s.name, kind: s.kind, line: s.line, exported: s.exported })),
      reasons: reasonsByFile.get(node.path) || [],
      snippet: buildCompactRepoMapSnippet(node, content, matchedSymbols),
    };
  });

  const promptLines = ['Relevant repository map (planned localization):'];
  let usedChars = promptLines[0].length;
  for (const r of results) {
    const symPart = r.matchedSymbols.length
      ? ` | symbols: ${r.matchedSymbols.map(s => `${s.name}@L${s.line}`).join(', ')}`
      : '';
    const relPart = r.imports.length || r.importedBy.length
      ? ` | deps: ${r.imports.length} out / ${r.importedBy.length} in`
      : '';
    const line = `- ${r.path} (score=${r.score}${symPart}${relPart})${r.snippet ? `\n  ${r.snippet}` : ''}`;
    if (usedChars + line.length + 1 > maxPromptChars) break;
    promptLines.push(line);
    usedChars += line.length + 1;
  }

  return {
    query: String(query || ''),
    tokens,
    results,
    promptContext: promptLines.join('\n'),
  };
}
