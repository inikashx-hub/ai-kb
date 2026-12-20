import test from 'node:test';
import assert from 'node:assert/strict';

import {
  computeBm25Scores,
  expandCallGraphNeighborhood,
  fuseRankingsRrf,
  localizeWithPpr,
  runPersonalizedPageRank,
  searchRepoEntities,
  splitCodeTokens,
  type RepoLocalizationGraph,
} from './repo-localization.js';

function createSampleHeteroGraph(worktreeEpoch = 3): RepoLocalizationGraph {
  return {
    worktreeEpoch,
    nodes: [
      {
        path: 'src/auth/login.ts',
        symbols: ['handleLogin', 'LoginController'],
        symbolMeta: [
          { name: 'handleLogin', kind: 'function', line: 5, endLine: 24, exported: true },
          { name: 'LoginController', kind: 'class', line: 26, endLine: 45, exported: true },
        ],
        imports: ['src/core/session.ts'],
        importedBy: [],
        inDegree: 0,
        outDegree: 1,
        lines: 48,
      },
      {
        path: 'src/core/session.ts',
        symbols: ['issueToken', 'verifySession'],
        symbolMeta: [
          { name: 'issueToken', kind: 'function', line: 1, endLine: 18, exported: true },
          { name: 'verifySession', kind: 'function', line: 20, endLine: 36, exported: true },
        ],
        imports: ['src/crypto/signer.ts'],
        importedBy: ['src/auth/login.ts'],
        inDegree: 1,
        outDegree: 1,
        lines: 40,
      },
      {
        path: 'src/crypto/signer.ts',
        symbols: ['hmacSign', 'BaseSigner'],
        symbolMeta: [
          { name: 'BaseSigner', kind: 'class', line: 1, endLine: 10, exported: true },
          { name: 'hmacSign', kind: 'function', line: 12, endLine: 28, exported: true },
        ],
        imports: [],
        importedBy: ['src/core/session.ts'],
        inDegree: 1,
        outDegree: 0,
        lines: 30,
      },
      {
        path: 'src/ui/button.ts',
        symbols: ['renderButton'],
        symbolMeta: [{ name: 'renderButton', kind: 'function', line: 1, endLine: 12, exported: true }],
        imports: [],
        importedBy: [],
        inDegree: 0,
        outDegree: 0,
        lines: 14,
      },
    ],
    edges: [
      { from: 'src/auth/login.ts', to: 'src/core/session.ts', kind: 'import' },
      { from: 'src/core/session.ts', to: 'src/crypto/signer.ts', kind: 'import' },
    ],
    entities: [
      { id: 'file:src/auth/login.ts', name: 'src/auth/login.ts', kind: 'file', path: 'src/auth/login.ts', line: 1, endLine: 48 },
      { id: 'src/auth/login.ts#handleLogin', name: 'handleLogin', kind: 'function', path: 'src/auth/login.ts', line: 5, endLine: 24, exported: true, parentId: 'file:src/auth/login.ts' },
      { id: 'src/auth/login.ts#LoginController', name: 'LoginController', kind: 'class', path: 'src/auth/login.ts', line: 26, endLine: 45, exported: true, parentId: 'file:src/auth/login.ts' },
      { id: 'file:src/core/session.ts', name: 'src/core/session.ts', kind: 'file', path: 'src/core/session.ts', line: 1, endLine: 40 },
      { id: 'src/core/session.ts#issueToken', name: 'issueToken', kind: 'function', path: 'src/core/session.ts', line: 1, endLine: 18, exported: true, parentId: 'file:src/core/session.ts' },
      { id: 'src/core/session.ts#verifySession', name: 'verifySession', kind: 'function', path: 'src/core/session.ts', line: 20, endLine: 36, exported: true, parentId: 'file:src/core/session.ts' },
      { id: 'file:src/crypto/signer.ts', name: 'src/crypto/signer.ts', kind: 'file', path: 'src/crypto/signer.ts', line: 1, endLine: 30 },
      { id: 'src/crypto/signer.ts#BaseSigner', name: 'BaseSigner', kind: 'class', path: 'src/crypto/signer.ts', line: 1, endLine: 10, exported: true, parentId: 'file:src/crypto/signer.ts' },
      { id: 'src/crypto/signer.ts#hmacSign', name: 'hmacSign', kind: 'function', path: 'src/crypto/signer.ts', line: 12, endLine: 28, exported: true, parentId: 'file:src/crypto/signer.ts' },
      { id: 'file:src/ui/button.ts', name: 'src/ui/button.ts', kind: 'file', path: 'src/ui/button.ts', line: 1, endLine: 14 },
      { id: 'src/ui/button.ts#renderButton', name: 'renderButton', kind: 'function', path: 'src/ui/button.ts', line: 1, endLine: 12, exported: true, parentId: 'file:src/ui/button.ts' },
    ],
    entityEdges: [
      { from: 'src/auth/login.ts#handleLogin', to: 'src/core/session.ts#issueToken', kind: 'calls', symbol: 'issueToken' },
      { from: 'src/core/session.ts#issueToken', to: 'src/crypto/signer.ts#hmacSign', kind: 'calls', symbol: 'hmacSign' },
      { from: 'src/auth/login.ts#LoginController', to: 'src/crypto/signer.ts#BaseSigner', kind: 'extends', symbol: 'BaseSigner' },
    ],
  };
}

test('splitCodeTokens splits camelCase, PascalCase, snake_case, and paths cleanly', () => {
  assert.deepEqual(splitCodeTokens('src/auth/getUserToken_v2.ts'), ['src', 'auth', 'get', 'user', 'token', 'v2', 'ts']);
  assert.deepEqual(splitCodeTokens('HTTPServerConfig'), ['http', 'server', 'config']);
  assert.deepEqual(splitCodeTokens(''), []);
});

test('BM25 ranks exact symbol matches above incidental body mentions', () => {
  const graph = createSampleHeteroGraph();
  const files = new Map<string, string>([
    ['src/auth/login.ts', 'export function handleLogin() { return true; }'],
    ['src/core/session.ts', 'export function issueToken() { return "tok"; }'],
    ['src/ui/button.ts', '// login login button'],
  ]);
  const scores = computeBm25Scores(graph.nodes, splitCodeTokens('handleLogin'), { files });
  const loginScore = scores.get('src/auth/login.ts')?.score || 0;
  const buttonScore = scores.get('src/ui/button.ts')?.score || 0;
  assert.ok(loginScore > buttonScore);
  assert.ok(scores.get('src/auth/login.ts')?.matchedSymbols.includes('handleLogin'));
});

test('Personalized PageRank propagates probability to zero-lexical-overlap multi-hop neighbors', () => {
  const neighbors = new Map<string, Map<string, { weight: number }>>([
    ['a', new Map([['b', { weight: 1 }]])],
    ['b', new Map([['c', { weight: 1 }]])],
    ['c', new Map()],
    ['isolated', new Map()],
  ]);
  const ppr = runPersonalizedPageRank(['a', 'b', 'c', 'isolated'], neighbors, new Map([['a', 1]]), {
    alpha: 0.25,
    iterations: 20,
  });
  assert.ok((ppr.get('a') || 0) > (ppr.get('b') || 0));
  assert.ok((ppr.get('b') || 0) > (ppr.get('c') || 0));
  assert.ok((ppr.get('c') || 0) > 0.05);
  assert.equal(ppr.get('isolated') || 0, 0);
});

test('fuseRankingsRrf combines multi-list ranks deterministically', () => {
  const fused = fuseRankingsRrf([
    { ids: ['a', 'b', 'c'], weight: 1 },
    { ids: ['b', 'a', 'd'], weight: 1 },
  ]);
  assert.ok((fused.get('a') || 0) > (fused.get('c') || 0));
  assert.ok((fused.get('b') || 0) > (fused.get('d') || 0));
  assert.equal(fused.get('a'), fused.get('b'));
});

test('localizeWithPpr surfaces call-graph neighbors with zero query overlap and reports viaEdges', () => {
  const graph = createSampleHeteroGraph(3);
  const res = localizeWithPpr(graph, 'handleLogin', { topK: 4, expectedEpoch: 3 });
  assert.equal(res.ok, true);
  assert.equal(res.algorithm, 'bm25_ppr_rrf');
  assert.equal(res.results[0]?.path, 'src/auth/login.ts');

  const paths = res.results.map(r => r.path);
  assert.ok(paths.includes('src/core/session.ts'), 'Direct callee file should be surfaced via PPR');
  assert.ok(paths.includes('src/crypto/signer.ts'), '2-hop callee/base-class file should be surfaced via PPR');
  assert.equal(paths.includes('src/ui/button.ts'), false, 'Unrelated file must not be surfaced');

  const sessionEntry = res.results.find(r => r.path === 'src/core/session.ts');
  assert.ok(sessionEntry && sessionEntry.pprScore > 0);
  assert.ok(sessionEntry.viaEdges.some(v => v.includes('src/auth/login.ts')));
  assert.ok(res.entityResults.some(e => e.name === 'handleLogin' && e.line === 5 && e.endLine === 24));
  assert.match(res.promptContext, /Top entities:/);

  const stale = localizeWithPpr(graph, 'handleLogin', { expectedEpoch: 2 });
  assert.equal(stale.ok, false);
  assert.equal(stale.stale, true);
  assert.equal(stale.epochMismatch, true);
});

test('searchRepoEntities and expandCallGraphNeighborhood support two-phase CoSIL/LocAgent traversal', () => {
  const graph = createSampleHeteroGraph(3);

  const found = searchRepoEntities(graph, 'issueToken', { kinds: ['function'], topK: 5 });
  assert.equal(found.ok, true);
  assert.equal(found.results[0]?.id, 'src/core/session.ts#issueToken');
  assert.equal(found.results[0]?.incomingEdges, 1);
  assert.equal(found.results[0]?.outgoingEdges, 1);

  // Outgoing 1-hop calls from handleLogin should hit issueToken, not hmacSign or BaseSigner
  const out1 = expandCallGraphNeighborhood(graph, ['handleLogin'], {
    hops: 1,
    direction: 'outgoing',
    edgeKinds: ['calls'],
  });
  assert.equal(out1.ok, true);
  const out1Names = out1.nodes.map(n => n.name);
  assert.ok(out1Names.includes('handleLogin'));
  assert.ok(out1Names.includes('issueToken'));
  assert.equal(out1Names.includes('hmacSign'), false);

  // Outgoing 2-hop calls from handleLogin should reach hmacSign
  const out2 = expandCallGraphNeighborhood(graph, ['handleLogin'], {
    hops: 2,
    direction: 'outgoing',
    edgeKinds: ['calls'],
  });
  assert.ok(out2.nodes.some(n => n.name === 'hmacSign' && n.depth === 2));

  // Incoming callers of hmacSign should trace back to issueToken -> handleLogin
  const inc2 = expandCallGraphNeighborhood(graph, ['hmacSign'], {
    hops: 2,
    direction: 'incoming',
    edgeKinds: ['calls'],
  });
  assert.ok(inc2.nodes.some(n => n.name === 'issueToken' && n.depth === 1));
  assert.ok(inc2.nodes.some(n => n.name === 'handleLogin' && n.depth === 2));

  // Budget pruning respects maxNodes
  const pruned = expandCallGraphNeighborhood(graph, ['handleLogin'], {
    hops: 3,
    direction: 'both',
    maxNodes: 2,
  });
  assert.equal(pruned.nodes.length, 2);
  assert.equal(pruned.truncated, true);
});
