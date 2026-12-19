import test from 'node:test';
import assert from 'node:assert/strict';

import {
  computeContentAddressedArtifactId,
  computeContentHashKey,
  computeSummaryThunkKey,
  createPersistentThunkPool,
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

test('persistent-thunk-core: pool memoizes summary/offload thunks and charges quota once per unique key', async () => {
  const charges = [];
  const pool = createPersistentThunkPool({
    onQuotaCharge: info => charges.push(info),
  });

  let sumCalls = 0;
  const s1 = await pool.resolveSummary({
    summaryKey: 'sum-sync-1',
    creditCost: 3,
    byteWeight: 1024,
    computeFn: async () => {
      sumCalls += 1;
      return { text: 'summary-v1' };
    },
  });
  const s2 = await pool.resolveSummary({
    summaryKey: 'sum-sync-1',
    creditCost: 3,
    byteWeight: 1024,
    computeFn: async () => {
      sumCalls += 1;
      return { text: 'should-not-run' };
    },
  });
  assert.equal(sumCalls, 1);
  assert.equal(s1.hit, false);
  assert.equal(s1.creditCharged, 3);
  assert.equal(s2.hit, true);
  assert.equal(s2.creditCharged, 0);
  assert.deepEqual(s2.value, { text: 'summary-v1' });
  assert.equal(charges.length, 1);

  let offloadCalls = 0;
  const o1 = await pool.resolveOffload({
    contentKey: 'ws:art1',
    byteWeight: 2048,
    creditCost: 1,
    saveFn: async () => {
      offloadCalls += 1;
      return { ok: true, saved: 'art1' };
    },
  });
  const o2 = await pool.resolveOffload({
    contentKey: 'ws:art1',
    byteWeight: 2048,
    creditCost: 1,
    saveFn: async () => {
      offloadCalls += 1;
      return { ok: true, saved: 'dup' };
    },
  });
  assert.equal(offloadCalls, 1);
  assert.equal(o1.hit, false);
  assert.equal(o2.hit, true);
  assert.equal(charges.length, 2);

  const stats = pool.getStats();
  assert.equal(stats.summaryHits, 1);
  assert.equal(stats.summaryMisses, 1);
  assert.equal(stats.offloadHits, 1);
  assert.equal(stats.offloadMisses, 1);
  assert.equal(stats.bytesSaved, 3072);
  assert.equal(stats.creditsCharged, 4);

  const keyA = computeContentHashKey('web_extract', 'hello');
  const sumKey = computeSummaryThunkKey({ previousSummary: 'prev', middleTurns: [{ role: 'user' }], model: 'gemini-3.5-flash-lite' });
  assert.match(keyA, /^ch-web_extract-/);
  assert.match(sumKey, /^sum_/);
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

test('duet-core: idempotent creditKey prevents double-charging quota across forked/concurrent compactions', () => {
  const now = Date.now();
  let log = [];
  log = recordQuotaEventToLog(log, { kind: 'interactive', model: 'gemini-3.5-flash-lite', creditKey: 'compaction:sum_fork_1' }, now);
  log = recordQuotaEventToLog(log, { kind: 'interactive', model: 'gemini-3.5-flash-lite', creditKey: 'compaction:sum_fork_1' }, now + 5);
  log = recordQuotaEventToLog(log, { kind: 'interactive', model: 'gemini-3.5-flash-lite', creditKey: 'compaction:sum_other' }, now + 10);

  const summary = summarizeQuotaUsage(log, {}, now + 20);
  assert.equal(summary.used5hTotal, 2, 'duplicate creditKey must not double-charge rolling quota');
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

  // Identical workspace + payload yields identical content-addressed art_ch- ID
  const idA = computeContentAddressedArtifactId({ workspaceId: 'ws-alpha', toolName: 'web_extract', payloadText: bigOutput });
  const idB = computeContentAddressedArtifactId({ workspaceId: 'ws-alpha', toolName: 'web_extract', payloadText: bigOutput });
  const idOtherWs = computeContentAddressedArtifactId({ workspaceId: 'ws-beta', toolName: 'web_extract', payloadText: bigOutput });
  assert.match(idA, /^art_ch-[a-zA-Z0-9_-]+$/);
  assert.equal(idA, idB);
  assert.notEqual(idA, idOtherWs, 'different workspaces must stay isolated');

  const offRes = offloadLargeToolOutputs(makeBranchTurns('fork-a'), { workspaceId: 'ws-alpha', runId: 'run-a' });
  assert.equal(offRes.offloadedCount, 1);
  assert.match(offRes.artifacts[0].artifactId, /^art_ch-/);

  let saveCalls = 0;
  let summarizeCalls = 0;

  // Run sequential then parallel compactions over identical middle prefix
  const prepA = await prepareCompactedLoopContext({
    contents: makeBranchTurns('fork-a'),
    runId: 'run-fork-a',
    workspaceId: 'ws-alpha',
    turnThreshold: 20,
    keepRecentTurns: 6,
    compactionMode: 'rolling',
    thunkPool,
    saveArtifactFn: async () => {
      saveCalls += 1;
    },
    summarizeFn: async () => {
      summarizeCalls += 1;
      return { model: 'gemini-3.5-flash-lite', text: '<session-summary>\nShared compacted summary.\n</session-summary>' };
    },
  });
  const prepB = await prepareCompactedLoopContext({
    contents: makeBranchTurns('fork-b'),
    runId: 'run-fork-b',
    workspaceId: 'ws-alpha',
    turnThreshold: 20,
    keepRecentTurns: 6,
    compactionMode: 'rolling',
    thunkPool,
    saveArtifactFn: async () => {
      saveCalls += 1;
    },
    summarizeFn: async () => {
      summarizeCalls += 1;
      return { model: 'gemini-3.5-flash-lite', text: '<session-summary>\nShared compacted summary.\n</session-summary>' };
    },
  });

  assert.equal(saveCalls, 1, 'shared offload thunk persists artifact only once across forks');
  assert.equal(summarizeCalls, 1, 'shared summary thunk executes LLM summarizer only once across forks');
  // 1 offload charge + 1 compaction summary charge on first evaluation; 0 on second
  assert.equal(quotaEvents.length, 2);
  assert.equal(prepA.summaryThunkKey, prepB.summaryThunkKey);
  assert.equal(prepA.compactionSummary, prepB.compactionSummary);
  assert.equal(prepB.summaryThunkHit, true);
  assert.equal(prepB.offloadDeduplicatedCount, 1);

  // Full runManagedToolLoop threading thunkPool shares compaction cache with another forked run
  const loopRes = await runManagedToolLoop({
    keys: ['AIzaTestKey1'],
    primaryModel: 'gemini-4-hydrogen',
    contents: makeBranchTurns('fork-c'),
    workspaceId: 'ws-alpha',
    runId: 'run-fork-c',
    thunkPool,
    compactionMode: 'rolling',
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
  assert.equal(quotaEvents.length, 2, 'third forked run incurs zero extra quota charges');
  assert.ok(loopRes.thunkStats.summaryHits >= 2);
});

test('server-runs: forked runs in same workspace read shared art_ch- artifacts while other workspaces are blocked', () => {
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
    const artId = computeContentAddressedArtifactId({ workspaceId: 'ws-one', toolName: 'web_extract', payloadText: payload });
    runStore.saveArtifact({
      artifactId: artId,
      runId: 'run-a',
      workspaceId: 'ws-one',
      toolName: 'web_extract',
      content: payload,
    });

    // Forked run in same workspace can read shared content-addressed artifact
    const forkRead = runStore.getArtifact(artId, { runId: 'run-b', offsetChars: 0, maxChars: 1000 });
    assert.equal(forkRead.ok, true);
    assert.match(forkRead.content, /^SHARED_ARTIFACT_BODY/);

    // Different workspace run CANNOT read ws-one's shared art_ch- artifact
    const crossTenantRead = runStore.getArtifact(artId, { runId: 'run-c', offsetChars: 0, maxChars: 1000 });
    assert.equal(crossTenantRead.ok, false);
  } finally {
    jobStore.close();
    runStore.close();
  }
});
