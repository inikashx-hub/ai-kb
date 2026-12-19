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
import { createBackgroundJobStore } from '../server-jobs.mjs';
import { createAgentRunStore } from '../server-runs.mjs';
import { chunkStudyThreadForSearch, extractOrderedThreadNodes } from '../web/lib/study-chats-core.mjs';
import { executeServerKbTool } from '../server-kb-tools.mjs';

test('transient-seq-core: transient phase mutates in place, freeze/checkpoint produce isolated immutable snapshots', () => {
  const tseq = createTransientSequence([]);
  assert.equal(isTransientSequence(tseq), true);

  for (let i = 0; i < 50; i++) {
    tseq.push({ idx: i, text: `item-${i}` });
  }
  const preFreezeStats = tseq.getStats();
  assert.equal(tseq.length, 50);
  assert.equal(preFreezeStats.kind, 'transient');
  assert.equal(preFreezeStats.mutable, true);
  assert.equal(preFreezeStats.mutations, 50);

  // Freeze returns an immutable PersistentSequence snapshot without aliasing later mutations
  const snap1 = tseq.freeze();
  assert.equal(isPersistentSequence(snap1), true);
  assert.equal(snap1.length, 50);
  assert.equal(snap1.getStats().mutable, false);

  // Subsequent in-place mutations must not alter snap1
  tseq.set(2, { idx: 2, text: 'edited-2' });
  tseq.push({ idx: 50, text: 'item-50' });
  tseq.push({ idx: 51, text: 'item-51' });

  assert.equal(snap1.length, 50);
  assert.equal(snap1.get(2).text, 'item-2');

  const snap2 = tseq.checkpoint();
  assert.equal(snap2.length, 52);
  assert.equal(snap2.get(2).text, 'edited-2');
  assert.equal(snap2.get(51).text, 'item-51');
  assert.equal(tseq.getStats().snapshots, 2);

  // Thaw from immutable snapshot creates an independent mutable transient sequence
  const thawed = snap1.thaw();
  assert.equal(isTransientSequence(thawed), true);
  thawed.pop();
  assert.equal(thawed.length, 49);
  assert.equal(snap1.length, 50);
});

test('transient-seq-core: splitSequence, concatSequences, slice, splice, upsert, and trimTail preserve invariants', () => {
  const items = Array.from({ length: 120 }, (_, i) => i);
  const pseq = createPersistentSequence(items);

  for (const cut of [0, 1, 7, 8, 9, 31, 64, 119, 120]) {
    const { left, right } = splitSequence(pseq, cut);
    assert.equal(isPersistentSequence(left), true);
    assert.equal(isPersistentSequence(right), true);
    assert.deepEqual(left.toArray(), items.slice(0, cut));
    assert.deepEqual(right.toArray(), items.slice(cut));

    const rejoined = concatSequences(left, right);
    assert.deepEqual(rejoined.toArray(), items);
  }

  const sliced = pseq.slice(13, 89);
  assert.deepEqual(sliced.toArray(), items.slice(13, 89));

  const doubled = sliced.concat(sliced);
  assert.deepEqual(doubled.toArray(), [...items.slice(13, 89), ...items.slice(13, 89)]);

  const tseq = createTransientSequence(items);
  tseq.splice(10, 80, 'A', 'B', 'C');
  const afterReplace = tseq.freeze();
  assert.deepEqual(afterReplace.toArray(), [...items.slice(0, 10), 'A', 'B', 'C', ...items.slice(90)]);

  // Upsert & trimTail
  const traces = createTransientSequence([]);
  for (let i = 0; i < 10; i++) {
    traces.upsert(x => x.id === `id-${i}`, { id: `id-${i}`, status: 'running' });
  }
  traces.upsert(x => x.id === 'id-4', prev => ({ ...prev, status: 'done' }));
  assert.equal(traces.get(4).status, 'done');
  traces.trimTail(5);
  assert.equal(traces.length, 5);
  assert.deepEqual(traces.toArray().map(x => x.id), ['id-5', 'id-6', 'id-7', 'id-8', 'id-9']);
});

test('transient-seq-core: createSnapshotIterator and createSnapshotMap isolate concurrent mutations', () => {
  const tseq = createTransientSequence([10, 20, 30, 40, 50]);
  const iterA = tseq.iterator();

  // Mutate underlying transient sequence aggressively while iterA is active
  tseq.push(60, 70, 80);
  tseq.set(1, 999);
  tseq.pop();

  assert.equal(iterA.length, 5);
  assert.equal(iterA.next().value, 10);
  assert.equal(iterA.next().value, 20);
  assert.deepEqual(iterA.toArray(), [10, 20, 30, 40, 50]);
  iterA.reset();
  assert.deepEqual(Array.from(iterA), [10, 20, 30, 40, 50]);
  assert.deepEqual(tseq.toArray(), [10, 999, 30, 40, 50, 60, 70]);

  // SnapshotMap isolates active shard readers from concurrent writes & deletes
  const smap = createSnapshotMap([
    ['s1', { name: 'shard-1' }],
    ['s2', { name: 'shard-2' }],
  ]);
  const snapIter1 = smap.snapshotValues();
  smap.set('s3', { name: 'shard-3' });
  smap.delete('s1');

  assert.deepEqual(Array.from(snapIter1).map(s => s.name), ['shard-1', 'shard-2']);
  assert.deepEqual(Array.from(smap.snapshotValues()).map(s => s.name), ['shard-2', 'shard-3']);

  const arrIter = createSnapshotIterator(['a', 'b', 'c']);
  assert.equal(arrIter.next().value, 'a');
  assert.equal(arrIter.next().value, 'b');
  assert.equal(arrIter.next().value, 'c');
  assert.equal(arrIter.next().done, true);
});

test('managed-agent-harness & agent-loop-core: transient-freeze slice checkpoints never alias across rounds and support rollback', async () => {
  const checkpoints = [];
  const slicePauses = [];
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
  assert.equal(checkpoints[1].transientStats.kind, 'persistent');
  assert.equal(checkpoints[1].transientStats.length, 5);

  // applyRollingCompaction works with PersistentSequence input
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
  assert.equal(cp.transientStats.length, rolled.contents.length);
});

test('server-runs, study-chats-core, & server-kb-tools: snapshot-on-read prevents aliasing during live updates', async () => {
  const jobStore = createBackgroundJobStore({ dbPath: ':memory:' });
  const runStore = createAgentRunStore({ dbPath: ':memory:' });
  try {
    jobStore.createJob({ jobId: 'job-snap-1', kind: 'chat', primaryModel: 'gemini-4-hydrogen' });
    runStore.createRun({ runId: 'run-snap-1', jobId: 'job-snap-1', modelUsed: 'gemini-4-hydrogen' });

    jobStore.upsertToolEvent('job-snap-1', { id: 't1', name: 'search_kb_hybrid', status: 'done', summary: 'First' });
    runStore.updateRunState('run-snap-1', 'running', {
      currentRound: 1,
      checkpoint: { round: 1, loopContents: [{ role: 'user', parts: [{ text: 'q' }] }], toolCalls: [{ id: 't1' }] },
    });
    const cp1 = runStore.getRun('run-snap-1').checkpoint;
    assert.equal(cp1.toolCalls.length, 1);

    // Mutate jobStore after checkpoint 1
    jobStore.upsertToolEvent('job-snap-1', { id: 't2', name: 'read_pack_section', status: 'done', summary: 'Second' });
    assert.equal(cp1.toolCalls.length, 1, 'earlier checkpoint snapshot must not alias later tool events');
    assert.equal(jobStore.getJob('job-snap-1').toolCalls.length, 2);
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
