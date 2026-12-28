import test from 'node:test';
import assert from 'node:assert/strict';
import { DatabaseSync } from 'node:sqlite';

import { executeSqlBatchTx, executeSqlReadSnapshot } from './kdb-flintkv.js';
import {
  createFeavlDocHistoryStore as createHashropeFeavlMem,
  createRopeStore,
  fromArrayToRope,
} from './hashrope.js';
import { createFeavlDocHistoryStore } from './feavl.js';
import { KG_EPISODE_VEC_DIM, normalizeUnit256 } from './kg-extractors.js';
import { createKgStoreInfra, type KgSqlAdapter } from './kg-store-schema.js';
import { buildTimeAwareEpisodeGist, extractOutcomeAndMetric } from './remem-episodic.js';
import { buildSymbolicProbeMatcher, extractRelPathFromUrl } from './kb-tools.js';
import {
  evaluateBm25PlusLongVsShortRecall,
  evaluateExitProvenceCompression,
  evaluateFusionTaxWinLoss,
  evaluatePrismRagDistractorResilience,
  scoreGroundedAnswerCoverage,
} from './kb-eval.js';

function makeSqliteAdapter(db: DatabaseSync): KgSqlAdapter {
  return {
    all: (sqlText, ...params) => db.prepare(sqlText).all(...(params as any[])) as any[],
    get: (sqlText, ...params) => db.prepare(sqlText).get(...(params as any[])) as any,
    run: (sqlText, ...params) => db.prepare(sqlText).run(...(params as any[])) as any,
    exec: (sqlText) => {
      db.exec(sqlText);
    },
  };
}

test('KF3-01: executeSqlBatchTx issues ROLLBACK exactly once when COMMIT fails', () => {
  const ops: string[] = [];
  assert.throws(() => {
    executeSqlBatchTx(
      {
        exec(stmt: string) {
          ops.push(stmt);
          if (stmt === 'COMMIT') throw new Error('disk_full');
        },
      },
      () => 'ok'
    );
  }, /disk_full/);
  assert.equal(ops.filter((o) => o === 'ROLLBACK').length, 1);
  assert.deepEqual(ops, ['BEGIN IMMEDIATE', 'COMMIT', 'ROLLBACK']);
});

test('KF3-02: executeSqlReadSnapshot rolls back instead of committing when callback throws', () => {
  const db = new DatabaseSync(':memory:');
  try {
    db.exec('CREATE TABLE rw (k INTEGER PRIMARY KEY, v TEXT)');
    const ops: string[] = [];
    const sql = {
      exec(stmt: string) {
        ops.push(stmt);
        db.exec(stmt);
      },
    };
    assert.throws(() => {
      executeSqlReadSnapshot(sql, () => {
        db.prepare('INSERT INTO rw (k, v) VALUES (1, ?)').run('dirty');
        throw new Error('abort_read');
      });
    }, /abort_read/);
    assert.equal(ops.includes('COMMIT'), false);
    assert.equal(ops.includes('ROLLBACK'), true);
    assert.equal(db.prepare('SELECT v FROM rw WHERE k = 1').get(), undefined);
  } finally {
    db.close();
  }
});

test('HR3-01: HashRope makeLeafNode records UTF-8 byteLength for Indic/emoji content', () => {
  const store = createRopeStore();
  const indic = '₹100 करोड़ मुद्रास्फीति';
  const root = fromArrayToRope(store, [indic]);
  const node = store.get(root);
  const expected = new TextEncoder().encode(JSON.stringify(indic)).byteLength;
  assert.equal(node?.byteLength, expected);
});

test('FV3-01 & FV3-02: evicted versions return null and maxVersionsPerDoc=0 clamps to 2 on both stores', () => {
  for (const factory of [createFeavlDocHistoryStore, createHashropeFeavlMem]) {
    const evictedStore = factory({ maxVersionsPerDoc: 2 });
    evictedStore.commitVersion('p.md', 'BODY_V1');
    evictedStore.commitVersion('p.md', 'BODY_V2');
    evictedStore.commitVersion('p.md', 'BODY_V3');
    evictedStore.commitVersion('p.md', 'BODY_V4');
    assert.equal(evictedStore.getVersionContent('p.md', 'v1'), null);
    assert.equal(evictedStore.getVersionContent('p.md', 'v2'), null);
    assert.equal(evictedStore.getVersionContent('p.md', 'v3'), 'BODY_V3');
    assert.equal(evictedStore.getVersionContent('p.md', 'v4'), 'BODY_V4');

    const zeroCap = factory({ maxVersionsPerDoc: 0 });
    for (let i = 1; i <= 5; i += 1) {
      zeroCap.commitVersion('cap.md', `rev-${i}`);
    }
    assert.equal(zeroCap.listVersions('cap.md').length, 2);
  }
});

test('KE3-01: normalizeUnit256 rescales huge finite vectors instead of returning NaN', () => {
  const big = new Float64Array(KG_EPISODE_VEC_DIM);
  big[0] = 1e200;
  big[1] = 1e200;
  const out = normalizeUnit256(big);
  assert.ok(out);
  const normSq = Array.from(out).reduce((acc, x) => acc + x * x, 0);
  assert.ok(Number.isFinite(normSq));
  assert.ok(Math.abs(normSq - 1) < 1e-5);
});

test('KS3-01: rowToTigerNode normalizes non-array JSON entity_keys_json to empty array', () => {
  const db = new DatabaseSync(':memory:');
  try {
    const infra = createKgStoreInfra(makeSqliteAdapter(db));
    infra.ensureSchema();
    const node = infra.rowToTigerNode({
      episode_id: 'non-arr-1',
      title: 'T',
      summary: 'S',
      entity_keys_json: '{"unexpected":"object"}',
      occurred_at_ms: 1_760_000_000_000,
    });
    assert.deepEqual(node.entityKeys, []);
  } finally {
    db.close();
  }
});

test('RE3-01 & RE3-02: extractOutcomeAndMetric bounds explicit % and clampClean strips \\p{Cf}', () => {
  const out = extractOutcomeAndMetric('Completed drill', { metricValue: 999 });
  assert.equal(out.metricValue, null);
  const valid = extractOutcomeAndMetric('Completed drill', { metricValue: 82.5 });
  assert.equal(valid.metricValue, 82.5);
  assert.equal(valid.metricUnit, '%');

  const gist = buildTimeAwareEpisodeGist({
    title: 'RBI\u200B repo\u202E rate 6.00%',
    summary: 'RBI\u200B repo\u202E rate 6.00%',
    occurredAtMs: 1_760_000_000_000,
    sourceKind: 'chat',
  });
  assert.equal(/\p{Cf}/u.test(JSON.stringify(gist)), false);
});

test('KT3-01 & KT3-02: extractRelPathFromUrl blocks obfuscated schemes/traversal and regex caps large quantifiers', () => {
  assert.equal(extractRelPathFromUrl('java\tscript:alert(1)'), '');
  assert.equal(extractRelPathFromUrl('DATA:text/html,<script>1</script>'), '');
  assert.equal(extractRelPathFromUrl('../../etc/passwd'), '');
  assert.equal(extractRelPathFromUrl('..%2f..%2fsecret.env'), '');
  assert.equal(extractRelPathFromUrl('//evil.example/_ai_bundles/x.md'), '');
  assert.equal(extractRelPathFromUrl('/_ai_bundles/ga/rbi.md'), '_ai_bundles/ga/rbi.md');

  const largeQuant = buildSymbolicProbeMatcher('/a{1,50000}b/');
  assert.equal(largeQuant.mode, 'literal');
  assert.ok(largeQuant.regexFallbackReason.length > 0);
  const normalQuant = buildSymbolicProbeMatcher('/a{1,4}b/');
  assert.equal(normalQuant.mode, 'regex');
});

test('EV3-01, EV3-02, EV3-03: Unicode grounded coverage, k=0 honoring, and prunedChars=0', () => {
  const hindi = 'भारतीय रिजर्व बैंक ने रेपो दर छह प्रतिशत पर स्थिर रखी है';
  const cov = scoreGroundedAnswerCoverage({
    answerText: hindi,
    sourceSnippets: [hindi],
    minOverlapRatio: 0.25,
  });
  assert.equal(cov.grounded, true);
  assert.equal(cov.overlapRatio, 1);

  assert.equal(
    evaluatePrismRagDistractorResilience(
      [{ id: 'd1', authorityTier: 'primary_authority' }],
      { expectedIds: ['d1'], distractorIds: [] },
      0
    ).distractorResilience,
    0
  );
  assert.equal(
    evaluateExitProvenceCompression(
      [{ id: 'd1', snippet: 'repo', rawChars: 1000, prunedChars: 200 }],
      ['repo'],
      0
    ).compressionPct,
    0
  );
  assert.equal(evaluateBm25PlusLongVsShortRecall([], 0).k, 0);
  assert.equal(evaluateFusionTaxWinLoss([], 0).k, 0);

  const zeroPruned = evaluateExitProvenceCompression(
    [{ id: 'z1', snippet: 'repo', rawChars: 500, prunedChars: 0 }],
    ['repo'],
    5
  );
  assert.equal(zeroPruned.compressionPct, 100);
});
