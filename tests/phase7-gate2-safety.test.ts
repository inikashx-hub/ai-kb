/**
 * Phase 7 Gate-2 Deterministic Single-User Safety & Contract Regression Tests.
 * Covers all 6 canonical Gate-1 bug IDs from immutable benchmarks/phase7-gate1-report.json:
 *   P2-RS-01, P1-GC-01, P1-PE-01, P2-PE-02, P2-CR-01, P2-SH-01
 */
import test from 'node:test';
import assert from 'node:assert/strict';

import { isRunStaleHeartbeat } from '../src/research/agents/run-state';
import {
  resolveThinkingPolicyForModel,
  selectDeterministicModelCascade,
} from '../src/research/agents/gemini-cascade';
import {
  invokeExternalProvider,
  validateExternalBaseUrl,
} from '../src/research/agents/provider-escalation';
import { cosineSimilarity } from '../src/research/agents/cascade-routers';
import { repairToolArgumentsFromSchema } from '../src/research/agents/self-healing';

test('P2-RS-01: isRunStaleHeartbeat falls back to Date.now() when nowMs is NaN', () => {
  const oldBeat = Date.now() - 120_000;
  assert.equal(isRunStaleHeartbeat({ status: 'running', heartbeatMs: oldBeat }, { nowMs: NaN }), true);
  const freshBeat = Date.now() - 5_000;
  assert.equal(isRunStaleHeartbeat({ status: 'running', heartbeatMs: freshBeat }, { nowMs: NaN }), false);
});

test('P1-GC-01: resolveThinkingPolicyForModel handles Gemini 4 minimal and xhigh matrix', () => {
  assert.equal(resolveThinkingPolicyForModel('minimal', 'gemini-4-hydrogen').effectiveLevel, 'LOW');
  assert.equal(resolveThinkingPolicyForModel('minimal', 'gemini-4-neon').effectiveLevel, 'LOW');
  assert.equal(resolveThinkingPolicyForModel('minimal', 'gemini-4-argon').effectiveLevel, 'LOW');
  assert.equal(resolveThinkingPolicyForModel('minimal', 'gemini-4-carbon').effectiveLevel, 'LOW');
  assert.equal(resolveThinkingPolicyForModel('minimal', 'gemini-3.5-flash-lite').effectiveLevel, 'MINIMAL');
  assert.equal(resolveThinkingPolicyForModel('xhigh', 'gemini-4-hydrogen').effectiveLevel, 'XHIGH');
  assert.equal(resolveThinkingPolicyForModel('xhigh', 'gemini-4-neon').effectiveLevel, 'XHIGH');
  assert.equal(resolveThinkingPolicyForModel('xhigh', 'gemini-helium').effectiveLevel, 'XHIGH');
  assert.equal(resolveThinkingPolicyForModel('xhigh', 'gemini-4-argon').effectiveLevel, 'HIGH');
  assert.equal(resolveThinkingPolicyForModel('xhigh', 'gemini-4-carbon').effectiveLevel, 'HIGH');
  // Legacy GC-03 generator skippedModels stays fixed
  const gen = (function* () { yield 'gemini-4-hydrogen'; })();
  assert.notEqual(selectDeterministicModelCascade({ skippedModels: gen }).selectedModel, 'gemini-4-hydrogen');
});

test('P1-PE-01: validateExternalBaseUrl blocks trailing-dot localhost and private hosts via shared primitive', () => {
  const fallback = 'https://api.openai.com';
  assert.equal(validateExternalBaseUrl('http://localhost.:8080', fallback), fallback);
  assert.equal(validateExternalBaseUrl('https://metadata.google.internal./compute', fallback), fallback);
  assert.equal(validateExternalBaseUrl('http://169.254.169.254/latest', fallback), fallback);
  assert.equal(validateExternalBaseUrl('https://gateway.example.com/v1/', fallback), 'https://gateway.example.com/v1');
});

test('P2-PE-02: invokeExternalProvider enforces fallback hard timeout when opts.signal is omitted', async () => {
  let receivedSignal: AbortSignal | undefined;
  await assert.rejects(
    () =>
      invokeExternalProvider({
        provider: 'openai',
        model: 'gpt-5',
        apiKey: 'test-key-only',
        timeoutMs: 30,
        fetchFn: (async (_url: RequestInfo | URL, init?: RequestInit) => {
          receivedSignal = init?.signal ?? undefined;
          return new Promise<Response>((_resolve, reject) => {
            init?.signal?.addEventListener('abort', () => reject(new Error('ABORTED_BY_FALLBACK_TIMEOUT')));
          });
        }) as typeof fetch,
      }),
    /ABORTED_BY_FALLBACK_TIMEOUT/
  );
  assert.ok(receivedSignal, 'expected fallback AbortSignal to be passed to fetch');
});

test('P2-CR-01: cosineSimilarity normalizes by L2 norms and rejects NaN/mismatched vectors', () => {
  assert.equal(cosineSimilarity([NaN, 1], [1, 1]), 0);
  assert.equal(cosineSimilarity([1, 0], [1, 0, 0]), 0);
  assert.equal(cosineSimilarity([0, 0], [0, 0]), 0);
  assert.ok(Math.abs(cosineSimilarity([0.5, 0], [0.5, 0]) - 1) < 1e-5);
  assert.ok(Math.abs(cosineSimilarity([3, 4], [-3, -4]) + 1) < 1e-5);
  assert.ok(Math.abs(cosineSimilarity([1, 0], [0, 1])) < 1e-5);
});

test('P2-SH-01: repairToolArgumentsFromSchema rejects non-object array/primitive tool args', () => {
  const schema = { type: 'object', properties: { q: { type: 'string' } } };
  const arr = repairToolArgumentsFromSchema({ toolName: 't', args: ['a', 'b'], schema });
  assert.equal(arr.valid, false);
  assert.equal(arr.repaired, false);
  assert.ok(arr.invalidFields.includes('$root'));

  const num = repairToolArgumentsFromSchema({ toolName: 't', args: 42, schema });
  assert.equal(num.valid, false);
  assert.equal(num.repaired, false);
  assert.ok(num.invalidFields.includes('$root'));

  const ok = repairToolArgumentsFromSchema({ toolName: 't', args: { q: 'rbi' }, schema });
  assert.equal(ok.valid, true);
});
