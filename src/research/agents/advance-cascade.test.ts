import test from 'node:test';
import assert from 'node:assert/strict';
import {
  advanceCascadeOnFailure,
  buildTextModelAttemptSequence,
  createCooldownTracker,
} from './gemini-cascade';

test('primary 503 and timeout bail out to fallback on first failure and cool down primary', () => {
  let fakeNow = 1_000_000;
  const tracker = createCooldownTracker({ nowFn: () => fakeNow });
  const keys = ['K1', 'K2', 'K3'];
  const attempts = buildTextModelAttemptSequence({
    keys,
    primaryModel: 'gemini-helium',
    fallbackModels: ['gemini-3.5-flash-lite'],
  });
  const disabled = new Set<number>();

  // 503 on key 0 of primary skips keys 1 and 2 and jumps straight to fallback
  const nextAfter503 = advanceCascadeOnFailure({
    attempts,
    currentPos: 0,
    err: { status: 503, message: 'UNAVAILABLE' },
    tracker,
    requestDisabledKeys: disabled,
    primaryOverloadCooldownTtlMs: 45_000,
  });
  assert.equal(attempts[nextAfter503]?.model, 'gemini-3.5-flash-lite');
  assert.equal(tracker.getSkippedModels().has('gemini-helium'), true);

  // Next request skips primary immediately while cooldown is active
  const nextTurn = buildTextModelAttemptSequence({
    keys,
    primaryModel: 'gemini-helium',
    fallbackModels: ['gemini-3.5-flash-lite'],
    skippedModels: tracker.getSkippedModels(),
  });
  assert.equal(nextTurn[0]?.model, 'gemini-3.5-flash-lite');

  // After 45s TTL expires, primary is re-enabled
  fakeNow += 46_000;
  assert.equal(tracker.getSkippedModels().has('gemini-helium'), false);

  // Timeout behaves identically
  const timeoutErr = Object.assign(new Error('timed out'), { name: 'TimeoutError', status: 504 });
  const nextAfterTimeout = advanceCascadeOnFailure({
    attempts,
    currentPos: 0,
    err: timeoutErr,
    tracker,
    requestDisabledKeys: new Set<number>(),
    primaryOverloadCooldownTtlMs: 45_000,
  });
  assert.equal(attempts[nextAfterTimeout]?.model, 'gemini-3.5-flash-lite');
  assert.equal(tracker.getSkippedModels().has('gemini-helium'), true);
});

test('primary 429 and 403 still rotate across keys 1..N on the same model', () => {
  const tracker = createCooldownTracker();
  const attempts = buildTextModelAttemptSequence({
    keys: ['K1', 'K2'],
    primaryModel: 'gemini-helium',
    fallbackModels: ['gemini-3.5-flash-lite'],
  });
  const disabled = new Set<number>();

  const nextAfter429 = advanceCascadeOnFailure({
    attempts,
    currentPos: 0,
    err: { status: 429, message: 'RESOURCE_EXHAUSTED' },
    tracker,
    requestDisabledKeys: disabled,
  });
  assert.equal(nextAfter429, 1);
  assert.equal(attempts[nextAfter429]?.model, 'gemini-helium');
  assert.equal(tracker.getSkippedModels().has('gemini-helium'), false);
  assert.equal(tracker.getCooldownPairs().has('gemini-helium:0'), true);

  const disabledAuth = new Set<number>();
  const nextAfter403 = advanceCascadeOnFailure({
    attempts,
    currentPos: 0,
    err: { status: 403, message: 'PERMISSION_DENIED' },
    tracker,
    requestDisabledKeys: disabledAuth,
  });
  assert.equal(nextAfter403, 1);
  assert.equal(disabledAuth.has(0), true);
  assert.equal(tracker.getDisabledKeySet().has(0), true);
});

test('primary overload still tries remaining primary keys when no fallback model exists', () => {
  const tracker = createCooldownTracker();
  const attempts = buildTextModelAttemptSequence({
    keys: ['K1', 'K2'],
    primaryModel: 'gemini-helium',
    fallbackModels: [],
  });

  const nextPos = advanceCascadeOnFailure({
    attempts,
    currentPos: 0,
    err: { status: 503, message: 'UNAVAILABLE' },
    tracker,
    requestDisabledKeys: new Set<number>(),
  });
  assert.equal(nextPos, 1);
  assert.equal(attempts[nextPos]?.model, 'gemini-helium');
  assert.equal(tracker.getSkippedModels().has('gemini-helium'), false);
});

test('non-retryable 400 terminates cascade cleanly', () => {
  const tracker = createCooldownTracker();
  const attempts = buildTextModelAttemptSequence({
    keys: ['K1', 'K2'],
    primaryModel: 'gemini-helium',
    fallbackModels: ['gemini-3.5-flash-lite'],
  });

  const nextPos = advanceCascadeOnFailure({
    attempts,
    currentPos: 0,
    err: { status: 400, message: 'Invalid contents schema' },
    tracker,
    requestDisabledKeys: new Set<number>(),
  });
  assert.equal(nextPos, -1);
});
