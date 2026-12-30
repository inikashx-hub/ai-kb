/**
 * Pure runtime-agnostic heterogeneous repository localization engine.
 *
 * Implements ideas from:
 *   - LocAgent (arXiv:2503.09089): heterogeneous entity/edge graph navigation
 *     (file, class, interface, type, enum, function, method, variable;
 *      import, contains, calls, extends, implements, references, co_change).
 *   - CoSIL (arXiv:2503.22424): two-phase iterative localization
 *     (module/entity search -> k-hop call-graph expansion with budget pruning).
 *   - FeatLens (arXiv:2609.26480) & SpIDER (arXiv:2512.16956): BM25 lexical
 *     seeding + Personalized PageRank (PPR) multi-hop expansion + RRF fusion.
 *
 * Zero Node.js or DOM dependencies — safe in browser, worker, and Node.
 */

export type RepoEntityKind =
  | 'file'
  | 'class'
  | 'interface'
  | 'type'
  | 'enum'
  | 'function'
  | 'method'
  | 'variable'
  | 'symbol';

export type RepoEdgeKind =
  | 'import'
  | 'contains'
  | 'calls'
  | 'extends'
  | 'implements'
  | 'references'
  | 'co_change';

export interface RepoSymbolMeta {
  name: string;
  kind: string;
  line: number;
  endLine?: number;
  exported?: boolean;
}

export interface RepoEntityNode {
  id: string;
  name: string;
  kind: RepoEntityKind;
  path: string;
  line: number;
  endLine?: number;
  exported?: boolean;
  parentId?: string;
}

export interface RepoEntityEdge {
  from: string;
  to: string;
  kind: RepoEdgeKind;
  weight?: number;
  symbol?: string;
}

export interface RepoFileNode {
  path: string;
  symbols: string[];
  symbolMeta?: RepoSymbolMeta[];
  parser?: string;
  imports: string[];
  importedBy: string[];
  inDegree: number;
  outDegree: number;
  lines: number;
}

export interface RepoCoChangeEdge {
  a?: string;
  b?: string;
  from?: string;
  to?: string;
  weight?: number;
  count?: number;
}

export interface RepoLocalizationGraph {
  worktreeEpoch?: number;
  nodes: RepoFileNode[];
  edges: Array<{ from: string; to: string; kind: string; symbol?: string; weight?: number }>;
  entities?: RepoEntityNode[];
  entityEdges?: RepoEntityEdge[];
  stats?: {
    files: number;
    symbols: number;
    edges: number;
    astFiles?: number;
    lexerFiles?: number;
    regexFiles?: number;
    entities?: number;
    entityEdges?: number;
    callEdges?: number;
    inheritEdges?: number;
    referenceEdges?: number;
    containsEdges?: number;
  };
}

export interface EdgeWeightMap {
  import: number;
  contains: number;
  calls: number;
  extends: number;
  implements: number;
  references: number;
  co_change: number;
}

const DEFAULT_EDGE_WEIGHTS: Readonly<EdgeWeightMap> = {
  calls: 1.0,
  extends: 0.95,
  implements: 0.85,
  references: 0.65,
  import: 0.55,
  co_change: 0.5,
  contains: 0.35,
};

const STOP_TOKENS: readonly string[] = [
  'the', 'and', 'for', 'with', 'from', 'that', 'this', 'into', 'when',
  'then', 'else', 'true', 'false', 'null', 'undefined', 'const', 'let',
  'var', 'function', 'return', 'export', 'import', 'default', 'async',
  'await', 'file', 'files', 'code', 'bug', 'fix', 'add', 'update',
];

/**
 * Splits text and code identifiers into normalized lexical tokens.
 * Handles camelCase, PascalCase, snake_case, kebab-case, dot.paths, and slashes.
 */
export function splitCodeTokens(input = '', opts: { keepStopWords?: boolean } = {}): string[] {
  const raw = String(input ?? '');
  if (!raw) return [];
  const expanded = raw
    .replace(/([a-z0-9])([A-Z])/g, '$1 $2')
    .replace(/([A-Z]+)([A-Z][a-z])/g, '$1 $2');
  const parts = expanded
    .toLowerCase()
    .split(/[^a-z0-9]+/)
    .filter(tok => tok.length >= 2);
  if (opts.keepStopWords) return parts;
  return parts.filter(tok => !STOP_TOKENS.includes(tok));
}

function uniqueTokens(tokens: readonly string[]): string[] {
  return Array.from(new Set(tokens));
}

function normalizeEdgeKind(raw: string | undefined): RepoEdgeKind | null {
  switch (String(raw || '').toLowerCase()) {
    case 'import':
      return 'import';
    case 'contains':
      return 'contains';
    case 'calls':
      return 'calls';
    case 'extends':
      return 'extends';
    case 'implements':
      return 'implements';
    case 'references':
      return 'references';
    case 'co_change':
      return 'co_change';
    default:
      return null;
  }
}

function toFileEntityId(filePath: string): string {
  return `file:${filePath}`;
}

function entityPathFromId(id: string): string {
  if (id.startsWith('file:')) return id.slice(5);
  const hashIdx = id.indexOf('#');
  return hashIdx >= 0 ? id.slice(0, hashIdx) : id;
}

function resolveFilePath(
  filePath: string,
  nodeMap: ReadonlyMap<string, RepoFileNode>
): string {
  if (nodeMap.has(filePath)) return filePath;
  const norm = filePath.replace(/\\/g, '/').replace(/^\.\//, '');
  return nodeMap.has(norm) ? norm : filePath;
}

/**
 * Ensures any graph (including legacy import-only graphs) exposes file-level
 * nodes, edges, and optional entity metadata without mutating the caller's object.
 */
function buildNormalizedFileAdjacency(
  graph: RepoLocalizationGraph,
  coChangeEdges: readonly RepoCoChangeEdge[],
  edgeWeights: EdgeWeightMap
): {
  fileIds: string[];
  nodeMap: Map<string, RepoFileNode>;
  neighbors: Map<string, Map<string, { weight: number; kinds: Set<RepoEdgeKind>; symbols: Set<string> }>>;
} {
  const nodes = Array.isArray(graph?.nodes) ? graph.nodes : [];
  const nodeMap = new Map<string, RepoFileNode>();
  const fileIds: string[] = [];
  const neighbors = new Map<
    string,
    Map<string, { weight: number; kinds: Set<RepoEdgeKind>; symbols: Set<string> }>
  >();

  for (const node of nodes) {
    if (!node?.path || nodeMap.has(node.path)) continue;
    nodeMap.set(node.path, node);
    fileIds.push(node.path);
    neighbors.set(node.path, new Map());
  }

  const addUndirectedFileEdge = (
    aRaw: string,
    bRaw: string,
    kind: RepoEdgeKind,
    weightScale = 1,
    symbol?: string,
    reverseScale = 0.72
  ): void => {
    const a = resolveFilePath(aRaw, nodeMap);
    const b = resolveFilePath(bRaw, nodeMap);
    if (!a || !b || a === b || !nodeMap.has(a) || !nodeMap.has(b)) return;
    const safeScale = Number.isFinite(weightScale) ? weightScale : 1;
    const baseW = (edgeWeights[kind] ?? 0.5) * Math.max(0.05, safeScale);

    const record = (from: string, to: string, w: number): void => {
      const bucket = neighbors.get(from);
      if (!bucket) return;
      let entry = bucket.get(to);
      if (!entry) {
        entry = { weight: 0, kinds: new Set<RepoEdgeKind>(), symbols: new Set<string>() };
        bucket.set(to, entry);
      }
      entry.weight += w;
      entry.kinds.add(kind);
      if (symbol) entry.symbols.add(symbol);
    };

    record(a, b, baseW);
    record(b, a, baseW * reverseScale);
  };

  for (const e of Array.isArray(graph?.edges) ? graph.edges : []) {
    const kind = normalizeEdgeKind(e.kind) || 'import';
    if (kind === 'contains') continue;
    const fromFile = entityPathFromId(e.from);
    const toFile = entityPathFromId(e.to);
    addUndirectedFileEdge(fromFile, toFile, kind, e.weight ?? 1, e.symbol);
  }

  for (const e of Array.isArray(graph?.entityEdges) ? graph.entityEdges : []) {
    const kind = normalizeEdgeKind(e.kind);
    if (!kind || kind === 'contains') continue;
    const fromFile = entityPathFromId(e.from);
    const toFile = entityPathFromId(e.to);
    addUndirectedFileEdge(fromFile, toFile, kind, e.weight ?? 1, e.symbol);
  }

  for (const ce of coChangeEdges) {
    const a = String(ce?.a || ce?.from || '').trim();
    const b = String(ce?.b || ce?.to || '').trim();
    if (!a || !b) continue;
    const rawCount = Number(ce?.count ?? ce?.weight ?? 1);
    const safeCount = Number.isFinite(rawCount) ? Math.max(1, rawCount) : 1;
    const normWeight = Math.min(2.5, Math.max(0.4, Math.log2(1 + safeCount)));
    addUndirectedFileEdge(a, b, 'co_change', normWeight, undefined, 1.0);
  }

  return { fileIds, nodeMap, neighbors };
}

export interface Bm25Options {
  k1?: number;
  b?: number;
  pathBoost?: number;
  symbolBoost?: number;
  bodyBoost?: number;
  files?: ReadonlyMap<string, string> | Record<string, string> | null;
}

/**
 * Computes field-weighted BM25 lexical scores across file paths, extracted symbols,
 * and optional file contents.
 */
export function computeBm25Scores(
  nodes: readonly RepoFileNode[],
  queryTokens: readonly string[],
  opts: Bm25Options = {}
): Map<string, { score: number; matchedSymbols: string[] }> {
  const scores = new Map<string, { score: number; matchedSymbols: string[] }>();
  const qTerms = uniqueTokens(queryTokens);
  if (!nodes.length || !qTerms.length) return scores;

  const optFinite = (raw: unknown, fallback: number): number => {
    if (raw === undefined || raw === null || raw === '') return fallback;
    const n = Number(raw);
    return Number.isFinite(n) ? n : fallback;
  };
  const k1 = Math.max(0.2, Math.min(3, optFinite(opts.k1, 1.5)));
  const b = Math.max(0, Math.min(1, optFinite(opts.b, 0.75)));
  const pathBoost = Math.max(0, optFinite(opts.pathBoost, 3.2));
  const symbolBoost = Math.max(0, optFinite(opts.symbolBoost, 2.8));
  const bodyBoost = Math.max(0, optFinite(opts.bodyBoost, 1.0));
  const filesMap: ReadonlyMap<string, string> | null = !opts.files
    ? null
    : opts.files instanceof Map
      ? opts.files
      : new Map(Object.entries(opts.files as Record<string, string>));

  interface DocEntry {
    path: string;
    pathTf: Map<string, number>;
    symTf: Map<string, number>;
    bodyTf: Map<string, number>;
    rawSymbols: Array<{ name: string; lower: string; tokens: Set<string> }>;
    docLen: number;
  }

  const docs: DocEntry[] = [];
  const df = new Map<string, number>();
  let totalLen = 0;

  const buildTf = (tokens: readonly string[]): Map<string, number> => {
    const map = new Map<string, number>();
    for (const tok of tokens) {
      map.set(tok, (map.get(tok) || 0) + 1);
    }
    return map;
  };

  for (const node of nodes) {
    const pathTokens = splitCodeTokens(node.path, { keepStopWords: true });
    const symTokens: string[] = [];
    const rawSymbols: Array<{ name: string; lower: string; tokens: Set<string> }> = [];
    for (const sym of node.symbols || []) {
      const toks = splitCodeTokens(sym, { keepStopWords: true });
      symTokens.push(...toks);
      rawSymbols.push({
        name: sym,
        lower: sym.toLowerCase(),
        tokens: new Set(toks),
      });
    }
    const bodyText = filesMap?.has(node.path) ? String(filesMap.get(node.path) || '') : '';
    // Cap body tokenization for predictable latency on very large files
    const bodyTokens = bodyText
      ? splitCodeTokens(bodyText.slice(0, 64_000), { keepStopWords: false })
      : [];

    const pathTf = buildTf(pathTokens);
    const symTf = buildTf(symTokens);
    const bodyTf = buildTf(bodyTokens);
    const docLen = Math.max(1, pathTokens.length + symTokens.length + bodyTokens.length);
    totalLen += docLen;

    const seenInDoc = new Set<string>();
    for (const term of qTerms) {
      if (pathTf.has(term) || symTf.has(term) || bodyTf.has(term)) {
        seenInDoc.add(term);
      }
    }
    for (const term of seenInDoc) {
      df.set(term, (df.get(term) || 0) + 1);
    }

    docs.push({ path: node.path, pathTf, symTf, bodyTf, rawSymbols, docLen });
  }

  const N = docs.length;
  const avgLen = Math.max(1, totalLen / N);
  const bm25Term = (tf: number, idf: number, docLen: number): number => {
    if (tf <= 0) return 0;
    const denom = tf + k1 * (1 - b + b * (docLen / avgLen));
    return idf * ((tf * (k1 + 1)) / denom);
  };

  for (const doc of docs) {
    let score = 0;
    const matchedSymSet = new Set<string>();

    for (const term of qTerms) {
      const docFreq = df.get(term) || 0;
      if (docFreq === 0) continue;
      // Lucene-style non-negative IDF smoothing
      const idf = Math.log(1 + (N - docFreq + 0.5) / (docFreq + 0.5));
      const pTf = doc.pathTf.get(term) || 0;
      const sTf = doc.symTf.get(term) || 0;
      const bTf = doc.bodyTf.get(term) || 0;
      const weightedTf = pTf * pathBoost + sTf * symbolBoost + bTf * bodyBoost;
      if (weightedTf > 0) {
        score += bm25Term(weightedTf, idf, doc.docLen);
      }
      if (sTf > 0) {
        for (const sym of doc.rawSymbols) {
          if (sym.tokens.has(term) || sym.lower.includes(term)) {
            matchedSymSet.add(sym.name);
          }
        }
      }
    }

    // Exact identifier match boost when full symbol name appears in query terms
    const qSet = new Set(qTerms);
    for (const sym of doc.rawSymbols) {
      const parts = sym.lower.split('.');
      const shortName = parts[parts.length - 1] || sym.lower;
      if (shortName.length >= 3 && qSet.has(shortName)) {
        score += 1.6;
        matchedSymSet.add(sym.name);
      }
    }

    if (score > 0) {
      scores.set(doc.path, {
        score,
        matchedSymbols: Array.from(matchedSymSet).slice(0, 12),
      });
    }
  }

  return scores;
}

export interface PprOptions {
  alpha?: number;
  iterations?: number;
  tolerance?: number;
}

/**
 * Runs Personalized PageRank (PPR) via deterministic power iteration.
 * Returns normalized probability mass per node ID summing to ~1 (when seeds exist).
 */
export function runPersonalizedPageRank(
  nodeIds: readonly string[],
  neighbors: ReadonlyMap<string, ReadonlyMap<string, { weight: number }>>,
  seeds: ReadonlyMap<string, number>,
  opts: PprOptions = {}
): Map<string, number> {
  const result = new Map<string, number>();
  if (!nodeIds.length || !seeds.size) return result;

  const alpha = Math.max(0.05, Math.min(0.85, Number(opts.alpha) || 0.25));
  const iterations = Math.max(1, Math.min(60, Math.floor(Number(opts.iterations) || 15)));
  const tolerance = Math.max(1e-9, Number(opts.tolerance) || 1e-6);

  // Normalize personalization vector
  let seedTotal = 0;
  for (const id of nodeIds) {
    const val = Number(seeds.get(id) || 0);
    if (val > 0) seedTotal += val;
  }
  if (seedTotal <= 0) return result;

  const personal = new Map<string, number>();
  const rank = new Map<string, number>();
  const outWeight = new Map<string, number>();

  for (const id of nodeIds) {
    const p = Math.max(0, Number(seeds.get(id) || 0)) / seedTotal;
    personal.set(id, p);
    rank.set(id, p);
    const nbrs = neighbors.get(id);
    let totalW = 0;
    if (nbrs) {
      for (const edge of nbrs.values()) {
        if (Number.isFinite(edge.weight)) {
          totalW += Math.max(0, edge.weight);
        }
      }
    }
    outWeight.set(id, totalW);
  }

  for (let iter = 0; iter < iterations; iter++) {
    const next = new Map<string, number>();
    let danglingMass = 0;

    for (const id of nodeIds) {
      next.set(id, alpha * (personal.get(id) || 0));
      if ((outWeight.get(id) || 0) <= 0) {
        danglingMass += rank.get(id) || 0;
      }
    }

    if (danglingMass > 0) {
      const danglingSpread = (1 - alpha) * danglingMass;
      for (const [id, p] of personal.entries()) {
        if (p > 0) {
          next.set(id, (next.get(id) || 0) + danglingSpread * p);
        }
      }
    }

    for (const id of nodeIds) {
      const r = rank.get(id) || 0;
      const totalW = outWeight.get(id) || 0;
      if (r <= 0 || totalW <= 0) continue;
      const share = ((1 - alpha) * r) / totalW;
      const nbrs = neighbors.get(id);
      if (!nbrs) continue;
      for (const [tgt, edge] of nbrs.entries()) {
        if (!Number.isFinite(edge.weight) || edge.weight <= 0 || !next.has(tgt)) continue;
        next.set(tgt, (next.get(tgt) || 0) + share * edge.weight);
      }
    }

    let delta = 0;
    for (const id of nodeIds) {
      delta += Math.abs((next.get(id) || 0) - (rank.get(id) || 0));
      rank.set(id, next.get(id) || 0);
    }
    if (delta < tolerance) break;
  }

  for (const [id, val] of rank.entries()) {
    if (val > 1e-6) result.set(id, val);
  }
  return result;
}

/**
 * Reciprocal Rank Fusion (RRF) across one or more weighted ranked ID lists.
 */
export function fuseRankingsRrf(
  rankings: ReadonlyArray<{ ids: readonly string[]; weight?: number }>,
  k = 60
): Map<string, number> {
  const fused = new Map<string, number>();
  const rrfK = Math.max(1, Number.isFinite(Number(k)) && Number(k) > 0 ? Number(k) : 60);
  for (const ranking of rankings) {
    const w =
      ranking.weight === undefined
        ? 1
        : Number.isFinite(ranking.weight)
          ? Math.max(0, ranking.weight)
          : 0;
    if (w <= 0) continue;
    for (let i = 0; i < ranking.ids.length; i++) {
      const id = ranking.ids[i];
      if (!id) continue;
      fused.set(id, (fused.get(id) || 0) + w / (rrfK + i + 1));
    }
  }
  return fused;
}

export interface SearchEntityOptions {
  topK?: number;
  kinds?: readonly string[];
  expectedEpoch?: number;
}

export interface EntitySearchResult {
  id: string;
  name: string;
  kind: RepoEntityKind;
  path: string;
  line: number;
  endLine?: number;
  exported?: boolean;
  score: number;
  incomingEdges: number;
  outgoingEdges: number;
}

/**
 * Phase 1 (LocAgent / CoSIL): search heterogeneous entities (files, classes,
 * interfaces, functions, methods, types) by lexical + exact-name relevance.
 */
export function searchRepoEntities(
  graph: RepoLocalizationGraph,
  query = '',
  opts: SearchEntityOptions = {}
): {
  ok: boolean;
  stale?: boolean;
  epochMismatch?: boolean;
  expectedEpoch?: number;
  worktreeEpoch?: number;
  query: string;
  results: EntitySearchResult[];
  promptContext: string;
  error?: string;
} {
  const expectedEpoch =
    typeof opts.expectedEpoch === 'number' && Number.isFinite(opts.expectedEpoch)
      ? Math.max(0, Math.floor(opts.expectedEpoch))
      : undefined;
  const graphEpoch =
    typeof graph?.worktreeEpoch === 'number' && Number.isFinite(graph.worktreeEpoch)
      ? Math.max(0, Math.floor(graph.worktreeEpoch))
      : undefined;
  if (expectedEpoch !== undefined && graphEpoch !== undefined && expectedEpoch !== graphEpoch) {
    return {
      ok: false,
      stale: true,
      epochMismatch: true,
      expectedEpoch,
      worktreeEpoch: graphEpoch,
      query: String(query || ''),
      results: [],
      promptContext: '',
      error: `Repo graph epoch mismatch (expected ${expectedEpoch}, graph has ${graphEpoch}).`,
    };
  }

  const rawQuery = String(query || '').trim();
  const queryLower = rawQuery.toLowerCase();
  const qTokens = uniqueTokens(splitCodeTokens(rawQuery));
  const topK = Math.max(1, Math.min(40, Number(opts.topK) || 12));
  const kindFilter =
    Array.isArray(opts.kinds) && opts.kinds.length > 0
      ? new Set(opts.kinds.map(k => String(k).toLowerCase()))
      : null;

  // Fallback to synthesizing entities from file nodes if caller passed a legacy graph
  const entities: RepoEntityNode[] = Array.isArray(graph?.entities) && graph.entities.length > 0
    ? graph.entities
    : synthesizeLegacyEntities(graph?.nodes || []);

  const inDeg = new Map<string, number>();
  const outDeg = new Map<string, number>();
  for (const e of Array.isArray(graph?.entityEdges) ? graph.entityEdges : []) {
    if (e.kind === 'contains') continue;
    outDeg.set(e.from, (outDeg.get(e.from) || 0) + 1);
    inDeg.set(e.to, (inDeg.get(e.to) || 0) + 1);
  }

  const scored: EntitySearchResult[] = [];
  for (const ent of entities) {
    if (kindFilter && !kindFilter.has(ent.kind)) continue;
    const nameLower = ent.name.toLowerCase();
    const shortName = nameLower.split('.').pop() || nameLower;
    const nameTokSet = new Set(splitCodeTokens(ent.name, { keepStopWords: true }));
    const pathTokSet = new Set(splitCodeTokens(ent.path, { keepStopWords: true }));

    let score = 0;
    if (queryLower && (nameLower === queryLower || shortName === queryLower)) {
      score += 12;
    } else if (queryLower.length >= 3 && nameLower.includes(queryLower)) {
      score += 6;
    }

    for (const tok of qTokens) {
      if (shortName === tok) score += 5;
      else if (nameTokSet.has(tok)) score += 3.5;
      else if (nameLower.includes(tok)) score += 2.2;
      if (pathTokSet.has(tok)) score += ent.kind === 'file' ? 3.0 : 1.0;
    }

    if (score <= 0) continue;
    if (ent.exported) score += 0.35;
    const inc = inDeg.get(ent.id) || 0;
    const out = outDeg.get(ent.id) || 0;
    score += Math.min(2.0, inc * 0.25);

    scored.push({
      id: ent.id,
      name: ent.name,
      kind: ent.kind,
      path: ent.path,
      line: ent.line,
      ...(ent.endLine !== undefined ? { endLine: ent.endLine } : {}),
      ...(ent.exported !== undefined ? { exported: ent.exported } : {}),
      score: Math.round(score * 1000) / 1000,
      incomingEdges: inc,
      outgoingEdges: out,
    });
  }

  scored.sort((a, b) => b.score - a.score || a.path.localeCompare(b.path) || a.line - b.line);
  const top = scored.slice(0, topK);
  const promptContext = top
    .map(r => {
      const span = r.endLine && r.endLine > r.line ? `L${r.line}-${r.endLine}` : `L${r.line}`;
      return `- [${r.kind}] ${r.name} (${r.path}:${span}, score ${r.score.toFixed(1)}, in=${r.incomingEdges}/out=${r.outgoingEdges})`;
    })
    .join('\n');

  return {
    ok: true,
    ...(graphEpoch !== undefined ? { worktreeEpoch: graphEpoch } : {}),
    query: rawQuery,
    results: top,
    promptContext,
  };
}

function synthesizeLegacyEntities(nodes: readonly RepoFileNode[]): RepoEntityNode[] {
  const out: RepoEntityNode[] = [];
  for (const n of nodes) {
    out.push({
      id: toFileEntityId(n.path),
      name: n.path,
      kind: 'file',
      path: n.path,
      line: 1,
      endLine: Math.max(1, n.lines || 1),
    });
    const metas = Array.isArray(n.symbolMeta) ? n.symbolMeta : [];
    for (const m of metas) {
      const normKind = normalizeEntityKind(m.kind);
      out.push({
        id: `${n.path}#${m.name}`,
        name: m.name,
        kind: normKind,
        path: n.path,
        line: Math.max(1, m.line || 1),
        ...(m.endLine !== undefined ? { endLine: m.endLine } : {}),
        exported: Boolean(m.exported),
        parentId: toFileEntityId(n.path),
      });
    }
  }
  return out;
}

function normalizeEntityKind(raw: string | undefined): RepoEntityKind {
  switch (String(raw || '').toLowerCase()) {
    case 'file':
      return 'file';
    case 'class':
      return 'class';
    case 'interface':
      return 'interface';
    case 'type':
      return 'type';
    case 'enum':
      return 'enum';
    case 'function':
      return 'function';
    case 'method':
      return 'method';
    case 'variable':
      return 'variable';
    default:
      return 'symbol';
  }
}

export interface ExpandNeighborhoodOptions {
  hops?: number;
  direction?: 'outgoing' | 'incoming' | 'both';
  edgeKinds?: readonly string[];
  maxNodes?: number;
  coChangeEdges?: readonly RepoCoChangeEdge[];
  expectedEpoch?: number;
}

export interface ExpandedNeighborNode {
  id: string;
  name: string;
  kind: RepoEntityKind;
  path: string;
  line: number;
  endLine?: number;
  depth: number;
  score: number;
}

export interface ExpandedNeighborEdge {
  from: string;
  to: string;
  kind: RepoEdgeKind;
  symbol?: string;
}

/**
 * Phase 2 (LocAgent / CoSIL): k-hop typed call/inheritance/reference graph expansion
 * with direction filtering and node-budget pruning.
 */
export function expandCallGraphNeighborhood(
  graph: RepoLocalizationGraph,
  seedInputs: readonly string[] = [],
  opts: ExpandNeighborhoodOptions = {}
): {
  ok: boolean;
  stale?: boolean;
  epochMismatch?: boolean;
  expectedEpoch?: number;
  worktreeEpoch?: number;
  seeds: string[];
  hops: number;
  direction: 'outgoing' | 'incoming' | 'both';
  nodes: ExpandedNeighborNode[];
  edges: ExpandedNeighborEdge[];
  truncated: boolean;
  promptContext: string;
  error?: string;
} {
  const expectedEpoch =
    typeof opts.expectedEpoch === 'number' && Number.isFinite(opts.expectedEpoch)
      ? Math.max(0, Math.floor(opts.expectedEpoch))
      : undefined;
  const graphEpoch =
    typeof graph?.worktreeEpoch === 'number' && Number.isFinite(graph.worktreeEpoch)
      ? Math.max(0, Math.floor(graph.worktreeEpoch))
      : undefined;

  const hops = Math.max(1, Math.min(4, Math.floor(Number(opts.hops) || 2)));
  const direction: 'outgoing' | 'incoming' | 'both' =
    opts.direction === 'outgoing' || opts.direction === 'incoming' ? opts.direction : 'both';
  const maxNodes = Math.max(2, Math.min(80, Math.floor(Number(opts.maxNodes) || 24)));

  if (expectedEpoch !== undefined && graphEpoch !== undefined && expectedEpoch !== graphEpoch) {
    return {
      ok: false,
      stale: true,
      epochMismatch: true,
      expectedEpoch,
      worktreeEpoch: graphEpoch,
      seeds: [],
      hops,
      direction,
      nodes: [],
      edges: [],
      truncated: false,
      promptContext: '',
      error: `Repo graph epoch mismatch (expected ${expectedEpoch}, graph has ${graphEpoch}).`,
    };
  }

  const allowedKinds = new Set<RepoEdgeKind>(
    Array.isArray(opts.edgeKinds) && opts.edgeKinds.length > 0
      ? opts.edgeKinds.map(k => normalizeEdgeKind(k)).filter((k): k is RepoEdgeKind => k !== null)
      : ['calls', 'extends', 'implements', 'references', 'import', 'co_change']
  );

  const entities = Array.isArray(graph?.entities) && graph.entities.length > 0
    ? graph.entities
    : synthesizeLegacyEntities(graph?.nodes || []);
  const entityById = new Map<string, RepoEntityNode>();
  const entitiesByName = new Map<string, RepoEntityNode[]>();
  const entitiesByPath = new Map<string, RepoEntityNode[]>();

  for (const ent of entities) {
    entityById.set(ent.id, ent);
    const nameKey = ent.name.toLowerCase();
    const list = entitiesByName.get(nameKey) || [];
    list.push(ent);
    entitiesByName.set(nameKey, list);
    const pathList = entitiesByPath.get(ent.path) || [];
    pathList.push(ent);
    entitiesByPath.set(ent.path, pathList);
  }

  // Build adjacency lists (outgoing and incoming)
  const outAdj = new Map<string, ExpandedNeighborEdge[]>();
  const inAdj = new Map<string, ExpandedNeighborEdge[]>();
  const pushEdge = (e: ExpandedNeighborEdge): void => {
    if (!allowedKinds.has(e.kind)) return;
    if (e.from === e.to) return;
    const outList = outAdj.get(e.from) || [];
    outList.push(e);
    outAdj.set(e.from, outList);
    const inList = inAdj.get(e.to) || [];
    inList.push(e);
    inAdj.set(e.to, inList);
  };

  for (const e of Array.isArray(graph?.entityEdges) ? graph.entityEdges : []) {
    const kind = normalizeEdgeKind(e.kind);
    if (!kind) continue;
    pushEdge({ from: e.from, to: e.to, kind, ...(e.symbol ? { symbol: e.symbol } : {}) });
  }
  for (const e of Array.isArray(graph?.edges) ? graph.edges : []) {
    const kind = normalizeEdgeKind(e.kind) || 'import';
    const fromId = entityById.has(e.from) ? e.from : toFileEntityId(e.from);
    const toId = entityById.has(e.to) ? e.to : toFileEntityId(e.to);
    pushEdge({ from: fromId, to: toId, kind, ...(e.symbol ? { symbol: e.symbol } : {}) });
  }
  if (allowedKinds.has('co_change') && Array.isArray(opts.coChangeEdges)) {
    for (const ce of opts.coChangeEdges) {
      if (!ce?.a || !ce?.b) continue;
      const aId = toFileEntityId(ce.a);
      const bId = toFileEntityId(ce.b);
      if (entityById.has(aId) && entityById.has(bId)) {
        pushEdge({ from: aId, to: bId, kind: 'co_change' });
        pushEdge({ from: bId, to: aId, kind: 'co_change' });
      }
    }
  }

  // Resolve seed strings: exact entity ID, file path, "path#symbol", or symbol name
  const resolvedSeeds: string[] = [];
  const seedSet = new Set<string>();
  const addSeed = (id: string): void => {
    if (entityById.has(id) && !seedSet.has(id)) {
      seedSet.add(id);
      resolvedSeeds.push(id);
    }
  };

  for (const rawSeed of Array.isArray(seedInputs) ? seedInputs : []) {
    const s = String(rawSeed || '').trim();
    if (!s) continue;
    if (entityById.has(s)) {
      addSeed(s);
      continue;
    }
    const fileId = toFileEntityId(s);
    if (entityById.has(fileId)) {
      addSeed(fileId);
      // Include top-level entities declared in that file if caller passed a file path
      const inFile = (entitiesByPath.get(s) || []).filter(e => e.kind !== 'file').slice(0, 6);
      for (const child of inFile) addSeed(child.id);
      continue;
    }
    const byName = entitiesByName.get(s.toLowerCase()) || [];
    if (byName.length > 0) {
      for (const match of byName.slice(0, 4)) addSeed(match.id);
      continue;
    }
    // Partial fallback for "Class.method" or suffix match
    const lower = s.toLowerCase();
    for (const ent of entities) {
      if (ent.name.toLowerCase().endsWith(`.${lower}`)) {
        addSeed(ent.id);
      }
    }
  }

  // Weighted BFS expansion with CoSIL node-budget pruning
  const depthMap = new Map<string, number>();
  const scoreMap = new Map<string, number>();
  const queue: Array<{ id: string; depth: number; score: number }> = [];
  for (const sid of resolvedSeeds) {
    depthMap.set(sid, 0);
    scoreMap.set(sid, 1.0);
    queue.push({ id: sid, depth: 0, score: 1.0 });
  }

  let truncated = false;
  const collectedEdgeKeys = new Set<string>();
  const collectedEdges: ExpandedNeighborEdge[] = [];

  const maybeTraverse = (cur: { id: string; depth: number; score: number }, e: ExpandedNeighborEdge, nextId: string): void => {
    const edgeKey = `${e.from}|${e.kind}|${e.to}`;
    if (!collectedEdgeKeys.has(edgeKey)) {
      collectedEdgeKeys.add(edgeKey);
      collectedEdges.push(e);
    }
    if (depthMap.has(nextId)) {
      const prevScore = scoreMap.get(nextId) || 0;
      const candScore = cur.score * (DEFAULT_EDGE_WEIGHTS[e.kind] ?? 0.5) * 0.72;
      if (candScore > prevScore) scoreMap.set(nextId, candScore);
      return;
    }
    if (depthMap.size >= maxNodes) {
      truncated = true;
      return;
    }
    if (!entityById.has(nextId)) return;
    const nextScore = cur.score * (DEFAULT_EDGE_WEIGHTS[e.kind] ?? 0.5) * 0.72;
    depthMap.set(nextId, cur.depth + 1);
    scoreMap.set(nextId, nextScore);
    queue.push({ id: nextId, depth: cur.depth + 1, score: nextScore });
  };

  while (queue.length > 0) {
    queue.sort((a, b) => a.depth - b.depth || b.score - a.score);
    const cur = queue.shift();
    if (!cur || cur.depth >= hops) continue;

    if (direction === 'outgoing' || direction === 'both') {
      for (const e of outAdj.get(cur.id) || []) {
        maybeTraverse(cur, e, e.to);
      }
    }
    if (direction === 'incoming' || direction === 'both') {
      for (const e of inAdj.get(cur.id) || []) {
        maybeTraverse(cur, e, e.from);
      }
    }
  }

  const outNodes: ExpandedNeighborNode[] = [];
  for (const [id, depth] of depthMap.entries()) {
    const ent = entityById.get(id);
    if (!ent) continue;
    outNodes.push({
      id: ent.id,
      name: ent.name,
      kind: ent.kind,
      path: ent.path,
      line: ent.line,
      ...(ent.endLine !== undefined ? { endLine: ent.endLine } : {}),
      depth,
      score: Math.round((scoreMap.get(id) || 0) * 1000) / 1000,
    });
  }
  outNodes.sort((a, b) => a.depth - b.depth || b.score - a.score || a.path.localeCompare(b.path));

  const keptIds = new Set(outNodes.map(n => n.id));
  const prunedEdges = collectedEdges.filter(e => keptIds.has(e.from) && keptIds.has(e.to));

  const nodeLines = outNodes.map(n => {
    const span = n.endLine && n.endLine > n.line ? `L${n.line}-${n.endLine}` : `L${n.line}`;
    return `- [d=${n.depth} ${n.kind}] ${n.name} (${n.path}:${span})`;
  });
  const edgeLines = prunedEdges.slice(0, 40).map(e => {
    const fromEnt = entityById.get(e.from);
    const toEnt = entityById.get(e.to);
    return `  ${fromEnt?.name || e.from} --${e.kind}--> ${toEnt?.name || e.to}`;
  });
  const promptContext = [
    nodeLines.join('\n'),
    edgeLines.length ? `Edges:\n${edgeLines.join('\n')}` : '',
  ]
    .filter(Boolean)
    .join('\n');

  return {
    ok: true,
    ...(graphEpoch !== undefined ? { worktreeEpoch: graphEpoch } : {}),
    seeds: resolvedSeeds,
    hops,
    direction,
    nodes: outNodes,
    edges: prunedEdges,
    truncated,
    promptContext,
  };
}

export interface LocalizePprOptions {
  topK?: number;
  expectedEpoch?: number;
  files?: ReadonlyMap<string, string> | Record<string, string> | null;
  coChangeEdges?: readonly RepoCoChangeEdge[];
  pprAlpha?: number;
  pprIterations?: number;
  edgeWeights?: Partial<EdgeWeightMap>;
  includeEntities?: boolean;
  maxEntities?: number;
}

export interface LocalizedFileResult {
  path: string;
  score: number;
  bm25Score: number;
  pprScore: number;
  rrfScore: number;
  symbols: string[];
  matchedSymbols: string[];
  callNeighbors: string[];
  viaEdges: string[];
  imports: string[];
  importedBy: string[];
  lines: number;
}

export interface LocalizePprResponse {
  ok: boolean;
  stale?: boolean;
  epochMismatch?: boolean;
  expectedEpoch?: number;
  worktreeEpoch?: number;
  query: string;
  topK: number;
  algorithm: 'bm25_ppr_rrf';
  results: LocalizedFileResult[];
  entityResults: EntitySearchResult[];
  coChangeSuggestions: string[];
  promptContext: string;
  error?: string;
}

/**
 * Full hybrid localization: BM25 lexical seeding -> Personalized PageRank
 * over the heterogeneous call/inheritance/reference/import/co-change graph
 * -> Reciprocal Rank Fusion (RRF) with entity line-span explanations.
 */
export function localizeWithPpr(
  graph: RepoLocalizationGraph,
  query = '',
  opts: LocalizePprOptions = {}
): LocalizePprResponse {
  const expectedEpoch =
    typeof opts.expectedEpoch === 'number' && Number.isFinite(opts.expectedEpoch)
      ? Math.max(0, Math.floor(opts.expectedEpoch))
      : undefined;
  const graphEpoch =
    typeof graph?.worktreeEpoch === 'number' && Number.isFinite(graph.worktreeEpoch)
      ? Math.max(0, Math.floor(graph.worktreeEpoch))
      : undefined;
  const topK = Math.max(1, Math.min(30, Number(opts.topK) || 6));

  if (expectedEpoch !== undefined && graphEpoch !== undefined && expectedEpoch !== graphEpoch) {
    return {
      ok: false,
      stale: true,
      epochMismatch: true,
      expectedEpoch,
      worktreeEpoch: graphEpoch,
      query: String(query || ''),
      topK,
      algorithm: 'bm25_ppr_rrf',
      results: [],
      entityResults: [],
      coChangeSuggestions: [],
      promptContext: '',
      error: `Repo graph epoch mismatch (expected ${expectedEpoch}, graph has ${graphEpoch}).`,
    };
  }

  const nodes = Array.isArray(graph?.nodes) ? graph.nodes : [];
  const coChangeEdges = Array.isArray(opts.coChangeEdges) ? opts.coChangeEdges : [];
  const edgeWeights: EdgeWeightMap = {
    ...DEFAULT_EDGE_WEIGHTS,
    ...(opts.edgeWeights || {}),
  };

  const rawQuery = String(query || '').trim();
  const queryTokens = splitCodeTokens(rawQuery);
  const bm25Map = computeBm25Scores(nodes, queryTokens, { files: opts.files });

  const { fileIds, nodeMap, neighbors } = buildNormalizedFileAdjacency(graph, coChangeEdges, edgeWeights);

  // Seed PPR personalization vector from BM25 scores (fallback to in-degree centrality when query is empty/unmatched)
  const seeds = new Map<string, number>();
  for (const [p, entry] of bm25Map.entries()) {
    if (entry.score > 0) seeds.set(p, entry.score);
  }
  const hasLexicalHits = seeds.size > 0;
  const pprMap = hasLexicalHits
    ? runPersonalizedPageRank(fileIds, neighbors, seeds, {
        alpha: opts.pprAlpha,
        iterations: opts.pprIterations,
      })
    : new Map<string, number>();

  const bm25Ranking = Array.from(bm25Map.entries())
    .sort((a, b) => b[1].score - a[1].score)
    .map(([p]) => p);
  const pprRanking = Array.from(pprMap.entries())
    .filter(([, s]) => s > 0.005)
    .sort((a, b) => b[1] - a[1])
    .map(([p]) => p);
  const degreeRanking = [...nodes]
    .filter(n => (n.inDegree || 0) > 0)
    .sort((a, b) => (b.inDegree || 0) - (a.inDegree || 0))
    .map(n => n.path);

  const rrfScores = fuseRankingsRrf(
    [
      { ids: bm25Ranking, weight: 1.35 },
      { ids: pprRanking, weight: 1.0 },
      { ids: degreeRanking, weight: hasLexicalHits ? 0.12 : 0.4 },
    ],
    20
  );

  // Identify strongest graph edge explanation from top lexical seeds to each candidate
  const seedSet = new Set(bm25Ranking.slice(0, Math.max(3, Math.ceil(topK / 2))));
  const results: LocalizedFileResult[] = [];
  for (const node of nodes) {
    const bm25 = bm25Map.get(node.path)?.score || 0;
    const ppr = pprMap.get(node.path) || 0;
    const rrf = rrfScores.get(node.path) || 0;
    // Include either lexical hits or meaningful multi-hop PPR hits
    if (bm25 <= 0 && ppr < 0.015) continue;

    const viaEdges: string[] = [];
    const callNeighbors: string[] = [];
    const nbrMap = neighbors.get(node.path);
    if (nbrMap) {
      for (const [nbrPath, info] of nbrMap.entries()) {
        if (info.kinds.has('calls') || info.kinds.has('extends') || info.kinds.has('implements')) {
          callNeighbors.push(nbrPath);
        }
        if (bm25 <= 0 && seedSet.has(nbrPath)) {
          const kindList = Array.from(info.kinds).slice(0, 2).join('+');
          viaEdges.push(`${kindList}:${nbrPath}`);
        }
      }
    }

    // Human-readable composite score combining BM25, scaled PPR, and RRF
    const combinedScore = rrf * 100 + bm25 * 0.45 + ppr * 12;
    results.push({
      path: node.path,
      score: Math.round(combinedScore * 1000) / 1000,
      bm25Score: Math.round(bm25 * 1000) / 1000,
      pprScore: Math.round(ppr * 10000) / 10000,
      rrfScore: Math.round(rrf * 10000) / 10000,
      symbols: (node.symbols || []).slice(0, 12),
      matchedSymbols: (bm25Map.get(node.path)?.matchedSymbols || []).slice(0, 10),
      callNeighbors: Array.from(new Set(callNeighbors)).slice(0, 8),
      viaEdges: viaEdges.slice(0, 4),
      imports: (node.imports || []).slice(0, 8),
      importedBy: (node.importedBy || []).slice(0, 8),
      lines: node.lines,
    });
  }

  results.sort((a, b) => b.score - a.score || b.bm25Score - a.bm25Score || a.path.localeCompare(b.path));
  const top = results.slice(0, topK);
  const topPaths = new Set(top.map(r => r.path));

  const coChanged: string[] = [];
  for (const e of coChangeEdges) {
    const a = String(e?.a || e?.from || '').trim();
    const b = String(e?.b || e?.to || '').trim();
    if (!a || !b) continue;
    if (topPaths.has(a) && !topPaths.has(b) && nodeMap.has(b)) coChanged.push(b);
    else if (topPaths.has(b) && !topPaths.has(a) && nodeMap.has(a)) coChanged.push(a);
  }

  const includeEntities = opts.includeEntities !== false;
  const entityResults = includeEntities
    ? searchRepoEntities(graph, rawQuery, {
        topK: Math.max(1, Math.min(20, Number(opts.maxEntities) || 8)),
      }).results
    : [];

  const fileLines = top.map(r => {
    const syms = (r.matchedSymbols.length ? r.matchedSymbols : r.symbols).slice(0, 5).join(', ') || 'n/a';
    const via = r.viaEdges.length ? `, via: ${r.viaEdges.slice(0, 2).join(', ')}` : '';
    return `- ${r.path} (score ${r.score.toFixed(1)}, bm25=${r.bm25Score.toFixed(2)}, ppr=${r.pprScore.toFixed(3)}, symbols: ${syms}${via})`;
  });
  const entLines = entityResults.slice(0, 6).map(e => {
    const span = e.endLine && e.endLine > e.line ? `L${e.line}-${e.endLine}` : `L${e.line}`;
    return `  * [${e.kind}] ${e.name} @ ${e.path}:${span}`;
  });
  const promptContext = [
    fileLines.join('\n'),
    entLines.length ? `Top entities:\n${entLines.join('\n')}` : '',
  ]
    .filter(Boolean)
    .join('\n');

  return {
    ok: true,
    ...(graphEpoch !== undefined ? { worktreeEpoch: graphEpoch } : {}),
    query: rawQuery,
    topK,
    algorithm: 'bm25_ppr_rrf',
    results: top,
    entityResults,
    coChangeSuggestions: Array.from(new Set(coChanged)).slice(0, 6),
    promptContext,
  };
}
