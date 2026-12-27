import test from 'node:test';
import assert from 'node:assert/strict';
import {
  reorderForContextWindow,
  stitchCoherentDocumentUnits,
} from './cdu-grounding';

test('reorderForContextWindow preserves empty and short lists without mutating input', () => {
  assert.deepEqual(reorderForContextWindow([]), []);
  assert.deepEqual(reorderForContextWindow(['a']), ['a']);
  assert.deepEqual(reorderForContextWindow(['a', 'b']), ['a', 'b']);

  const three = ['a', 'b', 'c'];
  const outThree = reorderForContextWindow(three);
  assert.deepEqual(outThree, ['a', 'b', 'c']);
  assert.notEqual(outThree, three);
});

test('reorderForContextWindow places top ranks at edges and weakest ranks in the middle', () => {
  assert.deepEqual(
    reorderForContextWindow(['r0', 'r1', 'r2', 'r3']),
    ['r0', 'r2', 'r3', 'r1']
  );
  assert.deepEqual(
    reorderForContextWindow(['r0', 'r1', 'r2', 'r3', 'r4']),
    ['r0', 'r2', 'r4', 'r3', 'r1']
  );
  assert.deepEqual(
    reorderForContextWindow(['r0', 'r1', 'r2', 'r3', 'r4', 'r5']),
    ['r0', 'r2', 'r4', 'r5', 'r3', 'r1']
  );

  // Original input stays untouched
  const src = ['r0', 'r1', 'r2', 'r3', 'r4'];
  reorderForContextWindow(src);
  assert.deepEqual(src, ['r0', 'r1', 'r2', 'r3', 'r4']);
});

test('reorderForContextWindow honors custom minItems (clamped >= 3)', () => {
  assert.deepEqual(
    reorderForContextWindow(['r0', 'r1', 'r2'], { minItems: 3 }),
    ['r0', 'r2', 'r1']
  );
  assert.deepEqual(
    reorderForContextWindow(['r0', 'r1'], { minItems: 1 }),
    ['r0', 'r1']
  );
  assert.deepEqual(
    reorderForContextWindow(['r0', 'r1', 'r2', 'r3'], { minItems: 5 }),
    ['r0', 'r1', 'r2', 'r3']
  );
});

test('stitchCoherentDocumentUnits keeps descending order by default and packs U-shaped when packUShaped=true', () => {
  const mkCand = (docId: string, rrf: number, subject: string) => ({
    rrf,
    it: {
      doc_id: docId,
      url: `https://kb/${docId}.md`,
      subject,
      kind: 'session_digest',
      outcome: 'BOTTLENECK',
      title: `Study ${docId}`,
      summary: `Distinct concepts for ${docId}.`,
    },
  });

  const pool = [
    mkCand('d0', 1.0, 'maths'),
    mkCand('d1', 0.9, 'reasoning'),
    mkCand('d2', 0.8, 'english'),
    mkCand('d3', 0.7, 'general-awareness'),
    mkCand('d4', 0.6, 'descriptive'),
  ];

  const defaultOrder = stitchCoherentDocumentUnits(pool, pool, {
    maxUnits: 5,
    diverse: false,
  });
  assert.deepEqual(defaultOrder.map(u => u.it.doc_id), ['d0', 'd1', 'd2', 'd3', 'd4']);

  const packedNonDiverse = stitchCoherentDocumentUnits(pool, pool, {
    maxUnits: 5,
    diverse: false,
    packUShaped: true,
  });
  assert.deepEqual(packedNonDiverse.map(u => u.it.doc_id), ['d0', 'd2', 'd4', 'd3', 'd1']);

  const packedDiverse = stitchCoherentDocumentUnits(pool, pool, {
    maxUnits: 5,
    diverse: true,
    adaptiveK: false,
    packUShaped: true,
  });
  const diverseDefault = stitchCoherentDocumentUnits(pool, pool, {
    maxUnits: 5,
    diverse: true,
    adaptiveK: false,
  });
  assert.deepEqual(
    packedDiverse.map(u => u.it.doc_id),
    reorderForContextWindow(diverseDefault.map(u => u.it.doc_id))
  );
  assert.equal(packedDiverse[0].it.doc_id, diverseDefault[0].it.doc_id);
  assert.equal(packedDiverse[packedDiverse.length - 1].it.doc_id, diverseDefault[1].it.doc_id);
});
