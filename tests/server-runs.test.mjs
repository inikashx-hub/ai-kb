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
  } finally {
    store.close();
  }
});
