import test from 'node:test';
import assert from 'node:assert/strict';

import {
  computeContentAddressedArtifactId,
  computeSummaryThunkKey,
  concatDeques,
  createAmortizedThunk,
  createPersistentThunkPool,
  createQuotaCreditLedger,
  dequeLength,
  dequeToArray,
  fromArrayToDeque,
  popLeft,
  popRight,
  pushLeft,
  pushRight,
} from '../web/lib/persistent-thunk-core.mjs';
import {
  prepareCompactedLoopContext,
  offloadLargeToolOutputs,
} from '../web/lib/agent-loop-core.mjs';
import { runManagedToolLoop } from '../web/lib/managed-agent-harness.mjs';
import { recordQuotaEventToLog, summarizeQuotaUsage } from '../web/lib/duet-core.mjs';
import {
  encodeBinarySignB64,
  getShardThunkStats,
  packBinarySignWords,
  prepareShardDocVecs,
} from '../web/lib/search-core.mjs';
import { createAgentRunStore } from '../server-runs.mjs';
import { createBackgroundJobStore } from '../server-jobs.mjs';

test('persistent-thunk-core: amortized thunk memoizes once and coalesces concurrent waiters without double debit', async () => {
  let syncCalls = 0;
  const syncThunk = createAmortizedThunk(
    () => {
      syncCalls += 1;
      return { decoded: [1, 2, 3] };
    },
    { key: 'sync-1', creditCost: 3 }
  );
  assert.equal(syncThunk.peek().evaluated, false);
  const r1 = syncThunk.forceSync();
  const r2 = syncThunk.forceSync();
  const r3 = syncThunk.forceSync();
  assert.equal(syncCalls, 1);
  assert.equal(r1.hit, false);
  assert.equal(r1.creditCharged, 3);
  assert.equal(r2.hit, true);
  assert.equal(r2.creditCharged, 0);
  assert.equal(r3.creditsPaid, 3);
  assert.equal(syncThunk.hitCount, 2);

  // Async in-flight coalescing + error non-poisoning
  let asyncAttempt = 0;
  const flakyAsync = createAmortizedThunk(
    async () => {
      asyncAttempt += 1;
      await new Promise(r => setTimeout(r, 15));
      if (asyncAttempt === 1) throw new Error('transient glitch');
      return { summary: 'stable-ok' };
    },
    { key: 'async-1', creditCost: 5 }
  );

  await assert.rejects(() => flakyAsync.forceAsync(), /transient glitch/);
  assert.equal(flakyAsync.evaluated, false, 'failed thunk evaluation must not poison memo cache');

  const [a1, a2, a3] = await Promise.all([
    flakyAsync.forceAsync(),
    flakyAsync.forceAsync(),
    flakyAsync.forceAsync(),
  ]);
  assert.equal(asyncAttempt, 2, 'concurrent waiters coalesce onto a single async evaluation');
  assert.deepEqual(a1.value, { summary: 'stable-ok' });
  assert.deepEqual(a2.value, { summary: 'stable-ok' });
  assert.deepEqual(a3.value, { summary: 'stable-ok' });
  assert.equal(a1.creditCharged + a2.creditCharged + a3.creditCharged, 5);
  assert.equal(flakyAsync.coalescedCount, 2);
});

test('persistent-thunk-core: persistent catenable deque shares memoized bridge thunks across forks', () => {
  const dqA = pushLeft(pushRight(fromArrayToDeque([2, 3, 4, 5]), 6), 1);
  const dqB = fromArrayToDeque([7, 8, 9, 10]);
  const joined = concatDeques(dqA, dqB);
  assert.equal(dequeLength(joined), 10);

  // Fork two persistent branches with different front/rear edits while sharing the same concat bridge thunk
  const forkLeft = pushLeft(joined, 0);
  const forkRight = pushRight(joined, 11);

  const arrLeft = dequeToArray(forkLeft);
  const arrRight = dequeToArray(forkRight);
  assert.deepEqual(arrLeft, [0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10]);
  assert.deepEqual(arrRight, [1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11]);

  // Sibling fork reuses the memoized middle thunk without re-paying its debit
  assert.ok(arrLeft._dequeStats.debitsPaid > 0);
  assert.ok(arrRight._dequeStats.thunkHits >= 1, 'expected sibling fork to reuse memoized thunk');

  const popL = popLeft(joined);
  const popR = popRight(joined);
  assert.equal(popL.head, 1);
  assert.equal(popR.last, 10);
});

test('search-core ShardDocVec: tracks lazy int8/b1 decode thunks and memo hits without touching cold vecs', () => {
  const vec0 = new Float32Array([1, 0, -1, 0.5, 0.25, -0.5, 0, 0.75]);
  const vec1 = new Float32Array([-1, 1, 0, -0.5, 0.5, 0.25, -0.25, 0]);
  const encodeI8 = v => {
    let maxAbs = 0;
    for (const x of v) maxAbs = Math.max(maxAbs, Math.abs(x));
    const scale = maxAbs / 127 || 1;
    let bin = '';
    for (let i = 0; i < v.length; i++) {
      const q = Math.max(-127, Math.min(127, Math.round(v[i] / scale)));
      bin += String.fromCharCode(q < 0 ? q + 256 : q);
    }
    return { b: btoa(bin), s: scale, b1: encodeBinarySignB64(packBinarySignWords(v)) };
  };

  const vecData = {
    dim: 8,
    vecs: [
      { f: 'concept', ...encodeI8(vec0) },
      { f: 'trap', ...encodeI8(vec1) },
    ],
  };

  const prepared = prepareShardDocVecs(vecData);
  const st0 = getShardThunkStats(vecData);
  assert.equal(st0.int8ThunksTotal, 2);
  assert.equal(st0.int8ThunksForced, 0, 'cold vecs stay unforced after prepareShardDocVecs');

  // Force only index 0 repeatedly; index 1 remains completely unforced
  const d0a = prepared[0].d;
  const d0b = prepared[0].d;
  const b1a = prepared[0].b1;
  assert.equal(d0a, d0b);
  assert.ok(b1a.length > 0);

  const st1 = getShardThunkStats(vecData);
  assert.equal(st1.int8ThunksForced, 1);
  assert.equal(st1.int8MemoHits, 1);
  assert.equal(st1.b1MemoHits, 1);
  assert.equal(st1.lazySavingsRatio, 0.5);
});

test('duet-core & persistent-thunk-core: idempotent creditKey prevents double-charging quota across forked/concurrent compactions', async () => {
  const now = Date.now();
  let log = [];
  log = recordQuotaEventToLog(log, { kind: 'interactive', model: 'gemini-3.5-flash-lite', creditKey: 'compaction:sum_fork_1' }, now);
  log = recordQuotaEventToLog(log, { kind: 'interactive', model: 'gemini-3.5-flash-lite', creditKey: 'compaction:sum_fork_1' }, now + 5);
  log = recordQuotaEventToLog(log, { kind: 'interactive', model: 'gemini-3.5-flash-lite', creditKey: 'compaction:sum_other' }, now + 10);

  const summary = summarizeQuotaUsage(log, {}, now + 20);
  assert.equal(summary.used5hTotal, 2, 'duplicate creditKey must not double-charge rolling quota');

  const ledgerCharges = [];
  const ledger = createQuotaCreditLedger({
    onCharge: spec => ledgerCharges.push(spec),
  });
  const [c1, c2] = await Promise.all([
    ledger.chargeOnce('k-shared', { model: 'gemini-3.5-flash-lite', cost: 2 }),
    ledger.chargeOnce('k-shared', { model: 'gemini-3.5-flash-lite', cost: 2 }),
  ]);
  const c3 = await ledger.chargeOnce('k-shared', { model: 'gemini-3.5-flash-lite', cost: 2 });
  assert.equal(ledgerCharges.length, 1);
  assert.equal(c1.charged, true);
  assert.equal(c2.deduplicated, true);
  assert.equal(c3.deduplicated, true);
  assert.equal(ledger.getStats().totalCreditsSaved, 4);
});

test('agent-loop-core & managed-agent-harness: forked/parallel runs sharing PersistentThunkPool deduplicate [[OFFLOAD]], summaries, and quota charges', async () => {
  const quotaEvents = [];
  const thunkPool = createPersistentThunkPool({
    onQuotaCharge: evt => quotaEvents.push(evt),
  });

  const bigOutput = 'DATA_LINE '.repeat(1200); // > 8KB
  const makeBranchTurns = branchTag => {
    const turns = [{ role: 'user', parts: [{ text: 'Analyze shared dataset then diverge' }] }];
    for (let i = 0; i < 14; i++) {
      turns.push({
        role: 'model',
        parts: [{ functionCall: { name: 'web_extract', args: { idx: i } } }],
      });
      turns.push({
        role: 'user',
        parts: [
          {
            functionResponse: {
              name: 'web_extract',
              response: {
                result: i === 1 ? { ok: true, content: bigOutput } : { ok: true, note: `step-${i}` },
              },
            },
          },
        ],
      });
    }
    turns.push({ role: 'model', parts: [{ functionCall: { name: 'search_kb_hybrid', args: { query: branchTag } } }] });
    turns.push({ role: 'user', parts: [{ functionResponse: { name: 'search_kb_hybrid', response: { result: { tag: branchTag } } } }] });
    return turns;
  };

  // Identical workspace + payload yields identical content-addressed artca_ ID
  const idA = computeContentAddressedArtifactId({ workspaceId: 'ws-alpha', toolName: 'web_extract', payloadText: bigOutput });
  const idB = computeContentAddressedArtifactId({ workspaceId: 'ws-alpha', toolName: 'web_extract', payloadText: bigOutput });
  const idOtherWs = computeContentAddressedArtifactId({ workspaceId: 'ws-beta', toolName: 'web_extract', payloadText: bigOutput });
  assert.match(idA, /^artca_[a-z0-9_]+$/);
  assert.equal(idA, idB);
  assert.notEqual(idA, idOtherWs, 'different workspaces must stay isolated');

  const offRes = offloadLargeToolOutputs(makeBranchTurns('fork-a'), { workspaceId: 'ws-alpha', runId: 'run-a' });
  assert.equal(offRes.offloadedCount, 1);
  assert.match(offRes.artifacts[0].artifactId, /^artca_/);

  let saveCalls = 0;
  let summarizeCalls = 0;

  // Run two parallel sub-agent compactions over identical compacted prefix concurrently
  const [prepA, prepB] = await Promise.all([
    prepareCompactedLoopContext({
      contents: makeBranchTurns('fork-a'),
      runId: 'run-fork-a',
      workspaceId: 'ws-alpha',
      turnThreshold: 20,
      keepRecentTurns: 6,
      thunkPool,
      saveArtifactFn: async () => {
        await new Promise(r => setTimeout(r, 10));
        saveCalls += 1;
      },
      summarizeFn: async () => {
        await new Promise(r => setTimeout(r, 15));
        summarizeCalls += 1;
        return { model: 'gemini-3.5-flash-lite', text: '<session-summary>\nShared compacted summary.\n</session-summary>' };
      },
    }),
    prepareCompactedLoopContext({
      contents: makeBranchTurns('fork-b'),
      runId: 'run-fork-b',
      workspaceId: 'ws-alpha',
      turnThreshold: 20,
      keepRecentTurns: 6,
      thunkPool,
      saveArtifactFn: async () => {
        await new Promise(r => setTimeout(r, 10));
        saveCalls += 1;
      },
      summarizeFn: async () => {
        await new Promise(r => setTimeout(r, 15));
        summarizeCalls += 1;
        return { model: 'gemini-3.5-flash-lite', text: '<session-summary>\nShared compacted summary.\n</session-summary>' };
      },
    }),
  ]);

  assert.equal(saveCalls, 1, 'shared offload thunk persists artifact only once across parallel forks');
  assert.equal(summarizeCalls, 1, 'shared summary thunk executes LLM summarizer only once across parallel forks');
  assert.equal(quotaEvents.length, 1, 'quota charged once for shared compaction');
  assert.equal(prepA.summaryThunkKey, prepB.summaryThunkKey);
  assert.equal(prepA.compactionSummary, prepB.compactionSummary);
  assert.ok(prepA.summaryThunkHit || prepB.summaryThunkHit);
  assert.equal(prepA.offloadDeduplicatedCount + prepB.offloadDeduplicatedCount, 1);

  // Full runManagedToolLoop threading thunkPool shares compaction cache with another forked run
  const loopRes = await runManagedToolLoop({
    keys: ['AIzaTestKey1'],
    primaryModel: 'gemini-4-hydrogen',
    contents: makeBranchTurns('fork-c'),
    workspaceId: 'ws-alpha',
    runId: 'run-fork-c',
    thunkPool,
    compactionTurnThreshold: 20,
    compactionRecentTurns: 6,
    saveArtifact: async () => {
      saveCalls += 1;
    },
    summarizeHistory: async () => {
      summarizeCalls += 1;
      return { text: 'should-not-run', model: 'gemini-3.5-flash-lite' };
    },
    generateRound: async () => ({ functionCalls: [], text: 'Done via shared memoized compaction.' }),
    executeCallBatch: async () => ({ paused: false, responseParts: [] }),
  });

  assert.equal(loopRes.completed, true);
  assert.equal(saveCalls, 1, 'third forked run still reuses offloaded artifact thunk');
  assert.equal(summarizeCalls, 1, 'third forked run still reuses memoized summary thunk');
  assert.equal(quotaEvents.length, 1, 'third forked run incurs zero extra quota charges');
  assert.ok(loopRes.thunkStats.summaryHits >= 2);
});

test('server-runs: forked runs in same workspace read shared artca_ artifacts while other workspaces are blocked', () => {
  const jobStore = createBackgroundJobStore({ dbPath: ':memory:' });
  const runStore = createAgentRunStore({ dbPath: ':memory:' });
  try {
    jobStore.createJob({ jobId: 'job-a', workspaceId: 'ws-one', kind: 'chat', primaryModel: 'gemini-4-hydrogen' });
    jobStore.createJob({ jobId: 'job-b', workspaceId: 'ws-one', kind: 'chat', primaryModel: 'gemini-4-hydrogen' });
    jobStore.createJob({ jobId: 'job-c', workspaceId: 'ws-two', kind: 'chat', primaryModel: 'gemini-4-hydrogen' });

    runStore.createRun({ runId: 'run-a', jobId: 'job-a', workspaceId: 'ws-one', modelUsed: 'gemini-4-hydrogen' });
    runStore.createRun({ runId: 'run-b', jobId: 'job-b', workspaceId: 'ws-one', modelUsed: 'gemini-4-hydrogen' });
    runStore.createRun({ runId: 'run-c', jobId: 'job-c', workspaceId: 'ws-two', modelUsed: 'gemini-4-hydrogen' });

    const payload = 'SHARED_ARTIFACT_BODY '.repeat(500);
    const artcaId = computeContentAddressedArtifactId({ workspaceId: 'ws-one', toolName: 'web_extract', payloadText: payload });
    runStore.saveArtifact({
      artifactId: artcaId,
      runId: 'run-a',
      workspaceId: 'ws-one',
      toolName: 'web_extract',
      content: payload,
    });

    // Forked run in same workspace can read shared content-addressed artifact
    const forkRead = runStore.getArtifact(artcaId, { runId: 'run-b', offsetChars: 0, maxChars: 1000 });
    assert.equal(forkRead.ok, true);
    assert.match(forkRead.content, /^SHARED_ARTIFACT_BODY/);

    // Different workspace run CANNOT read ws-one's shared artca_ artifact
    const crossTenantRead = runStore.getArtifact(artcaId, { runId: 'run-c', offsetChars: 0, maxChars: 1000 });
    assert.equal(crossTenantRead.ok, false);
  } finally {
    jobStore.close();
    runStore.close();
  }
});
