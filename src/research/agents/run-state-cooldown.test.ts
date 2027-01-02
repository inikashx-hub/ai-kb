import test from 'node:test';
import assert from 'node:assert/strict';
import {
  canTransitionRunState,
  computeCooldownDelayMs,
  extractRetryAfterMs,
  isRetryableJobError,
  planJobCooldownRetry,
  readJobCooldownMeta,
  selectRunnableQueueCandidates,
} from './run-state.js';

test('run-state allows running -> queued -> running transitions for cooldown retries', () => {
  assert.equal(canTransitionRunState('running', 'queued'), true);
  assert.equal(canTransitionRunState('queued', 'running'), true);
  assert.equal(canTransitionRunState('completed', 'queued'), false);
  assert.equal(canTransitionRunState('cancelled', 'queued'), false);
});

test('isRetryableJobError classifies transient 503/429/timeout vs permanent errors', () => {
  assert.equal(isRetryableJobError('Gemini (503): This model is currently experiencing high demand.'), true);
  assert.equal(isRetryableJobError({ status: 429, message: 'RESOURCE_EXHAUSTED' }), true);
  assert.equal(isRetryableJobError(new Error('Request timed out under high demand')), true);
  assert.equal(isRetryableJobError('Error in input stream'), true);

  assert.equal(isRetryableJobError({ status: 400, message: 'Invalid argument' }), false);
  assert.equal(isRetryableJobError({ status: 401, message: 'API key not valid' }), false);
  assert.equal(isRetryableJobError({ status: 403, message: 'Permission denied' }), false);
  assert.equal(isRetryableJobError('Cancelled by user'), false);
  assert.equal(isRetryableJobError('No Gemini API keys configured.'), false);
});

test('extractRetryAfterMs and computeCooldownDelayMs honor backoff, jitter, caps, and Retry-After', () => {
  assert.equal(extractRetryAfterMs({ retryAfter: 45 }), 45_000);
  assert.equal(extractRetryAfterMs({ retryAfterMs: 12_345 }), 12_345);
  assert.equal(extractRetryAfterMs('Rate limit exceeded. Retry in 2m.'), 120_000);
  assert.equal(extractRetryAfterMs('Please retry after 18s'), 18_000);

  const d1 = computeCooldownDelayMs(1, '503 high demand', { baseMs: 15_000, maxMs: 300_000, jitterFn: () => 0.5 });
  const d2 = computeCooldownDelayMs(2, '503 high demand', { baseMs: 15_000, maxMs: 300_000, jitterFn: () => 0.5 });
  const d6 = computeCooldownDelayMs(6, '503 high demand', { baseMs: 15_000, maxMs: 300_000, jitterFn: () => 1 });
  assert.equal(d1, 15_000);
  assert.equal(d2, 30_000);
  assert.equal(d6, 300_000);

  const dHint = computeCooldownDelayMs(1, '429 retry after 90s', { baseMs: 15_000, maxMs: 300_000, jitterFn: () => 0.5 });
  assert.equal(dHint, 90_000);
});

test('planJobCooldownRetry schedules transient retries until exhausted or cancelled', () => {
  const nowMs = 1_700_000_000_000;
  const retry1 = planJobCooldownRetry({
    errMsg: 'Gemini (503): high demand',
    retryCount: 0,
    maxRetries: 3,
    nowMs,
    baseMs: 15_000,
    jitterFn: () => 0.5,
  });
  assert.equal(retry1.shouldRetry, true);
  assert.equal(retry1.nextRetryCount, 1);
  assert.equal(retry1.delayMs, 15_000);
  assert.equal(retry1.nextRetryAtMs, nowMs + 15_000);

  const exhausted = planJobCooldownRetry({
    errMsg: 'Gemini (503): high demand',
    retryCount: 3,
    maxRetries: 3,
    nowMs,
  });
  assert.equal(exhausted.shouldRetry, false);
  assert.equal(exhausted.reason, 'max_retries_exhausted');

  const cancelled = planJobCooldownRetry({
    errMsg: 'Gemini (503): high demand',
    retryCount: 0,
    maxRetries: 3,
    nowMs,
    cancelled: true,
  });
  assert.equal(cancelled.shouldRetry, false);
  assert.equal(cancelled.reason, 'cancelled');

  const nonRetry = planJobCooldownRetry({
    err: { status: 400, message: 'Bad request' },
    retryCount: 0,
    maxRetries: 3,
    nowMs,
  });
  assert.equal(nonRetry.shouldRetry, false);
  assert.equal(nonRetry.reason, 'non_retryable');
});

test('selectRunnableQueueCandidates skips cooling-down runs and reports nextCooldownWakeAtMs', () => {
  const nowMs = 1_700_000_000_000;
  const runs = [
    {
      runId: 'run-cool',
      status: 'queued',
      queueSeq: 1,
      checkpoint: {
        cooldown: {
          retryCount: 1,
          maxRetries: 6,
          nextRetryAtMs: nowMs + 20_000,
          lastError: '503 high demand',
        },
      },
    },
    {
      runId: 'run-ready',
      status: 'queued',
      queueSeq: 2,
      checkpoint: null,
    },
  ];

  const firstPass = selectRunnableQueueCandidates(runs, { maxConcurrent: 1, nowMs });
  assert.deepEqual(
    firstPass.selected.map((r) => r.runId),
    ['run-ready']
  );
  assert.equal(firstPass.nextCooldownWakeAtMs, nowMs + 20_000);
  assert.equal(readJobCooldownMeta(runs[0].checkpoint)?.retryCount, 1);

  const afterCooldown = selectRunnableQueueCandidates(runs, { maxConcurrent: 1, nowMs: nowMs + 20_000 });
  assert.deepEqual(
    afterCooldown.selected.map((r) => r.runId),
    ['run-cool']
  );
  assert.equal(afterCooldown.nextCooldownWakeAtMs, 0);
});
