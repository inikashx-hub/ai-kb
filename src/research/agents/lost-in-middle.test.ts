import test from 'node:test';
import assert from 'node:assert/strict';
import {
  indexAndDeduplicateContextBlocks,
  reorderLostInMiddle,
  stabilizeCoordinatorGrounding,
} from './contextpilot';

test('reorderLostInMiddle produces exact U-shaped primacy/recency permutation without mutating input', () => {
  const src5 = ['r0', 'r1', 'r2', 'r3', 'r4'];
  assert.deepEqual(reorderLostInMiddle([]), []);
  assert.deepEqual(reorderLostInMiddle(['r0']), ['r0']);
  assert.deepEqual(reorderLostInMiddle(['r0', 'r1']), ['r0', 'r1']);
  assert.deepEqual(reorderLostInMiddle(['r0', 'r1', 'r2']), ['r0', 'r2', 'r1']);
  assert.deepEqual(reorderLostInMiddle(['r0', 'r1', 'r2', 'r3']), ['r0', 'r2', 'r3', 'r1']);
  assert.deepEqual(reorderLostInMiddle(src5), ['r0', 'r2', 'r4', 'r3', 'r1']);
  assert.deepEqual(reorderLostInMiddle(['r0', 'r1', 'r2', 'r3', 'r4', 'r5']), ['r0', 'r2', 'r4', 'r5', 'r3', 'r1']);
  assert.deepEqual(src5, ['r0', 'r1', 'r2', 'r3', 'r4']);
});

test('indexAndDeduplicateContextBlocks locks cached prefix order and U-shapes only the tail dynamic delta zone', () => {
  const makeBlock = (id: string, title: string, extra: Record<string, any> = {}) => ({
    key: id,
    kind: 'kb_hit',
    title,
    topicKey: `topic/${id}`,
    snippet: `Unique body content for ${title} `.repeat(4),
    ...extra,
  });

  // Turn 1 seeds immutable prefix with p1 -> p2
  const turn1 = indexAndDeduplicateContextBlocks(
    [makeBlock('p1', 'Prefix One'), makeBlock('p2', 'Prefix Two')],
    null
  );
  assert.equal(turn1.prefixEntries.length, 0);
  assert.equal(turn1.lostInMiddleApplied, false);

  // Turn 2 reverses cached prefix order and appends 4 scored novel deltas + 1 duplicate
  const dupOfP1 = makeBlock('p1', 'Prefix One');
  const turn2 = indexAndDeduplicateContextBlocks(
    [
      makeBlock('p2', 'Prefix Two'),
      makeBlock('p1', 'Prefix One'),
      makeBlock('n3', 'Novel 3', { rrf: 0.70 }),
      makeBlock('n1', 'Novel 1', { rrf: 0.90 }),
      makeBlock('n4', 'Novel 4', { rrf: 0.60 }),
      makeBlock('n2', 'Novel 2', { rrf: 0.80 }),
      dupOfP1,
    ],
    turn1.index
  );

  // Immutable prefix zone MUST remain strictly p1 -> p2 for KV/prefix cache hits
  assert.deepEqual(turn2.prefixEntries.map(e => e.key), ['p1', 'p2']);

  // Dynamic delta zone MUST place n1 at front, n2 at back, n3/n4 in the middle, duplicate marker at tail
  assert.equal(turn2.lostInMiddleApplied, true);
  assert.deepEqual(turn2.deltaEntries.map(e => e.key), ['n1', 'n3', 'n4', 'n2', 'p1']);
  assert.equal(turn2.deltaEntries[4].status, 'duplicate_in_batch');

  // Overall orderedEntries keeps prefix strictly ahead of U-shaped deltas
  assert.deepEqual(turn2.orderedEntries.slice(0, 2).map(e => e.key), ['p1', 'p2']);
  assert.deepEqual(turn2.orderedEntries.slice(2, 6).map(e => e.key), ['n1', 'n3', 'n4', 'n2']);

  // Opt-out preserves ranked descending order
  const disabled = indexAndDeduplicateContextBlocks(
    [
      makeBlock('a', 'A', { rrf: 0.9 }),
      makeBlock('b', 'B', { rrf: 0.8 }),
      makeBlock('c', 'C', { rrf: 0.7 }),
    ],
    null,
    { lostInMiddleDelta: false }
  );
  assert.equal(disabled.lostInMiddleApplied, false);
  assert.deepEqual(disabled.deltaEntries.map(e => e.key), ['a', 'b', 'c']);
});

test('stabilizeCoordinatorGrounding slices top 6 before U-shaping so rank #1 is preserved at recency edge', () => {
  const hits8 = Array.from({ length: 8 }, (_, i) => ({
    id: `h${i}`,
    title: `Rank${i} Document`,
    topicKey: `ga/rank-${i}`,
    url: `https://kb.test/rank-${i}.md`,
    snippet: `Unique evidence passage number ${i} `.repeat(4),
    rrf: 1.0 - i * 0.1,
  }));

  const res = stabilizeCoordinatorGrounding({
    goal: 'verify ranked evidence',
    searchResults: hits8,
  });

  assert.equal(res.stats.lostInMiddleApplied, true);
  assert.equal(res.stats.deltaCount, 6);

  const lines = res.text.split('\n').filter(l => l.startsWith('- [Hit '));
  assert.equal(lines.length, 6);
  // Top 6 hits U-shaped: Rank0, Rank2, Rank4, Rank5, Rank3, Rank1 (Rank6 & Rank7 excluded, Rank1 kept at end!)
  assert.ok(lines[0].includes('Rank0 Document'));
  assert.ok(lines[1].includes('Rank2 Document'));
  assert.ok(lines[2].includes('Rank4 Document'));
  assert.ok(lines[3].includes('Rank5 Document'));
  assert.ok(lines[4].includes('Rank3 Document'));
  assert.ok(lines[5].includes('Rank1 Document'));
  assert.equal(res.text.includes('Rank6 Document'), false);
  assert.equal(res.text.includes('Rank7 Document'), false);
});

test('stabilizeCoordinatorGrounding preserves cached prefix order across turns while U-shaping novel deltas', () => {
  const pA = {
    id: 'pA',
    title: 'Cached Alpha',
    topicKey: 'ga/alpha',
    url: 'https://kb.test/alpha.md',
    snippet: 'Alpha cached circular rule '.repeat(4),
  };
  const pB = {
    id: 'pB',
    title: 'Cached Beta',
    topicKey: 'ga/beta',
    url: 'https://kb.test/beta.md',
    snippet: 'Beta cached buffer rule '.repeat(4),
  };
  const turn1 = stabilizeCoordinatorGrounding({
    goal: 'review alpha and beta',
    searchResults: [pA, pB],
  });

  const turn2 = stabilizeCoordinatorGrounding({
    goal: 'review alpha beta and deltas',
    searchResults: [
      pB,
      pA,
      { id: 'd1', title: 'Delta One', url: 'https://kb.test/d1.md', rrf: 0.9, snippet: 'Delta one text '.repeat(4) },
      { id: 'd2', title: 'Delta Two', url: 'https://kb.test/d2.md', rrf: 0.8, snippet: 'Delta two text '.repeat(4) },
      { id: 'd3', title: 'Delta Three', url: 'https://kb.test/d3.md', rrf: 0.7, snippet: 'Delta three text '.repeat(4) },
      { id: 'd4', title: 'Delta Four', url: 'https://kb.test/d4.md', rrf: 0.6, snippet: 'Delta four text '.repeat(4) },
    ],
    priorContextIndex: turn1.contextIndex,
  });

  const posA = turn2.text.indexOf('Cached Alpha');
  const posB = turn2.text.indexOf('Cached Beta');
  const posD1 = turn2.text.indexOf('Delta One');
  const posD2 = turn2.text.indexOf('Delta Two');
  const posD3 = turn2.text.indexOf('Delta Three');
  const posD4 = turn2.text.indexOf('Delta Four');

  // Prefix zone untouched and strictly before delta zone
  assert.ok(posA > 0 && posB > posA);
  assert.ok(posD1 > posB);
  // Delta zone U-shaped: Delta One -> Delta Three -> Delta Four -> Delta Two
  assert.ok(posD1 < posD3 && posD3 < posD4 && posD4 < posD2);
  assert.equal(turn2.stats.lostInMiddleApplied, true);
});

test('indexAndDeduplicateContextBlocks sorts scored turn-1 blocks and weak updated_deltas before U-shaping', () => {
  const makeBlock = (id: string, body: string, extra: Record<string, any> = {}) => ({
    key: id,
    kind: 'kb_hit',
    title: id,
    topicKey: `topic/${id}`,
    snippet: body.repeat(4),
    ...extra,
  });

  // Unsorted scored turn-1 blocks must place strongest at primacy (front) and #2 at recency (back)
  const turn1 = indexAndDeduplicateContextBlocks(
    [
      makeBlock('low', 'Low score body ', { rrf: 0.40 }),
      makeBlock('top', 'Top score body ', { rrf: 0.95 }),
      makeBlock('mid', 'Mid score body ', { rrf: 0.65 }),
      makeBlock('sec', 'Second score body ', { rrf: 0.85 }),
    ],
    null
  );
  assert.equal(turn1.lostInMiddleApplied, true);
  assert.deepEqual(turn1.deltaEntries.map(e => e.key), ['top', 'mid', 'low', 'sec']);

  // On turn 2, a weak updated_delta must NOT displace stronger novel deltas from primacy/recency edges
  const turn2 = indexAndDeduplicateContextBlocks(
    [
      makeBlock('low', 'Updated low score body changed ', { rrf: 0.20 }),
      makeBlock('n_mid', 'Novel mid body ', { rrf: 0.75 }),
      makeBlock('n_top', 'Novel top body ', { rrf: 0.99 }),
      makeBlock('n_sec', 'Novel second body ', { rrf: 0.88 }),
    ],
    turn1.index
  );
  assert.equal(turn2.lostInMiddleApplied, true);
  assert.deepEqual(turn2.deltaEntries.map(e => e.key), ['n_top', 'n_mid', 'low', 'n_sec']);
});

