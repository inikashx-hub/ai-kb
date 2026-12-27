import test from 'node:test';
import assert from 'node:assert/strict';
import { createBackgroundJobStore } from '../server-jobs.mjs';

test('pauseAllRunningJobsForShutdown checkpoints running jobs as paused_resumable with 7-day retention config', () => {
  const store = createBackgroundJobStore({
    dbPath: ':memory:',
    maxJobs: 128,
    ttlMs: 7 * 24 * 60 * 60 * 1000,
  });

  const cfg = store.getRetentionConfig();
  assert.equal(cfg.maxJobs, 128);
  assert.equal(cfg.ttlMs, 7 * 24 * 60 * 60 * 1000);

  const runningJob = store.createJob({
    jobId: 'job-shutdown-test-1',
    kind: 'chat',
    status: 'running',
    primaryModel: 'gemini-2.5-flash',
  });
  store.checkpointJob(runningJob.jobId, {
    round: 3,
    maxRounds: 48,
    model: 'gemini-2.5-flash',
    loopContents: [{ role: 'user', parts: [{ text: 'hello' }] }],
  });

  const doneJob = store.createJob({
    jobId: 'job-shutdown-done-2',
    kind: 'chat',
    status: 'running',
  });
  store.finishJob(doneJob.jobId, { model: 'gemini-2.5-flash' });

  const pausedIds = store.pauseAllRunningJobsForShutdown();
  assert.deepEqual(pausedIds, ['job-shutdown-test-1']);

  const afterRunning = store.getJob('job-shutdown-test-1');
  assert.equal(afterRunning.status, 'paused_resumable');
  assert.equal(afterRunning.checkpoint.round, 3);

  const resumable = store.getResumableJobs();
  assert.equal(resumable.length, 1);
  assert.equal(resumable[0].jobId, 'job-shutdown-test-1');

  const afterDone = store.getJob('job-shutdown-done-2');
  assert.equal(afterDone.status, 'done');

  store.close();
});
