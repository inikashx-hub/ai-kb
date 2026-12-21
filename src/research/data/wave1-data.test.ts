import test from 'node:test';
import assert from 'node:assert/strict';
import { DatabaseSync } from 'node:sqlite';
import { executeSqlBatchTx, executeSqlReadSnapshot } from './kdb-flintkv.js';
import {
  applyFinalFilterVerdicts,
  buildDualOrderFilterPayloads,
  computeDeterministicShuffleOrder,
  detectCrossSourceContradictions,
  extractPackExcerpts,
  extractQuantitativeClaims,
  extractUrlsFromRouterOutput,
  fuseDualOrderFilterVerdicts,
  getBaseDocumentKey,
  rrfFuseCandidates,
  sanitizeRankerText,
  selectCandidatesForFinalFilter,
  selectDiverseCandidates,
  shouldRunDualOrderFilter,
  sliceAnchorBlock,
  stitchCoherentDocumentUnits,
  summarizeDiversityMetrics,
} from './search/rerank-cdu.js';

function createTrackedSql() {
  const db = new DatabaseSync(':memory:');
  db.exec('CREATE TABLE items (id TEXT PRIMARY KEY, val TEXT NOT NULL)');
  const log: string[] = [];
  return {
    log,
    exec: (q: string) => {
      log.push(q);
      return db.exec(q);
    },
    run: (q: string, ...p: unknown[]) => db.prepare(q).run(...(p as [])),
    get: (q: string, ...p: unknown[]) => db.prepare(q).get(...(p as [])) as Record<string, unknown> | undefined,
    all: (q: string, ...p: unknown[]) => db.prepare(q).all(...(p as [])) as Record<string, unknown>[],
  };
}

test('kdb-flintkv: batch tx commits, nests safely, rolls back on error, and falls back without exec', () => {
  const sql = createTrackedSql();
  const out = executeSqlBatchTx(sql, () => {
    sql.run('INSERT INTO items (id, val) VALUES (?, ?)', 'a', '1');
    return executeSqlBatchTx(sql, () => {
      sql.run('INSERT INTO items (id, val) VALUES (?, ?)', 'b', '2');
      return 'nested-ok';
    });
  });
  assert.equal(out, 'nested-ok');
  assert.equal(sql.all('SELECT * FROM items').length, 2);
  assert.equal(sql.log.filter(q => q.startsWith('BEGIN')).length, 1);
  assert.equal(sql.log.filter(q => q === 'COMMIT').length, 1);

  assert.throws(() => {
    executeSqlBatchTx(sql, () => {
      sql.run('INSERT INTO items (id, val) VALUES (?, ?)', 'c', '3');
      throw new Error('boom');
    });
  }, /boom/);
  assert.equal(sql.get('SELECT * FROM items WHERE id = ?', 'c'), undefined);
  assert.equal(sql.log.filter(q => q === 'ROLLBACK').length, 1);

  // Driver without exec still executes callback safely
  assert.equal(executeSqlBatchTx({ all: () => [] }, () => 42), 42);
  assert.equal(executeSqlReadSnapshot(null, () => 'ro'), 'ro');

  const snap = executeSqlReadSnapshot(sql, () => {
    return executeSqlReadSnapshot(sql, () => sql.all('SELECT id FROM items ORDER BY id'));
  });
  assert.deepEqual(snap.map(r => r.id), ['a', 'b']);

  // Fallback from BEGIN IMMEDIATE to BEGIN
  const beginCalls: string[] = [];
  const fallbackSql = {
    exec: (q: string) => {
      beginCalls.push(q);
      if (q === 'BEGIN IMMEDIATE') throw new Error('unsupported');
    },
  };
  assert.equal(executeSqlBatchTx(fallbackSql, () => 'fb'), 'fb');
  assert.deepEqual(beginCalls, ['BEGIN IMMEDIATE', 'BEGIN', 'COMMIT']);
});

test('rerank-cdu: sanitization, deterministic shuffle, RRF fusion, and filter verdicts', () => {
  assert.equal(sanitizeRankerText('line1\n  line2\tline3', 20), 'line1 line2 line3');
  const orderA = computeDeterministicShuffleOrder(6, 'rbi-slr');
  const orderB = computeDeterministicShuffleOrder(6, 'rbi-slr');
  assert.deepEqual(orderA, orderB);
  assert.deepEqual([...orderA].sort((a, b) => a - b), [0, 1, 2, 3, 4, 5]);

  const candidates = [
    {
      bm: 3.2,
      vec: 0.85,
      it: { doc_id: 'd1', url: 'https://kb/d1', title: 'RBI CRR & SLR', subject: 'ga', kind: 'topic_rollup', outcome: 'BOTTLENECK', summary: 'CRR is 4.5%.' },
    },
    {
      bm: 2.1,
      vec: 0.55,
      it: { doc_id: 'd2', url: 'https://kb/d2', title: 'Quant Ratio Drill', subject: 'quant', kind: 'session_digest', outcome: 'SPEED_DRILL', summary: 'Ratio shortcut.' },
    },
    {
      bm: 0.4,
      vec: 0.12,
      it: { doc_id: 'd3', url: 'https://kb/d3', title: 'English Reading', subject: 'english', kind: 'session_digest', outcome: 'PASS', summary: 'RC notes.' },
    },
  ];

  const fused = rrfFuseCandidates(candidates, true, { query: 'rbi crr slr' });
  assert.equal(fused.length, 3);
  assert.equal(fused[0].it.doc_id, 'd1');

  const sel = selectCandidatesForFinalFilter(fused, { maxBorderline: 2 });
  assert.ok(Array.isArray(sel.borderline));
  const dualDecision = shouldRunDualOrderFilter(sel.borderline);
  assert.equal(typeof dualDecision.runFilter, 'boolean');
  assert.equal(typeof dualDecision.dualOrder, 'boolean');

  const dual = buildDualOrderFilterPayloads('rbi crr slr', sel.borderline);
  assert.ok(dual.forward);
  assert.ok(dual.reverse);

  const verdict = fuseDualOrderFilterVerdicts(
    { keep_ids: [sel.borderline[0]?.id || '1'], drop_ids: [] },
    { keep_ids: [sel.borderline[0]?.id || '1'], drop_ids: [] },
    sel.borderline
  );
  assert.ok(Array.isArray(verdict.keep_ids));

  const applied = applyFinalFilterVerdicts(
    fused.map((c, idx) => ({ ...c, id: `c${idx}`, filterId: `c${idx}` })),
    { keep_ids: ['c0'], drop_ids: ['c2'] }
  );
  assert.ok(Array.isArray(applied));
  assert.equal(applied.length, fused.length);
  assert.equal(typeof applied[0].llmVerified, 'boolean');
});

test('rerank-cdu: diversity selection, CDU stitching, contradiction detection, anchor slicing, and URL extraction', () => {
  const mkItem = (docId: string, partIdx: number, total: number, title: string, summary: string) => ({
    rrfScore: 1 - partIdx * 0.05,
    it: {
      doc_id: partIdx > 1 ? `${docId}#part${partIdx}` : docId,
      url: `https://kb/${docId}-p${partIdx}.md`,
      part_idx: partIdx,
      total_parts: total,
      subject: 'ga',
      kind: partIdx === 1 ? 'topic_rollup' : 'session_digest',
      outcome: 'BOTTLENECK',
      title,
      summary,
    },
  });

  const pool = [
    mkItem('doc-rbi', 1, 2, 'RBI Policy [Part 1/2]', 'Repo rate is 6.50% and CRR is 4.5%.'),
    mkItem('doc-rbi', 2, 2, 'RBI Policy [Part 2/2]', 'SDF is 6.25% and MSF is 6.75%.'),
    mkItem('doc-quant', 1, 1, 'Compound Interest', 'CI formula for 2 years.'),
  ];

  assert.equal(getBaseDocumentKey(pool[1].it), getBaseDocumentKey(pool[0].it));
  const diverse = selectDiverseCandidates(pool, { maxSelect: 2 });
  assert.equal(diverse.length, 2);
  const metrics = summarizeDiversityMetrics(diverse);
  assert.equal(metrics.total, 2);
  assert.ok(metrics.uniqueBuckets >= 1);

  const cdus = stitchCoherentDocumentUnits(diverse, pool, { maxUnits: 2 });
  assert.ok(cdus.length >= 1);

  const claims = extractQuantitativeClaims('RBI repo rate is 6.50% effective April 2025.', { date: '2025-04-01' });
  assert.ok(claims.length >= 1);

  const conflicts = detectCrossSourceContradictions(
    [
      { id: 's1', title: 'Old Note', date: '2024-01-01', text: 'RBI repo rate stands at 6.50% for scheduled banks.' },
      { id: 's2', title: 'New Note', date: '2025-04-01', text: 'RBI repo rate stands at 6.00% for scheduled banks.' },
    ],
    'RBI repo rate scheduled banks'
  );
  assert.equal(conflicts.length, 1);

  const longMd = [
    '## Intro\nGeneral overview text.',
    '## Compound Interest\nThe effective rate for 2 years at 10% is 21%.',
    '## Outro\nUnrelated closing notes.',
  ].join('\n\n');
  const sliced = sliceAnchorBlock(longMd, 'effective rate 10% 21%', 80);
  assert.match(sliced, /21%/);
  const excerpts = extractPackExcerpts(longMd, ['compound', '21%'], 2);
  assert.ok(excerpts.length >= 1);

  // Characterizes current behavior: extracts valid http/https URLs without filtering against knownUrls
  const urls = extractUrlsFromRouterOutput(
    'Check https://kb/a.md, and (https://kb/b.md). Also https://other.example/x.',
    ['https://kb/a.md', 'https://kb/b.md']
  );
  assert.deepEqual(urls, ['https://kb/a.md', 'https://kb/b.md', 'https://other.example/x']);
});
