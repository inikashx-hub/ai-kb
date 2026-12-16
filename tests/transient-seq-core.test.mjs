import test from 'node:test';
import assert from 'node:assert/strict';

import {
  concatSequences,
  createPersistentSequence,
  createSnapshotIterator,
  createSnapshotMap,
  createTransientSequence,
  isPersistentSequence,
  isTransientSequence,
  snapshotThreadNodes,
  splitSequence,
} from '../web/lib/transient-seq-core.mjs';
import {
  applyRollingCompaction,
  buildLoopCheckpoint,
} from '../web/lib/agent-loop-core.mjs';
import { runManagedToolLoop } from '../web/lib/managed-agent-harness.mjs';
import { createUnifiedRunLifecycle } from '../server-orchestrator.mjs';
import { createBackgroundJobStore } from '../server-jobs.mjs';
import { createAgentRunStore } from '../server-runs.mjs';
import { chunkStudyThreadForSearch, extractOrderedThreadNodes } from '../web/lib/study-chats-core.mjs';
import { executeServerKbTool } from '../server-kb-tools.mjs';

function assertAvlBalanced(node) {
  if (!node) return 0;
  if (node.kind === 'leaf') {
    assert.equal(node.height, 1);
    assert.equal(node.size, node.items.length);
    return 1;
  }
  const lh = assertAvlBalanced(node.left);
  const rh = assertAvlBalanced(node.right);
  assert.ok(Math.abs(lh - rh) <= 1, `AVL height imbalance: left=${lh}, right=${rh}`);
  assert.equal(node.height, 1 + Math.max(lh, rh));
  assert.equal(node.size, (node.left?.size || 0) + (node.right?.size || 0));
  return node.height;
}

test('transient-seq-core: transient phase mutates in place, O(1) freeze seals, and thaw/checkpoint uses CoW without aliasing snapshots', () => {
  const tseq = createTransientSequence([], { chunkCap: 8 });
  assert.equal(isTransientSequence(tseq), true);
  assert.equal(tseq.isFrozen, false);

  // Batched in-place pushes across multiple chunks
  for (let i = 0; i < 50; i++) {
    tseq.push({ idx: i, text: `item-${i}` });
  }
  const preFreezeStats = tseq.getStats();
  assert.equal(tseq.length, 50);
  assert.ok(preFreezeStats.inPlaceMutations >= 40, 'expected batched in-place mutations during transient phase');
  assert.equal(preFreezeStats.cowCopies, 0, 'no CoW copies needed before first freeze');

  // O(1) freeze seals the transient handle into an immutable PersistentSequence
  const snap1 = tseq.freeze();
  assert.equal(isPersistentSequence(snap1), true);
  assert.equal(tseq.isFrozen, true);
  assert.equal(snap1.length, 50);
  assertAvlBalanced(snap1._root);
  assert.throws(() => tseq.push({ idx: 999 }), /frozen/i);
  assert.throws(() => tseq.set(0, { idx: 999 }), /frozen/i);
  assert.throws(() => tseq.pop(), /frozen/i);

  // Thaw & mutate in-place again without modifying snap1
  tseq.thaw();
  assert.equal(tseq.isFrozen, false);
  tseq.set(2, { idx: 2, text: 'edited-2' });
  tseq.push({ idx: 50, text: 'item-50' });
  tseq.push({ idx: 51, text: 'item-51' });

  // Original frozen snapshot remains completely untouched
  assert.equal(snap1.length, 50);
  assert.equal(snap1.get(2).text, 'item-2');

  const snap2 = tseq.checkpoint();
  assert.equal(tseq.isFrozen, false, 'checkpoint() freezes snapshot and re-thaws for next round');
  assert.equal(snap2.length, 52);
  assert.equal(snap2.get(2).text, 'edited-2');
  assert.equal(snap2.get(51).text, 'item-51');
  assertAvlBalanced(snap2._root);
  assert.ok(snap2.getStats().cowCopies > 0, 'CoW copies occur only on touched paths after freeze');
});

test('transient-seq-core: O(log n) split, concat, slice, replaceRange, and self-concat preserve AVL invariants', () => {
  const items = Array.from({ length: 120 }, (_, i) => i);
  const pseq = createPersistentSequence(items, { chunkCap: 8 });
  assertAvlBalanced(pseq._root);

  for (const cut of [0, 1, 7, 8, 9, 31, 64, 119, 120]) {
    const { left, right } = splitSequence(pseq, cut);
    assertAvlBalanced(left._root);
    assertAvlBalanced(right._root);
    assert.deepEqual(left.toArray(), items.slice(0, cut));
    assert.deepEqual(right.toArray(), items.slice(cut));

    const rejoined = concatSequences(left, right);
    assertAvlBalanced(rejoined._root);
    assert.deepEqual(rejoined.toArray(), items);
  }

  const sliced = pseq.slice(13, 89);
  assertAvlBalanced(sliced._root);
  assert.deepEqual(sliced.toArray(), items.slice(13, 89));

  const doubled = sliced.concat(sliced);
  assertAvlBalanced(doubled._root);
  assert.deepEqual(doubled.toArray(), [...items.slice(13, 89), ...items.slice(13, 89)]);

  const tseq = createTransientSequence(items, { chunkCap: 8 });
  tseq.replaceRange(10, 90, ['A', 'B', 'C']);
  const afterReplace = tseq.freeze();
  assertAvlBalanced(afterReplace._root);
  assert.deepEqual(afterReplace.toArray(), [...items.slice(0, 10), 'A', 'B', 'C', ...items.slice(100)]);

  // Upsert & trimTail
  const traces = createTransientSequence([], { chunkCap: 4 });
  for (let i = 0; i < 10; i++) {
    traces.upsert(x => x.id === `id-${i}`, { id: `id-${i}`, status: 'running' });
  }
  traces.upsert(x => x.id === 'id-4', prev => ({ ...prev, status: 'done' }));
  assert.equal(traces.get(4).status, 'done');
  traces.trimTail(5);
  assert.equal(traces.length, 5);
  assert.deepEqual(traces.toArray().map(x => x.id), ['id-5', 'id-6', 'id-7', 'id-8', 'id-9']);
});

test('transient-seq-core: PersistentIterator with Value Semantics isolates concurrent mutations and supports clone()', () => {
  const tseq = createTransientSequence([10, 20, 30, 40, 50], { chunkCap: 2 });
  const iterA = tseq.iterator();

  // Mutate underlying transient sequence aggressively while iterA is active
  tseq.push(60, 70, 80);
  tseq.set(1, 999);
  tseq.pop();

  assert.equal(iterA.next().value, 10);
  assert.equal(iterA.peek(), 20);
  assert.equal(iterA.remaining(), 4);

  // Value-semantic clone forks independent cursor at exact current position
  const iterB = iterA.clone();
  assert.equal(iterA.next().value, 20);
  assert.equal(iterA.next().value, 30);

  // Cloned cursor continues from 20 unaffected by iterA advancing or live writes
  assert.deepEqual(iterB.toArray(), [20, 30, 40, 50]);
  assert.deepEqual(iterA.toArray(), [40, 50]);
  assert.deepEqual(tseq.toArray(), [10, 999, 30, 40, 50, 60, 70]);

  // SnapshotMap isolates active shard readers from concurrent writes & deletes
  const smap = createSnapshotMap([
    ['s1', { name: 'shard-1' }],
    ['s2', { name: 'shard-2' }],
  ]);
  const snapIter1 = smap.snapshotValues();
  const snapIter2 = snapIter1.clone();
  smap.set('s3', { name: 'shard-3' });
  smap.delete('s1');

  assert.deepEqual(Array.from(snapIter1).map(s => s.name), ['shard-1', 'shard-2']);
  assert.deepEqual(snapIter2.toArray().map(s => s.name), ['shard-1', 'shard-2']);
  assert.deepEqual(Array.from(smap.snapshotValues()).map(s => s.name), ['shard-2', 'shard-3']);

  const arrIter = createSnapshotIterator(['a', 'b', 'c']);
  assert.equal(arrIter.next().value, 'a');
  assert.deepEqual(arrIter.clone().toArray(), ['b', 'c']);
});

test('managed-agent-harness & agent-loop-core: transient-freeze slice checkpoints never alias across rounds and support O(1) rollback', async () => {
  const checkpoints = [];
  const slicePauses = [];
  let roundCounter = 0;
  let forceRound2FailureOnce = true;

  const initialTurns = [{ role: 'user', parts: [{ text: 'Analyze SBI PO seating puzzle' }] }];
  const res = await runManagedToolLoop({
    keys: ['AIzaKeyOne', 'AIzaKeyTwo'],
    primaryModel: 'gemini-4-hydrogen',
    fallbackModels: ['gemini-3.8-flash'],
    contents: initialTurns,
    toolDeclarations: [{ name: 'search_kb_hybrid', parameters: { type: 'OBJECT', properties: {} } }],
    sliceRounds: 2,
    generateRound: async ({ round }) => {
      roundCounter += 1;
      if (round < 2) {
        return {
          functionCalls: [{ name: 'search_kb_hybrid', args: { query: `step-${round}` } }],
          content: { role: 'model', parts: [{ functionCall: { name: 'search_kb_hybrid', args: { query: `step-${round}` } } }] },
          text: '',
        };
      }
      return { functionCalls: [], text: 'Final verified answer.' };
    },
    executeCallBatch: async ({ calls, round }) => {
      if (round === 1 && forceRound2FailureOnce) {
        forceRound2FailureOnce = false;
        const err = new Error('Transient tool glitch');
        err.status = 503;
        throw err;
      }
      return {
        paused: false,
        responseParts: calls.map(c => ({ functionResponse: { name: c.name, response: { result: `ok-${round}` } } })),
        traceSteps: [{ id: `tr-${round}`, toolName: calls[0].name, status: 'done', summary: `round-${round}` }],
      };
    },
    onRoundCheckpoint: info => checkpoints.push(info),
    onSlicePause: info => {
      slicePauses.push(info);
      return false; // continue slice in-process for test
    },
  });

  assert.equal(res.completed, true);
  assert.equal(res.text, 'Final verified answer.');
  assert.equal(initialTurns.length, 1, 'input array must not be mutated');
  assert.equal(checkpoints.length, 2);
  assert.equal(slicePauses.length, 1);

  // Checkpoint 1 snapshot must stay frozen at 3 turns even after round 2 adds more turns
  assert.equal(checkpoints[0].contentsSnapshot.length, 3);
  assert.equal(checkpoints[0].activeContents.length, 3);
  assert.equal(checkpoints[0].traceStepsSnapshot.length, 1);

  // Checkpoint 2 has 5 turns (no duplicate failed gen.content leaked from rolled-back attempt!)
  assert.equal(checkpoints[1].contentsSnapshot.length, 5);
  assert.equal(checkpoints[1].activeContents.length, 5);
  assert.equal(checkpoints[1].traceStepsSnapshot.length, 2);
  assert.ok(checkpoints[1].transientStats.freezeCount >= 2);

  // applyRollingCompaction works with PersistentSequence split + concat
  const manyTurns = Array.from({ length: 16 }, (_, i) => ({
    role: i % 2 === 0 ? 'user' : 'model',
    parts: [{ text: `Turn ${i}` }],
  }));
  const seqInput = createPersistentSequence(manyTurns);
  const rolled = applyRollingCompaction({ contents: seqInput, keepRecentTurns: 6 });
  assert.equal(rolled.compacted, true);
  assert.equal(isPersistentSequence(rolled.contentsSeq), true);
  assert.equal(rolled.contentsSeq.length, rolled.contents.length);

  const cp = buildLoopCheckpoint({
    jobId: 'job-tseq-1',
    runId: 'run-tseq-1',
    round: 3,
    loopContents: rolled.contentsSeq,
    traceSteps: checkpoints[1].traceStepsSnapshot,
    transientStats: rolled.transientStats,
  });
  assert.equal(cp.loopContents.length, rolled.contents.length);
  assert.equal(cp.traceSteps.length, 2);
  assert.ok(cp.transientStats.splitCount >= 1);
});

test('server-orchestrator, study-chats-core, & server-kb-tools: snapshot-on-read prevents aliasing during live updates', async () => {
  const jobStore = createBackgroundJobStore({ dbPath: ':memory:' });
  const runStore = createAgentRunStore({ dbPath: ':memory:' });
  try {
    jobStore.createJob({ jobId: 'job-snap-1', kind: 'chat', primaryModel: 'gemini-4-hydrogen' });
    runStore.createRun({ runId: 'run-snap-1', jobId: 'job-snap-1', modelUsed: 'gemini-4-hydrogen' });

    const lifecycle = createUnifiedRunLifecycle({
      jobId: 'job-snap-1',
      runId: 'run-snap-1',
      serverJobStore: jobStore,
      serverRunStore: runStore,
    });

    lifecycle.callbacks.onToolEvent({ id: 't1', name: 'search_kb_hybrid', status: 'done', summary: 'First' });
    lifecycle.callbacks.onRoundCheckpoint({ round: 1, loopContents: [{ role: 'user', parts: [{ text: 'q' }] }] });
    const cp1 = runStore.getRun('run-snap-1').checkpoint;
    assert.equal(cp1.toolCalls.length, 1);

    // Mutate lifecycle tools after checkpoint 1
    lifecycle.callbacks.onToolEvent({ id: 't2', name: 'read_pack_section', status: 'done', summary: 'Second' });
    assert.equal(cp1.toolCalls.length, 1, 'earlier checkpoint snapshot must not alias later tool events');
    assert.equal(lifecycle.getGatheredTools().length, 2);

    lifecycle.complete({ model: 'gemini-4-hydrogen' });
    assert.equal(runStore.getRun('run-snap-1').toolCalls.length, 2);
  } finally {
    jobStore.close();
    runStore.close();
  }

  // Study chat node snapshot isolates live streaming edits during chunking/indexing
  const liveThread = {
    id: 'th-live-1',
    title: 'Mixture Ratio Drill',
    activeRootId: 'u1',
    nodes: [
      { id: 'u1', parentId: null, role: 'user', text: 'Explain allegation shortcut', activeChildId: 'm1' },
      { id: 'm1', parentId: 'u1', role: 'model', text: 'Use weighted average distance ratio.', activeChildId: '' },
    ],
    sideMessages: [{ id: 's1', role: 'user', text: 'Quick check' }],
  };
  const snap = snapshotThreadNodes(liveThread);
  liveThread.nodes[1].text = 'CORRUPTED MID-STREAM';
  liveThread.nodes.push({ id: 'u2', parentId: 'm1', role: 'user', text: 'Follow up', activeChildId: '' });

  assert.equal(snap.nodesSeq.length, 2);
  assert.equal(snap.nodesSeq.get(1).text, 'Use weighted average distance ratio.');
  const ordered = extractOrderedThreadNodes(liveThread);
  assert.equal(ordered.length, 3);
  const chunks = chunkStudyThreadForSearch(liveThread);
  assert.equal(chunks.length, 1);
  assert.match(chunks[0].bodyText, /allegation shortcut/i);

  // Server KB tool works cleanly with SnapshotMap shard registry
  const kbRes = await executeServerKbTool(
    'search_kb_hybrid',
    { query: 'adjectives', topK: 2 },
    { rootDir: process.cwd(), topicScope: 'sbi-po/english/adjectives', citedSources: [] }
  );
  assert.ok(kbRes.toolResult.results.length > 0);
});
