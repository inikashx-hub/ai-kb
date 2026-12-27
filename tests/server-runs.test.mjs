import test from 'node:test';
import assert from 'node:assert/strict';
import { createAgentRunStore, isValidAgentRunId } from '../server-runs.mjs';
import {
  DEFAULT_MAX_RUN_STEPS,
  MAX_ALLOWED_RUN_STEPS,
  canTransitionRunState,
  clampMaxRunSteps,
  clampSliceRounds,
  formatRunStatusBadge,
  normalizeRunState,
  normalizeSandboxMode,
  planNextRunSlice,
} from '../web/lib/run-state-core.mjs';

test('run-state-core: validates state transitions, step clamping, and slice planning', () => {
  assert.equal(clampMaxRunSteps(undefined), DEFAULT_MAX_RUN_STEPS);
  assert.equal(clampMaxRunSteps(999), MAX_ALLOWED_RUN_STEPS);
  assert.equal(clampMaxRunSteps(0), 4);
  assert.equal(clampSliceRounds(10), 8);

  assert.equal(normalizeSandboxMode('browser_tier0'), 'browser_tier0');
  assert.equal(normalizeSandboxMode('unknown'), 'cloud_vm');
  assert.equal(normalizeRunState('PAUSED_APPROVAL'), 'paused_approval');
  assert.equal(canTransitionRunState('running', 'paused_approval'), true);
  assert.equal(canTransitionRunState('completed', 'running'), false);

  const slice1 = planNextRunSlice({ currentRound: 0, maxSteps: 10, sliceRounds: 3, roundsExecutedInSlice: 0 });
  assert.deepEqual(slice1, {
    shouldContinue: true,
    pauseForSlice: false,
    reason: 'within_slice',
    nextRound: 0,
    maxSteps: 10,
    roundsInNextSlice: 3,
  });
  const slicePause = planNextRunSlice({ currentRound: 3, maxSteps: 10, sliceRounds: 3, roundsExecutedInSlice: 3 });
  assert.deepEqual(slicePause, {
    shouldContinue: true,
    pauseForSlice: true,
    reason: 'slice_checkpoint',
    nextRound: 3,
    maxSteps: 10,
    roundsInNextSlice: 3,
  });
  const sliceDone = planNextRunSlice({ currentRound: 10, maxSteps: 10, sliceRounds: 3, roundsExecutedInSlice: 1 });
  assert.deepEqual(sliceDone, {
    shouldContinue: false,
    pauseForSlice: false,
    reason: 'budget_exceeded',
    nextRound: 10,
    maxSteps: 10,
  });

  assert.deepEqual(formatRunStatusBadge('running'), { label: 'RUNNING', tone: 'ok' });
  assert.deepEqual(formatRunStatusBadge('paused_approval'), { label: 'APPROVAL PAUSED', tone: 'warn' });
});

test('server-runs: persists >4 multi-step checkpoints, SSE replay afterSeq, pause/resume, and cancellation', () => {
  const store = createAgentRunStore({ dbPath: ':memory:' });
  try {
    assert.equal(isValidAgentRunId('run-job_12345'), true);
    assert.equal(isValidAgentRunId('../bad'), false);

    const run = store.createRun({
      runId: 'run-multistep-1',
      jobId: 'job-multistep-1',
      threadId: 'thr-1',
      sandboxMode: 'cloud_vm',
      maxSteps: 12,
    });
    assert.equal(run.status, 'running');

    const liveEvents = [];
    const unsub = store.subscribe(run.runId, evt => liveEvents.push(evt));

    for (let i = 1; i <= 7; i++) {
      store.appendStep(run.runId, {
        round: i,
        kind: 'vm',
        toolName: i % 2 === 0 ? 'wasm_run_python' : 'vm_write_file',
        status: 'done',
        summary: `Checkpoint ${i}`,
        durationMs: 12 * i,
      });
    }

    store.updateRunState(run.runId, 'paused_approval', { currentRound: 7 });
    store.updateRunState(run.runId, 'running', { currentRound: 8 });
    store.updateRunState(run.runId, 'completed', { currentRound: 8, text: 'All 7 tools finished' });
    unsub();

    const fetched = store.getRun(run.runId);
    assert.equal(fetched.status, 'completed');
    assert.equal(fetched.currentStep, 7);
    assert.equal(fetched.steps.length, 7);
    assert.equal(liveEvents.filter(e => e.type === 'run_step').length, 7);

    const replay = store.getEventsAfter(run.runId, 4);
    assert.deepEqual(
      replay.map(e => e.step.seq),
      [5, 6, 7]
    );

    const run2 = store.createRun({ runId: 'run-cancel-1', jobId: 'job-cancel-1' });
    const cancelled = store.cancelRun(run2.runId);
    assert.equal(cancelled.status, 'cancelled');
    assert.equal(store.listRuns({ limit: 10 }).length, 2);

    // Unbounded agent_run_events pagination (>120 events)
    const runLong = store.createRun({ runId: 'run-long-events', jobId: 'job-long-events' });
    for (let i = 1; i <= 135; i++) {
      store.appendStep(runLong.runId, { round: Math.floor(i / 4), kind: 'tool', toolName: 'search_kb_hybrid', summary: `Step ${i}` });
    }
    const page1 = store.getRunEvents(runLong.runId, { afterSeq: 0, limit: 60 });
    assert.equal(page1.events.length, 60);
    assert.equal(page1.hasMore, true);
    assert.equal(page1.nextAfterSeq, page1.events[59].seq);
    const page2 = store.getRunEvents(runLong.runId, { afterSeq: page1.nextAfterSeq, limit: 100 });
    assert.equal(page2.events.length, 76); // 1 run_created + 135 steps = 136 total events
    assert.equal(page2.hasMore, false);

    // Run artifacts >8KB storage & paged slice retrieval
    const bigBody = 'START-' + 'X'.repeat(14_000) + '-END';
    const savedArt = store.saveArtifact({ artifactId: 'art-test-1', runId: runLong.runId, toolName: 'web_extract', round: 2, content: bigBody });
    assert.equal(savedArt.ok, true);
    assert.equal(savedArt.byteLength, bigBody.length);
    const artPage1 = store.getArtifact('art-test-1', { runId: runLong.runId, offsetChars: 0, maxChars: 8000 });
    assert.equal(artPage1.ok, true);
    assert.equal(artPage1.hasMore, true);
    assert.equal(artPage1.nextOffsetChars, 8000);
    const artPage2 = store.getArtifact('art-test-1', { runId: runLong.runId, offsetChars: artPage1.nextOffsetChars, maxChars: 8000 });
    assert.equal(artPage2.hasMore, false);
    assert.equal(artPage1.content + artPage2.content, bigBody);
    assert.equal(store.listArtifacts(runLong.runId).length, 1);

    // runtime_kv_state persistence
    store.setRuntimeKv('gemini_cooldowns', { preferredKeyIndex: 2, pairCooldowns: { 'gemini-4-hydrogen:0': Date.now() + 60_000 } });
    assert.equal(store.getRuntimeKv('gemini_cooldowns')?.preferredKeyIndex, 2);
  } finally {
    store.close();
  }
});

test('server-runs: crash reaper recovers checkpointed running runs as paused_resumable, selects FIFO queue, and protects active runs during pruning', () => {
  let fakeNow = 1_700_000_000_000;
  const store = createAgentRunStore({
    dbPath: ':memory:',
    maxRuns: 8,
    nowFn: () => fakeNow,
  });
  try {
    const crashedWithCp = store.createRun({
      runId: 'run-crashed-cp',
      jobId: 'job-crashed-cp',
      status: 'running',
      checkpoint: { version: 2, round: 3, loopContents: [{ role: 'user', parts: [{ text: 'hi' }] }] },
    });
    assert.equal(crashedWithCp.status, 'running');

    const crashedNoCp = store.createRun({
      runId: 'run-crashed-nocp',
      jobId: 'job-crashed-nocp',
      status: 'running',
    });

    const queuedFirst = store.createRun({ runId: 'run-q-1', jobId: 'job-q-1', status: 'queued' });
    fakeNow += 10;
    const queuedSecond = store.createRun({ runId: 'run-q-2', jobId: 'job-q-2', status: 'queued' });

    // Create 12 completed runs to force pruneOldRuns(>8)
    for (let i = 0; i < 12; i++) {
      fakeNow += 10;
      const doneRun = store.createRun({ runId: `run-done-${i}`, jobId: `job-done-${i}`, status: 'running' });
      store.updateRunState(doneRun.runId, 'completed', { text: 'done' });
    }
    // Active / queued runs must NEVER be evicted by pruneOldRuns
    assert.equal(store.getRun(crashedWithCp.runId)?.status, 'running');
    assert.equal(store.getRun(queuedFirst.runId)?.status, 'queued');
    assert.equal(store.getRun(queuedSecond.runId)?.status, 'queued');

    // Advance past stale threshold and reap
    fakeNow += 120_000;
    const reapRes = store.reapStaleRuns({ staleMs: 60_000 });
    assert.equal(store.getRun(crashedWithCp.runId)?.status, 'paused_resumable');
    assert.equal(store.getRun(crashedNoCp.runId)?.status, 'failed');
    assert.equal(reapRes.resumableRuns.length, 1);
    assert.equal(reapRes.resumableRuns[0].runId, 'run-crashed-cp');

    // FIFO runnable selection prioritizes paused_resumable ahead of queued
    const next = store.selectNextRunnable({ maxConcurrent: 2 });
    assert.deepEqual(
      next.selected.map(r => r.runId),
      ['run-crashed-cp', 'run-q-1']
    );
  } finally {
    store.close();
  }
});

