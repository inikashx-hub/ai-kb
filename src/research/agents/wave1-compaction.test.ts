import test from 'node:test';
import assert from 'node:assert/strict';
import {
  applyKnowledgeTriageToTurns,
  applyRollingCompaction,
  buildDeterministicFallbackSummary,
  buildOutcomeErrorSignature,
  buildToolCallSignature,
  classifyKnowledgeTriageTier,
  compactLoopContents,
  compressToolOutputsToPlaceholdersSync,
  computeToolOutcomeEvidenceFingerprint,
  createGroundedProgressTracker,
  createLowGainStopTracker,
  createRepeatCallDetector,
  createSharedRunStepBudget,
  createTerminationLagGuard,
  detectCallCycle,
  detectVerificationPass,
  decomposeEvidenceToRecord,
  extractJsonPathValue,
  filterLinesByPattern,
  normalizeLoopGuardState,
  renderDtocCompactionManifest,
  resolveDtocRestoration,
  shouldCompactLoopHistory,
  sliceLinesWithRange,
  stableJsonArgs,
  withSynthesisStopNote,
} from './agent-loop-compaction.js';
import { buildLoopCheckpoint } from './agent-loop.js';
import {
  evaluateManifestChanged,
  mergeWorkspaceStateEpoch,
  runManagedToolLoop,
} from './managed-agent-harness.js';

test('agent-loop-compaction: DTOC placeholder compression, jsonPath/line/pattern slicing, and restoration', async () => {
  const bigJson = JSON.stringify({
    items: Array.from({ length: 80 }, (_, i) => ({
      id: `item-${i}`,
      title: `RBI circular ${i}`,
      body: `Detailed banking policy rule number ${i} covering CRR and SLR requirements.`,
    })),
  });

  const loopContents = [
    { role: 'user', parts: [{ text: 'Search RBI rules' }] },
    { role: 'model', parts: [{ functionCall: { name: 'search_kb_hybrid', args: { query: 'rbi' } } }] },
    { role: 'user', parts: [{ functionResponse: { name: 'search_kb_hybrid', response: { payload: bigJson } } }] },
  ];

  const compressed = compressToolOutputsToPlaceholdersSync(loopContents, {
    thresholdBytes: 1200,
    runId: 'run-w1',
    workspaceId: 'ws-w1',
  });
  assert.ok(compressed.offloadedCount >= 1);
  assert.ok(compressed.placeholderIds.length >= 1);
  const manifest = renderDtocCompactionManifest(compressed.dtocState);
  assert.match(manifest, /dtoc_/);

  // Pure slice/filter/jsonPath helpers
  assert.equal(extractJsonPathValue({ a: { b: [10, 20] } }, 'a.b[1]').value, 20);
  assert.equal(extractJsonPathValue('{invalid', 'a').ok, false);
  const linesText = 'alpha\nbeta ratio\ngamma\ndelta ratio\nepsilon';
  assert.match(sliceLinesWithRange(linesText, 2, 3).content, /beta ratio/);
  assert.match(filterLinesByPattern(linesText, 'ratio').content, /delta ratio/);

  // Restoration via mock artifact fetch
  const firstId = compressed.placeholderIds[0];
  const restored = await resolveDtocRestoration({
    dtocState: compressed.dtocState,
    args: { placeholderId: firstId, pattern: 'circular 12' },
    fetchArtifactFn: async () => ({ ok: true, content: bigJson }),
    runId: 'run-w1',
    currentRound: 2,
  });
  assert.equal(restored.ok, true);
  assert.match(String(restored.content || restored.text || ''), /circular 12/);
});

test('agent-loop-compaction: repeat detector, history compaction trigger, knowledge triage, and rolling summary', () => {
  assert.equal(stableJsonArgs({ b: 2, a: 1 }), stableJsonArgs({ a: 1, b: 2 }));
  assert.equal(buildToolCallSignature('grep', { q: 'x', f: 1 }), buildToolCallSignature('grep', { f: 1, q: 'x' }));

  const detector = createRepeatCallDetector({ windowRounds: 3, threshold: 3 });
  assert.equal(detector.checkAndRecord([{ name: 'search_kb_hybrid', args: { q: 'crr' } }], 1).repeated, false);
  assert.equal(detector.checkAndRecord([{ name: 'search_kb_hybrid', args: { q: 'crr' } }], 2).repeated, false);
  const third = detector.checkAndRecord([{ name: 'search_kb_hybrid', args: { q: 'crr' } }], 3);
  assert.equal(third.repeated, true);

  const manyTurns = Array.from({ length: 34 }, (_, i) => ({
    role: i % 2 === 0 ? 'user' : 'model',
    parts: [{ text: `Turn ${i}: ` + 'x'.repeat(200) }],
  }));
  const check = shouldCompactLoopHistory(manyTurns, { turnThreshold: 20, byteThreshold: 999_999 });
  assert.equal(check.shouldCompact, true);

  const trimmed = compactLoopContents(manyTurns, 12);
  assert.ok(trimmed.length <= 12);

  // Knowledge triage classification & evidence decomposition
  const tier = classifyKnowledgeTriageTier({
    role: 'user',
    parts: [{ functionResponse: { name: 'search_kb_hybrid', response: { error: 'timeout' } } }],
  });
  assert.ok(typeof tier.tier === 'string');

  const ev = decomposeEvidenceToRecord(
    { role: 'user', parts: [{ functionResponse: { name: 'read_pack_section', response: { text: 'CRR is 4.5%.' } } }] },
    { turnIdx: 1 }
  );
  assert.ok(ev);

  const triaged = applyKnowledgeTriageToTurns(manyTurns.slice(0, 6), { runId: 'run-triage' });
  assert.ok(Array.isArray(triaged.classifications));

  const fallback = buildDeterministicFallbackSummary({
    droppedTurns: manyTurns.slice(0, 10),
    previousSummary: 'Earlier summary',
  });
  assert.match(fallback, /Earlier summary/);

  const compacted = applyRollingCompaction({
    contents: manyTurns,
    previousSummary: '',
    summaryText: 'Condensed turns 0-23.',
    keepRecentTurns: 8,
  });
  assert.ok(compacted.contents.length <= 10);
  assert.match(compacted.compactionSummary, /Condensed turns/);
});

test('agent-loop-compaction: period-2/3 cycle detection and outcome error stagnation (arXiv:2511.10650)', () => {
  // Period-2 alternating cycle: A -> B -> A -> B
  const p2 = createRepeatCallDetector({ windowRounds: 3, threshold: 3 });
  assert.equal(p2.checkAndRecord([{ name: 'code_grep', args: { q: 'foo' } }]).repeated, false);
  assert.equal(p2.checkAndRecord([{ name: 'code_read_file', args: { path: 'a.ts' } }]).repeated, false);
  assert.equal(p2.checkAndRecord([{ name: 'code_grep', args: { q: 'foo' } }]).repeated, false);
  const p2Hit = p2.checkAndRecord([{ name: 'code_read_file', args: { path: 'a.ts' } }]);
  assert.equal(p2Hit.repeated, true);
  assert.equal(p2Hit.reason, 'cycle_detected');
  assert.equal(p2Hit.cyclePeriod, 2);
  assert.equal(p2.getHistory().length, 3); // checkpoint shape stays bounded to windowRounds

  // Period-3 cycle: A -> B -> C -> A -> B -> C
  const p3 = createRepeatCallDetector({ windowRounds: 3, threshold: 3 });
  for (const call of [
    { name: 't1', args: { i: 1 } },
    { name: 't2', args: { i: 2 } },
    { name: 't3', args: { i: 3 } },
    { name: 't1', args: { i: 1 } },
    { name: 't2', args: { i: 2 } },
  ]) {
    assert.equal(p3.checkAndRecord([call]).repeated, false);
  }
  const p3Hit = p3.checkAndRecord([{ name: 't3', args: { i: 3 } }]);
  assert.equal(p3Hit.repeated, true);
  assert.equal(p3Hit.reason, 'cycle_detected');
  assert.equal(p3Hit.cyclePeriod, 3);

  // Non-cyclic sequence must not flag
  assert.equal(
    detectCallCycle(
      [['a:1'], ['b:2'], ['c:3']],
      ['d:4']
    ).cycled,
    false
  );

  // Error signature normalization collapses volatile tokens and ignores success
  assert.equal(buildOutcomeErrorSignature('code_exec', { ok: true, stdout: 'ok' }), '');
  const sig1 = buildOutcomeErrorSignature('code_exec', { ok: false, error: 'ENOENT at 2026-12-21T08:00:01Z line 12:4 addr 0xdeadbeef' });
  const sig2 = buildOutcomeErrorSignature('code_exec', { ok: false, error: 'ENOENT at 2026-12-21T09:15:33Z line 99:1 addr 0x1234abcd' });
  assert.ok(sig1.length > 0);
  assert.equal(sig1, sig2);

  // Error stagnation across tweaked arguments triggers on next call to same tool, not different tool
  const stag = createRepeatCallDetector({ windowRounds: 3, threshold: 3, errorStagnationThreshold: 3 });
  for (let i = 0; i < 3; i++) {
    const call = { name: 'code_exec', args: { cmd: `run-${i}` } };
    assert.equal(stag.checkAndRecord([call]).repeated, false);
    stag.recordOutcome([call], [{ functionResponse: { name: 'code_exec', response: { result: { ok: false, error: `Permission denied id=${i}` } } } }]);
  }
  // Switching to a different tool is allowed
  assert.equal(stag.checkAndRecord([{ name: 'code_read_file', args: { path: 'x.ts' } }]).repeated, false);
  // Retrying the stagnant tool with yet another tweaked arg is stopped
  const stagHit = stag.checkAndRecord([{ name: 'code_exec', args: { cmd: 'run-final' } }]);
  assert.equal(stagHit.repeated, true);
  assert.equal(stagHit.reason, 'error_stagnation');
  assert.equal(stagHit.toolName, 'code_exec');

  // A healthy outcome resets the error stagnation streak
  stag.recordOutcome(
    [{ name: 'code_exec', args: { cmd: 'ok' } }],
    [{ functionResponse: { name: 'code_exec', response: { result: { ok: true, stdout: 'pass' } } } }]
  );
  assert.equal(stag.checkAndRecord([{ name: 'code_exec', args: { cmd: 'run-after-reset' } }]).repeated, false);
});

test('low-gain early stopping and explicit final-round synthesis handoff (arXiv:2609.33315 & arXiv:2606.27009)', async () => {
  // Fingerprint normalizes timestamps & whitespace but separates distinct payloads
  const fp1 = computeToolOutcomeEvidenceFingerprint('search_kb', { text: 'CRR is 4.5%', ts: '2026-12-21T08:00:00Z' });
  const fp2 = computeToolOutcomeEvidenceFingerprint('search_kb', { text: 'CRR   is   4.5%', ts: '2026-12-21T09:30:12Z' });
  const fp3 = computeToolOutcomeEvidenceFingerprint('search_kb', { text: 'SLR is 18%', ts: '2026-12-21T09:30:12Z' });
  assert.equal(fp1, fp2);
  assert.notEqual(fp1, fp3);

  // Low-gain tracker resets on new evidence or state mutation and stops at patience=2
  const tracker = createLowGainStopTracker({ patienceRounds: 2 });
  const respPart = (text: string) => [{ functionResponse: { name: 'search_kb', response: { result: { text } } } }];
  assert.equal(tracker.recordRound({ calls: [{ name: 'search_kb', args: { q: '1' } }], responseParts: respPart('fact A') }).shouldStop, false);
  assert.equal(tracker.recordRound({ calls: [{ name: 'search_kb', args: { q: '2' } }], responseParts: respPart('fact A') }).streak, 1);
  // New evidence resets streak
  assert.equal(tracker.recordRound({ calls: [{ name: 'search_kb', args: { q: '3' } }], responseParts: respPart('fact B') }).streak, 0);
  // State mutation resets streak
  assert.equal(tracker.recordRound({ calls: [{ name: 'search_kb', args: { q: '4' } }], responseParts: respPart('fact A') }).streak, 1);
  assert.equal(tracker.recordRound({ calls: [{ name: 'code_edit_file', args: { path: 'x.ts' } }], responseParts: respPart('ok'), stateMutated: true }).streak, 0);
  // Two consecutive zero-gain rounds trigger stop
  assert.equal(tracker.recordRound({ calls: [{ name: 'search_kb', args: { q: '5' } }], responseParts: respPart('fact A') }).shouldStop, false);
  const stop = tracker.recordRound({ calls: [{ name: 'search_kb', args: { q: '6' } }], responseParts: respPart('fact B') });
  assert.equal(stop.shouldStop, true);
  assert.equal(stop.reason, 'low_gain_plateau');

  // withSynthesisStopNote preserves role alternation without mutating input
  const baseContents = [{ role: 'user', parts: [{ text: 'hello' }] }];
  const noted = withSynthesisStopNote(baseContents, 'Stop now.');
  assert.equal(baseContents[0].parts.length, 1);
  assert.equal(noted.length, 1);
  assert.equal(noted[0].parts.length, 2);
  assert.match(noted[0].parts[1].text, /Loop Control: Stop now\./);

  // End-to-end: low_gain_plateau breaks early into streamFinalAnswer with synthesis note
  let genCount = 0;
  let synthNoteSeen = '';
  const lowGainLoop = await runManagedToolLoop({
    keys: ['test-key'],
    maxRounds: 8,
    lowGainPatienceRounds: 2,
    contents: [{ role: 'user', parts: [{ text: 'Find CRR' }] }],
    generateRound: async () => {
      genCount += 1;
      const fc = { name: 'search_kb', args: { q: `variant-${genCount}` } };
      return { functionCalls: [fc], text: '', content: { role: 'model', parts: [{ functionCall: fc }] } };
    },
    executeCallBatch: async ({ calls }: any) => ({
      paused: false,
      responseParts: calls.map((c: any) => ({
        functionResponse: { name: c.name, response: { result: { ok: true, text: 'same constant fact' } } },
      })),
    }),
    streamFinalAnswer: async ({ contents }: any) => {
      synthNoteSeen = JSON.stringify(contents[contents.length - 1]);
      return 'Final grounded summary';
    },
  });
  assert.equal(lowGainLoop.earlyStopReason, 'low_gain_plateau');
  assert.equal(genCount, 3); // Round 1: new fact, Round 2: no gain (1), Round 3: no gain (2 -> stop)
  assert.match(synthNoteSeen, /no new evidence/i);

  // End-to-end: hitting maxRounds with pending tool calls attaches explicit synthesis handoff note
  let maxRoundNoteSeen = '';
  const maxLoop = await runManagedToolLoop({
    keys: ['test-key'],
    maxRounds: 2,
    enableLowGainStopping: false,
    contents: [{ role: 'user', parts: [{ text: 'Do work' }] }],
    generateRound: async ({ round }: any) => {
      const fc = { name: 'search_kb', args: { step: round } };
      return { functionCalls: [fc], text: '', content: { role: 'model', parts: [{ functionCall: fc }] } };
    },
    executeCallBatch: async ({ calls }: any) => ({
      paused: false,
      responseParts: calls.map((c: any) => ({
        functionResponse: { name: c.name, response: { result: { ok: true, step: c.args.step } } },
      })),
    }),
    streamFinalAnswer: async ({ contents }: any) => {
      maxRoundNoteSeen = JSON.stringify(contents[contents.length - 1]);
      return 'Budget summary';
    },
  });
  assert.equal(maxLoop.earlyStopReason, 'max_rounds_reached');
  assert.match(maxRoundNoteSeen, /maximum step budget/i);
  assert.match(maxRoundNoteSeen, /search_kb/);
});

test('termination-lag guard: externally grounded verification pass, clean rope snapshot, and one-shot nudge (arXiv:2611.14960)', async () => {
  // Classification across coding verification tools
  assert.equal(detectVerificationPass('code_verify_patch', {}, { ok: true, passed: true }).passed, true);
  assert.equal(detectVerificationPass('code_verify_patch', {}, { ok: true, passed: false }).passed, false);
  assert.equal(detectVerificationPass('code_diagnostics', {}, { ok: true, errorCount: 0 }).passed, true);
  assert.equal(detectVerificationPass('code_diagnostics', {}, { ok: true, errorCount: 2 }).passed, false);
  assert.equal(detectVerificationPass('code_exec', { command: 'npm test' }, { ok: true, exitCode: 0 }).passed, true);
  assert.equal(detectVerificationPass('code_exec', { command: 'npm test' }, { ok: true, exitCode: 1 }).passed, false);
  assert.equal(detectVerificationPass('code_read_file', { path: 'a.ts' }, { ok: true }).isVerification, false);

  // State machine: pass -> one-shot nudge -> re-verify (no repeat nudge) -> edit (dirty) -> fail (reset)
  const guard = createTerminationLagGuard();
  const part = (name: string, result: any) => [{ functionResponse: { name, response: { result } } }];
  const pass1 = guard.recordRound({
    round: 2,
    calls: [{ name: 'code_diagnostics', args: {} }],
    responseParts: part('code_diagnostics', { ok: true, errorCount: 0 }),
    ropeRootHash: 'rope-clean-1',
  });
  assert.equal(pass1.shouldNudge, true);
  assert.equal(guard.getState().lastPassRopeRoot, 'rope-clean-1');
  assert.equal(guard.getState().dirtySincePass, false);

  // Re-running verification on unchanged state does not repeat the nudge
  const pass2 = guard.recordRound({
    round: 3,
    calls: [{ name: 'code_diagnostics', args: {} }],
    responseParts: part('code_diagnostics', { ok: true, errorCount: 0 }),
    ropeRootHash: 'rope-clean-2',
  });
  assert.equal(pass2.shouldNudge, false);

  // New mutation marks dirty and resets nudge flag
  guard.recordRound({
    round: 4,
    calls: [{ name: 'code_edit_file', args: { path: 'a.ts' } }],
    responseParts: part('code_edit_file', { ok: true }),
    stateMutated: true,
    ropeRootHash: 'rope-dirty-1',
  });
  assert.equal(guard.getState().dirtySincePass, true);
  assert.equal(guard.getState().lastPassRopeRoot, 'rope-clean-2'); // preserves last clean passing snapshot!

  // Failed verification clears passing state
  guard.recordRound({
    round: 5,
    calls: [{ name: 'code_exec', args: { command: 'npm test' } }],
    responseParts: part('code_exec', { ok: false, exitCode: 1 }),
    ropeRootHash: 'rope-fail-1',
  });
  assert.equal(guard.getState().hasPassedVerification, false);

  // End-to-end inside runManagedToolLoop: emits one-shot nudge after passing check & preserves lastPassingVerification
  let roundSeen = 0;
  let round2SawNudge = false;
  let round3SawNudge = false;
  const res = await runManagedToolLoop({
    keys: ['test-key'],
    maxRounds: 6,
    contents: [{ role: 'user', parts: [{ text: 'Fix bug and verify' }] }],
    generateRound: async ({ contents }: any) => {
      roundSeen += 1;
      const tail = JSON.stringify(contents[contents.length - 1] || {});
      if (roundSeen === 1) {
        const fc = { name: 'code_diagnostics', args: {} };
        return { functionCalls: [fc], text: '', content: { role: 'model', parts: [{ functionCall: fc }] } };
      }
      if (roundSeen === 2) {
        round2SawNudge = /Verification passed \(code_diagnostics\)/i.test(tail);
        const fc = { name: 'code_read_file', args: { path: 'README.md' } };
        return { functionCalls: [fc], text: '', content: { role: 'model', parts: [{ functionCall: fc }] } };
      }
      round3SawNudge = /Verification passed \(code_diagnostics\)/i.test(tail);
      return { functionCalls: [], text: 'All done.' };
    },
    executeCallBatch: async ({ calls }: any) => ({
      paused: false,
      responseParts: calls.map((c: any) => ({
        functionResponse: {
          name: c.name,
          response: { result: c.name === 'code_diagnostics' ? { ok: true, errorCount: 0 } : { ok: true, content: 'hi' } },
        },
      })),
    }),
  });
  assert.equal(round2SawNudge, true);
  assert.equal(round3SawNudge, false); // strictly one-shot, never leaked into contentsSeq
  assert.equal(res.lastPassingVerification?.hasPassedVerification, true);
  assert.equal(res.lastPassingVerification?.lastPassLabel, 'code_diagnostics');
  assert.ok(Boolean(res.lastPassingVerification?.lastPassRopeRoot));
});

test('loop-guard one-shot rollback-and-retry rescues recoverable loops and still hard-stops persistent loops (arXiv:2608.02464)', async () => {
  // 1) Rescued run: triggers repeat on round 3, receives rollback + recovery note, then finishes cleanly
  let callIdx = 0;
  let sawRecoveryNote = false;
  let round4ContentsLen = 0;
  const rescued = await runManagedToolLoop({
    keys: ['test-key'],
    maxRounds: 8,
    enableLowGainStopping: false,
    enableSpeculativeCache: false,
    contents: [{ role: 'user', parts: [{ text: 'Check status' }] }],
    generateRound: async ({ contents }: any) => {
      callIdx += 1;
      const tail = JSON.stringify(contents[contents.length - 1] || {});
      if (callIdx <= 3) {
        const fc = { name: 'search_kb', args: { q: 'stuck' } };
        return { functionCalls: [fc], text: '', content: { role: 'model', parts: [{ functionCall: fc }] } };
      }
      sawRecoveryNote = /Recovery pivot \(1\/1\)/i.test(tail);
      round4ContentsLen = contents.length;
      return { functionCalls: [], text: 'Recovered with final answer.' };
    },
    executeCallBatch: async ({ calls }: any) => ({
      paused: false,
      responseParts: calls.map((c: any) => ({
        functionResponse: { name: c.name, response: { result: { ok: true, text: `obs-${callIdx}` } } },
      })),
    }),
  });
  assert.equal(rescued.completed, true);
  assert.equal(rescued.loopStopped, undefined);
  assert.equal(rescued.loopRecoveryAttempted, true);
  assert.equal(sawRecoveryNote, true);
  assert.equal(round4ContentsLen, 5); // rolled back cleanly to last novel snapshot (initial + 2 completed rounds)

  // 2) Persistent loop: ignores recovery note and repeats again -> hard stops
  let stopCalled = 0;
  const hardStopped = await runManagedToolLoop({
    keys: ['test-key'],
    maxRounds: 8,
    enableLowGainStopping: false,
    contents: [{ role: 'user', parts: [{ text: 'Loop forever' }] }],
    generateRound: async () => {
      const fc = { name: 'search_kb', args: { q: 'same' } };
      return { functionCalls: [fc], text: '', content: { role: 'model', parts: [{ functionCall: fc }] } };
    },
    executeCallBatch: async ({ calls }: any) => ({
      paused: false,
      responseParts: calls.map((c: any) => ({
        functionResponse: { name: c.name, response: { result: { ok: true, text: 'same' } } },
      })),
    }),
    onLoopGuardStop: async () => {
      stopCalled += 1;
    },
  });
  assert.equal(hardStopped.loopStopped, true);
  assert.equal(hardStopped.loopRecoveryAttempted, true);
  assert.equal(stopCalled, 1);
});

test('externally grounded progress tracker rejects no-op writes and detects regressions (arXiv:2607.25152)', async () => {
  const gp = createGroundedProgressTracker();
  const part = (name: string, result: any) => [{ functionResponse: { name, response: { result } } }];

  // No-op write: tool claims ok:true, out-of-band manifestHash did NOT change
  const noop = gp.recordRound({
    manifestChanged: false,
    writeToolReportedOk: true,
    newEvidenceCount: 1,
    calls: [{ name: 'code_edit_file', args: { path: 'a.ts' } }],
    responseParts: part('code_edit_file', { ok: true }),
  });
  assert.equal(noop.isNoOpWrite, true);
  assert.equal(noop.realMutation, false);
  assert.equal(noop.progressed, false);

  // Real mutation counts as progress
  const real = gp.recordRound({
    manifestChanged: true,
    writeToolReportedOk: true,
    calls: [{ name: 'code_edit_file', args: { path: 'a.ts' } }],
    responseParts: part('code_edit_file', { ok: true }),
  });
  assert.equal(real.realMutation, true);
  assert.equal(real.progressed, true);

  // Baseline diagnostics (3 errors) -> improved (1 error) -> regressed (4 errors)
  gp.recordRound({
    calls: [{ name: 'code_diagnostics', args: {} }],
    responseParts: part('code_diagnostics', { ok: false, errorCount: 3 }),
  });
  const imp = gp.recordRound({
    calls: [{ name: 'code_diagnostics', args: {} }],
    responseParts: part('code_diagnostics', { ok: false, errorCount: 1 }),
  });
  assert.equal(imp.errorImproved, true);
  assert.equal(imp.progressed, true);

  const reg = gp.recordRound({
    calls: [{ name: 'code_diagnostics', args: {} }],
    responseParts: part('code_diagnostics', { ok: false, errorCount: 4 }),
  });
  assert.equal(reg.errorRegressed, true);
  assert.equal(reg.regressed, true);
  assert.equal(reg.progressed, false);

  // End-to-end: runManagedToolLoop trusts manifestHash over ok:true and exposes groundedProgress
  let turn = 0;
  const loopRes = await runManagedToolLoop({
    keys: ['test-key'],
    maxRounds: 5,
    enableLowGainStopping: false,
    enableSpeculativeCache: false,
    resolveWorkspaceStateEpoch: async () => ({ stateEpoch: 1, manifestHash: 'unchanged-hash' }),
    contents: [{ role: 'user', parts: [{ text: 'Try editing' }] }],
    generateRound: async () => {
      turn += 1;
      if (turn === 1) {
        const fc = { name: 'code_edit_file', args: { path: 'a.ts', newText: 'same' } };
        return { functionCalls: [fc], text: '', content: { role: 'model', parts: [{ functionCall: fc }] } };
      }
      return { functionCalls: [], text: 'Done.' };
    },
    executeCallBatch: async ({ calls }: any) => ({
      paused: false,
      responseParts: calls.map((c: any) => ({
        functionResponse: { name: c.name, response: { result: { ok: true } } },
      })),
    }),
  });
  assert.equal(loopRes.groundedProgress?.noOpWritesDetected, 1);
  assert.equal(loopRes.groundedProgress?.stagnationRounds, 1);
});

test('per-round harness deduplication skips redundant pre_round compaction, reuses tool layout, and resets on rollback (arXiv:2611.12122)', async () => {
  const compactStages: Array<{ stage: string; round: number }> = [];
  const seenToolRefs: any[] = [];
  let genCount = 0;

  const res = await runManagedToolLoop({
    keys: ['test-key'],
    maxRounds: 6,
    enableLowGainStopping: false,
    enableLoopGuardRecovery: true,
    enableSpeculativeCache: false,
    toolDeclarations: [
      { name: 'code_read_file', description: 'read', parameters: {} },
      { name: 'code_grep', description: 'grep', parameters: {} },
    ],
    contents: [{ role: 'user', parts: [{ text: 'Inspect files' }] }],
    beforeCompact: async ({ stage, round }: { stage: string; round: number }) => {
      compactStages.push({ stage, round });
      return { blocked: false };
    },
    generateRound: async ({ round, toolDeclarations }: any) => {
      genCount += 1;
      seenToolRefs.push(toolDeclarations);
      if (round === 0) {
        return {
          functionCalls: [{ name: 'code_grep', args: { q: 'alpha' } }],
          text: '',
          content: { role: 'model', parts: [{ functionCall: { name: 'code_grep', args: { q: 'alpha' } } }] },
        };
      }
      if (round === 1) {
        return {
          functionCalls: [{ name: 'code_read_file', args: { path: 'a.ts' } }],
          text: '',
          content: { role: 'model', parts: [{ functionCall: { name: 'code_read_file', args: { path: 'a.ts' } } }] },
        };
      }
      return { functionCalls: [], text: 'Done.' };
    },
    executeCallBatch: async ({ calls }: any) => ({
      paused: false,
      responseParts: calls.map((c: any) => ({
        functionResponse: { name: c.name, response: { result: { ok: true, id: genCount } } },
      })),
    }),
  });

  assert.equal(res.completed, true);
  // Expect pre_round (round 0), post_round (round 0), post_round (round 1) — NO redundant pre_round at round 1 or round 2!
  assert.deepEqual(compactStages, [
    { stage: 'pre_round', round: 0 },
    { stage: 'post_round', round: 0 },
    { stage: 'post_round', round: 1 },
  ]);
  // Same canonicalized tool declaration array reference reused across unchanged rounds
  assert.equal(seenToolRefs.length, 3);
  assert.equal(seenToolRefs[0], seenToolRefs[1]);
  assert.equal(seenToolRefs[1], seenToolRefs[2]);
});

test('cachedToolLayout invalidates when a declaration schema updates in place with the same name', async () => {
  const dynamicDecls: any[] = [
    {
      name: 'mcp_lookup',
      description: 'Lookup v1',
      parameters: { type: 'object', properties: { query: { type: 'string' } } },
    },
  ];
  const seenToolRefs: any[] = [];
  const seenProps: string[][] = [];

  const res = await runManagedToolLoop({
    keys: ['test-key'],
    maxRounds: 5,
    enableLowGainStopping: false,
    enableSpeculativeCache: false,
    toolDeclarations: dynamicDecls,
    resolveToolDeclarations: () => dynamicDecls,
    contents: [{ role: 'user', parts: [{ text: 'Call lookup tool' }] }],
    generateRound: async ({ round, toolDeclarations }: any) => {
      seenToolRefs.push(toolDeclarations);
      const mcp = toolDeclarations.find((d: any) => d?.name === 'mcp_lookup');
      seenProps.push(Object.keys(mcp?.parameters?.properties || {}).sort());
      if (round === 0 || round === 1) {
        const fc = { name: 'mcp_lookup', args: { query: `q-${round}` } };
        return { functionCalls: [fc], text: '', content: { role: 'model', parts: [{ functionCall: fc }] } };
      }
      return { functionCalls: [], text: 'Done.' };
    },
    executeCallBatch: async ({ calls, round }: any) => {
      if (round === 1) {
        // Simulate refreshDriftedToolSchema replacing schema in place with the same tool name
        dynamicDecls[0] = {
          name: 'mcp_lookup',
          description: 'Lookup v2',
          parameters: { type: 'object', properties: { query: { type: 'string' }, limit: { type: 'number' } } },
        };
      }
      return {
        paused: false,
        responseParts: calls.map((c: any) => ({
          functionResponse: { name: c.name, response: { result: { ok: true, round } } },
        })),
      };
    },
  });

  assert.equal(res.completed, true);
  assert.equal(seenToolRefs.length, 3);
  assert.equal(seenToolRefs[0], seenToolRefs[1]); // unchanged schema reuses cache
  assert.notEqual(seenToolRefs[1], seenToolRefs[2]); // refreshed schema invalidates cache
  assert.deepEqual(seenProps[0], ['query']);
  assert.deepEqual(seenProps[1], ['query']);
  assert.deepEqual(seenProps[2], ['limit', 'query']);
});

test('shared monotonic run step budget bounds parent and nested subagent loops under a single ceiling (arXiv:2607.01641)', async () => {
  const unitBudget = createSharedRunStepBudget(3);
  assert.equal(unitBudget.limit, 3);
  assert.equal(unitBudget.remaining(), 3);
  assert.equal(unitBudget.consume(2).allowed, true);
  assert.equal(unitBudget.remaining(), 1);
  assert.equal(unitBudget.canConsume(2), false);
  assert.equal(unitBudget.consume(2).allowed, false);
  assert.equal(unitBudget.consume(1).allowed, true);
  assert.equal(unitBudget.remaining(), 0);
  assert.equal(unitBudget.consume(1).allowed, false);
  assert.deepEqual(unitBudget.snapshot(), { limit: 3, used: 3, remaining: 0 });

  const sharedBudget = createSharedRunStepBudget(4);
  let totalGenCalls = 0;
  let synthNoteSeen = '';

  const parentRes = await runManagedToolLoop({
    keys: ['test-key'],
    maxRounds: 8,
    sharedStepBudget: sharedBudget,
    enableLowGainStopping: false,
    enableSpeculativeCache: false,
    contents: [{ role: 'user', parts: [{ text: 'Coordinate subtask and finish' }] }],
    generateRound: async ({ round }: any) => {
      totalGenCalls += 1;
      if (round === 0) {
        return {
          functionCalls: [{ name: 'spawn_subagent', args: { task: 'inspect module' } }],
          text: '',
          content: { role: 'model', parts: [{ functionCall: { name: 'spawn_subagent', args: { task: 'inspect module' } } }] },
        };
      }
      return {
        functionCalls: [{ name: 'code_read_file', args: { path: `file-${round}.ts` } }],
        text: '',
        content: { role: 'model', parts: [{ functionCall: { name: 'code_read_file', args: { path: `file-${round}.ts` } } }] },
      };
    },
    executeCallBatch: async ({ calls }: any) => {
      const parts: any[] = [];
      for (const c of calls) {
        if (c.name === 'spawn_subagent') {
          let childRound = 0;
          await runManagedToolLoop({
            keys: ['test-key'],
            maxRounds: 8,
            sharedStepBudget: sharedBudget,
            enableLowGainStopping: false,
            enableSpeculativeCache: false,
            contents: [{ role: 'user', parts: [{ text: 'Child task' }] }],
            generateRound: async () => {
              totalGenCalls += 1;
              childRound += 1;
              if (childRound === 1) {
                return {
                  functionCalls: [{ name: 'code_grep', args: { q: 'foo' } }],
                  text: '',
                  content: { role: 'model', parts: [{ functionCall: { name: 'code_grep', args: { q: 'foo' } } }] },
                };
              }
              return { functionCalls: [], text: 'Child done.' };
            },
            executeCallBatch: async ({ calls: childCalls }: any) => ({
              paused: false,
              responseParts: childCalls.map((cc: any) => ({
                functionResponse: { name: cc.name, response: { result: { ok: true, matches: 1 } } },
              })),
            }),
          });
          parts.push({ functionResponse: { name: c.name, response: { result: { ok: true, status: 'completed' } } } });
        } else {
          parts.push({ functionResponse: { name: c.name, response: { result: { ok: true, data: 'x' } } } });
        }
      }
      return { paused: false, responseParts: parts };
    },
    streamFinalAnswer: async ({ contents }: any) => {
      synthNoteSeen = JSON.stringify(contents[contents.length - 1]);
      return 'Synthesized within shared ceiling.';
    },
  });

  // Parent R0 (1) + Child R0 (2) + Child R1 (3) + Parent R1 (4) -> Parent R2 stopped cleanly before 5th generateRound!
  assert.equal(totalGenCalls, 4);
  assert.equal(parentRes.earlyStopReason, 'shared_budget_exhausted');
  assert.deepEqual(parentRes.sharedBudgetStats, { limit: 4, used: 4, remaining: 0 });
  assert.match(synthNoteSeen, /shared run step ceiling/i);
});

test('mergeWorkspaceStateEpoch & evaluateManifestChanged ground coding worktree edits without false no-op writes', async () => {
  // Composite hash tracks both sandbox and coding worktree mutations
  const base0 = { ok: true, workspaceId: 'ws1', stateEpoch: 2, manifestHash: 'sbx-v2', dirty: false };
  const s0 = mergeWorkspaceStateEpoch(base0, { ok: true, sessionId: 'cs_1', worktreeEpoch: 0 });
  const s1 = mergeWorkspaceStateEpoch(base0, { ok: true, sessionId: 'cs_1', worktreeEpoch: 1 });
  assert.equal(s0?.manifestHash, 'sbx-v2|wt:cs_1:0');
  assert.equal(s0?.stateEpoch, 2);
  assert.equal(s0?.dirty, false);
  assert.equal(s1?.manifestHash, 'sbx-v2|wt:cs_1:1');
  assert.equal(s1?.stateEpoch, 3);
  assert.equal(s1?.dirty, true);
  assert.equal(evaluateManifestChanged(s0, s1), true);
  assert.equal(evaluateManifestChanged(s1, s1), false);

  // Mid-round code_start_session (epoch 0, unchanged sandbox) is NOT treated as a mutation
  assert.equal(evaluateManifestChanged(base0, s0), false);
  // Mid-round session creation + edit in the same round (epoch 1) IS treated as a mutation
  assert.equal(evaluateManifestChanged(base0, s1), true);

  // Worktree-only snapshot works without sandbox state
  const wtOnly0 = mergeWorkspaceStateEpoch(null, { ok: true, sessionId: 'cs_2', worktreeEpoch: 3 });
  const wtOnly1 = mergeWorkspaceStateEpoch(null, { ok: true, sessionId: 'cs_2', worktreeEpoch: 4 });
  assert.equal(evaluateManifestChanged(wtOnly0, wtOnly1), true);
  assert.equal(evaluateManifestChanged(wtOnly0, wtOnly0), false);

  // End-to-end: coding edit in git worktree (sandbox hash unchanged, composite hash advances) counts as progress
  let wtEpoch = 0;
  let turnA = 0;
  const loopRes = await runManagedToolLoop({
    keys: ['test-key'],
    maxRounds: 5,
    enableLowGainStopping: false,
    enableSpeculativeCache: false,
    resolveWorkspaceStateEpoch: async () =>
      mergeWorkspaceStateEpoch(
        { ok: true, workspaceId: 'ws1', stateEpoch: 1, manifestHash: 'unchanged-sandbox' },
        { ok: true, sessionId: 'cs_1', worktreeEpoch: wtEpoch },
      ),
    contents: [{ role: 'user', parts: [{ text: 'Edit file in worktree' }] }],
    generateRound: async () => {
      turnA += 1;
      if (turnA === 1) {
        const fc = { name: 'code_edit_file', args: { path: 'src/a.ts', oldText: '1', newText: '2' } };
        return { functionCalls: [fc], text: '', content: { role: 'model', parts: [{ functionCall: fc }] } };
      }
      return { functionCalls: [], text: 'Updated.' };
    },
    executeCallBatch: async ({ calls }: any) => {
      wtEpoch += 1;
      return {
        paused: false,
        responseParts: calls.map((c: any) => ({
          functionResponse: { name: c.name, response: { result: { ok: true, path: 'src/a.ts', worktreeEpoch: wtEpoch } } },
        })),
      };
    },
  });
  assert.equal(loopRes.groundedProgress?.noOpWritesDetected, 0);
  assert.equal(loopRes.groundedProgress?.progressRounds, 1);

  // End-to-end fallback: sandbox-only resolver + explicit advancing worktreeEpoch in tool result
  let turnB = 0;
  const fallbackRes = await runManagedToolLoop({
    keys: ['test-key'],
    maxRounds: 5,
    currentWorktreeEpoch: 2,
    enableLowGainStopping: false,
    enableSpeculativeCache: false,
    resolveWorkspaceStateEpoch: async () => ({ stateEpoch: 1, manifestHash: 'unchanged-sandbox' }),
    contents: [{ role: 'user', parts: [{ text: 'Edit file' }] }],
    generateRound: async () => {
      turnB += 1;
      if (turnB === 1) {
        const fc = { name: 'code_edit_file', args: { path: 'src/b.ts', oldText: 'a', newText: 'b' } };
        return { functionCalls: [fc], text: '', content: { role: 'model', parts: [{ functionCall: fc }] } };
      }
      return { functionCalls: [], text: 'Updated.' };
    },
    executeCallBatch: async ({ calls }: any) => ({
      paused: false,
      responseParts: calls.map((c: any) => ({
        functionResponse: { name: c.name, response: { result: { ok: true, path: 'src/b.ts', worktreeEpoch: 3 } } },
      })),
    }),
  });
  assert.equal(fallbackRes.groundedProgress?.noOpWritesDetected, 0);
  assert.equal(fallbackRes.groundedProgress?.progressRounds, 1);
});

test('code_inspect unwrapping works across detectVerificationPass, groundedProgress, terminationLagGuard, and write epoch tracking', async () => {
  // detectVerificationPass unwraps code_inspect actions
  assert.deepEqual(
    detectVerificationPass('code_inspect', { action: 'verify_patch' }, { ok: true, passed: true }),
    { isVerification: true, passed: true, label: 'code_verify_patch' },
  );
  assert.deepEqual(
    detectVerificationPass('code_inspect', { action: 'diagnostics' }, { ok: true, errorCount: 2 }),
    { isVerification: true, passed: false, label: 'code_diagnostics' },
  );
  assert.deepEqual(
    detectVerificationPass('code_inspect', { action: 'diagnostics' }, { ok: true, errorCount: 0 }),
    { isVerification: true, passed: true, label: 'code_diagnostics' },
  );

  // createGroundedProgressTracker tracks errorCount deltas via code_inspect({ action: 'diagnostics' })
  const gp = createGroundedProgressTracker();
  const part = (result: any) => [{ functionResponse: { name: 'code_inspect', response: { result } } }];
  gp.recordRound({
    calls: [{ name: 'code_inspect', args: { action: 'diagnostics' } }],
    responseParts: part({ ok: true, errorCount: 3 }),
  });
  const improved = gp.recordRound({
    calls: [{ name: 'code_inspect', args: { action: 'diagnostics' } }],
    responseParts: part({ ok: true, errorCount: 1 }),
  });
  assert.equal(improved.errorImproved, true);
  assert.equal(improved.progressed, true);
  const regressed = gp.recordRound({
    calls: [{ name: 'code_inspect', args: { action: 'diagnostics' } }],
    responseParts: part({ ok: true, errorCount: 4 }),
  });
  assert.equal(regressed.errorRegressed, true);
  assert.equal(regressed.regressed, true);

  // End-to-end: code_inspect verify_patch triggers termination-lag nudge,
  // and read-only lsp_rename (dryRun omitted) does NOT dirty the clean pass while mutating rollback DOES
  let roundNum = 0;
  const loopRes = await runManagedToolLoop({
    keys: ['test-key'],
    maxRounds: 6,
    enableLowGainStopping: false,
    enableSpeculativeCache: false,
    contents: [{ role: 'user', parts: [{ text: 'Verify and inspect' }] }],
    generateRound: async () => {
      roundNum += 1;
      if (roundNum === 1) {
        const fc = { name: 'code_inspect', args: { action: 'verify_patch' } };
        return { functionCalls: [fc], text: '', content: { role: 'model', parts: [{ functionCall: fc }] } };
      }
      if (roundNum === 2) {
        const fc = { name: 'code_inspect', args: { action: 'lsp_rename', params: { path: 'src/a.ts' } } };
        return { functionCalls: [fc], text: '', content: { role: 'model', parts: [{ functionCall: fc }] } };
      }
      if (roundNum === 3) {
        const fc = { name: 'code_inspect', args: { action: 'rollback', params: { path: 'src/a.ts' } } };
        return { functionCalls: [fc], text: '', content: { role: 'model', parts: [{ functionCall: fc }] } };
      }
      return { functionCalls: [], text: 'Done.' };
    },
    executeCallBatch: async ({ calls }: any) => ({
      paused: false,
      responseParts: calls.map((c: any) => {
        if (c.args?.action === 'verify_patch') {
          return { functionResponse: { name: c.name, response: { result: { ok: true, passed: true } } } };
        }
        if (c.args?.action === 'lsp_rename') {
          return { functionResponse: { name: c.name, response: { result: { ok: true, dryRun: true, worktreeEpoch: 1 } } } };
        }
        return { functionResponse: { name: c.name, response: { result: { ok: true, worktreeEpoch: 2 } } } };
      }),
    }),
  });
  assert.equal(loopRes.lastPassingVerification?.hasPassedVerification, true);
  assert.equal(loopRes.lastPassingVerification?.lastPassLabel, 'code_verify_patch');
  assert.equal(loopRes.lastPassingVerification?.dirtySincePass, true);

  // Verify dry-run lsp_rename alone leaves dirtySincePass=false and vm_write_file counts as a write
  let dryTurn = 0;
  const dryRes = await runManagedToolLoop({
    keys: ['test-key'],
    maxRounds: 5,
    enableLowGainStopping: false,
    enableSpeculativeCache: false,
    contents: [{ role: 'user', parts: [{ text: 'Verify then dry-run rename' }] }],
    generateRound: async () => {
      dryTurn += 1;
      if (dryTurn === 1) {
        const fc = { name: 'code_inspect', args: { action: 'verify_patch' } };
        return { functionCalls: [fc], text: '', content: { role: 'model', parts: [{ functionCall: fc }] } };
      }
      if (dryTurn === 2) {
        const fc = { name: 'code_inspect', args: { action: 'lsp_rename', params: { path: 'src/a.ts' } } };
        return { functionCalls: [fc], text: '', content: { role: 'model', parts: [{ functionCall: fc }] } };
      }
      if (dryTurn === 3) {
        const fc = { name: 'code_inspect', args: { action: 'prune_residue' } };
        return { functionCalls: [fc], text: '', content: { role: 'model', parts: [{ functionCall: fc }] } };
      }
      return { functionCalls: [], text: 'Done.' };
    },
    executeCallBatch: async ({ calls }: any) => ({
      paused: false,
      responseParts: calls.map((c: any) => ({
        functionResponse: {
          name: c.name,
          response: { result: c.args?.action === 'verify_patch' ? { ok: true, passed: true } : { ok: true } },
        },
      })),
    }),
  });
  assert.equal(dryRes.lastPassingVerification?.dirtySincePass, false);

  // vm_write_file is recognized as a write tool against unchanged manifestHash
  let vmTurn = 0;
  const vmRes = await runManagedToolLoop({
    keys: ['test-key'],
    maxRounds: 4,
    enableLowGainStopping: false,
    enableSpeculativeCache: false,
    resolveWorkspaceStateEpoch: async () => ({ stateEpoch: 1, manifestHash: 'unchanged' }),
    contents: [{ role: 'user', parts: [{ text: 'Write VM file' }] }],
    generateRound: async () => {
      vmTurn += 1;
      if (vmTurn === 1) {
        const fc = { name: 'vm_write_file', args: { path: 'a.txt', content: 'hi' } };
        return { functionCalls: [fc], text: '', content: { role: 'model', parts: [{ functionCall: fc }] } };
      }
      return { functionCalls: [], text: 'Done.' };
    },
    executeCallBatch: async ({ calls }: any) => ({
      paused: false,
      responseParts: calls.map((c: any) => ({
        functionResponse: { name: c.name, response: { result: { ok: true } } },
      })),
    }),
  });
  assert.equal(vmRes.groundedProgress?.noOpWritesDetected, 1);
});

test('loop_guard_recovery clears repeatDetector poison and restores compaction/focus/recap snapshots', async () => {
  // 1) Unit test: resetAfterRecovery clears history, cycleHistory, and outcomeErrorHistory
  const det = createRepeatCallDetector({ windowRounds: 3, threshold: 3, errorStagnationThreshold: 2 });
  const errCall = [{ name: 'code_edit_file', args: { path: 'a.ts', oldText: 'x', newText: 'y' } }];
  det.checkAndRecord(errCall);
  det.recordOutcome(errCall, [{ functionResponse: { name: 'code_edit_file', response: { result: { error: 'ENOENT' } } } }]);
  det.checkAndRecord([{ name: 'code_edit_file', args: { path: 'b.ts', oldText: 'x', newText: 'y' } }]);
  det.recordOutcome(errCall, [{ functionResponse: { name: 'code_edit_file', response: { result: { error: 'ENOENT' } } } }]);
  assert.equal(det.checkAndRecord(errCall).reason, 'error_stagnation');
  det.resetAfterRecovery();
  assert.deepEqual(det.getHistory(), []);
  assert.equal(det.checkAndRecord(errCall).repeated, false);

  // 2) End-to-end: after error_stagnation triggers rollback recovery, retrying the same tool
  // with a fixed argument MUST execute instead of immediately hard-stopping,
  // and stale summary/compactionState written during stagnant rounds MUST be rolled back.
  let turn = 0;
  let fixedExecCalled = false;
  let compactCalls = 0;
  const recovered = await runManagedToolLoop({
    keys: ['test-key'],
    maxRounds: 8,
    compactionMode: 'append_only_watermark',
    enableLowGainStopping: false,
    enableSpeculativeCache: false,
    contents: [{ role: 'user', parts: [{ text: 'Fix file' }] }],
    appendOnlyCompactFn: async (rawSource: any[], { state }: any) => {
      compactCalls += 1;
      const prevCount = Number(state?.watermarkedCount || 0);
      if (compactCalls >= 2) {
        return {
          contents: rawSource,
          compactionState: { watermarkedCount: prevCount + 5 },
          compacted: true,
        };
      }
      return {
        contents: rawSource,
        compactionState: { watermarkedCount: 1 },
        compacted: false,
      };
    },
    generateRound: async () => {
      turn += 1;
      if (turn <= 3) {
        const fc = { name: 'code_edit_file', args: { path: `missing-${turn}.ts`, oldText: 'a', newText: 'b' } };
        return { functionCalls: [fc], text: '', content: { role: 'model', parts: [{ functionCall: fc }] } };
      }
      if (turn === 4) {
        // Trigger error_stagnation on round 3 -> recovery pivot
        const fc = { name: 'code_edit_file', args: { path: 'missing-4.ts', oldText: 'a', newText: 'b' } };
        return { functionCalls: [fc], text: '', content: { role: 'model', parts: [{ functionCall: fc }] } };
      }
      if (turn === 5) {
        // Retry same tool with fixed argument after recovery -> must NOT be blocked by stale outcomeErrorHistory
        const fc = { name: 'code_edit_file', args: { path: 'real.ts', oldText: 'a', newText: 'b' } };
        return { functionCalls: [fc], text: '', content: { role: 'model', parts: [{ functionCall: fc }] } };
      }
      return { functionCalls: [], text: 'Fixed cleanly.' };
    },
    executeCallBatch: async ({ calls }: any) => ({
      paused: false,
      responseParts: calls.map((c: any) => {
        if (c.args?.path === 'real.ts') {
          fixedExecCalled = true;
          return { functionResponse: { name: c.name, response: { result: { ok: true, path: 'real.ts' } } } };
        }
        return { functionResponse: { name: c.name, response: { result: { ok: false, error: 'File not found' } } } };
      }),
    }),
  });
  assert.equal(recovered.completed, true);
  assert.equal(recovered.loopStopped, undefined);
  assert.equal(recovered.loopRecoveryAttempted, true);
  assert.equal(fixedExecCalled, true);

  // 3) Verify exact_repeat rollback restores last novel compactionState & rawAppendOnlyContents length
  let exactTurn = 0;
  const seenStatesAfterRecovery: Array<{ watermarkedCount: number; rawLen: number }> = [];
  const exactRes = await runManagedToolLoop({
    keys: ['test-key'],
    maxRounds: 8,
    compactionMode: 'append_only_watermark',
    compactionSummary: 'initial-clean',
    compactionState: { watermarkedCount: 2 },
    enableLowGainStopping: false,
    enableSpeculativeCache: false,
    contents: [{ role: 'user', parts: [{ text: 'Check state' }] }],
    appendOnlyCompactFn: async (rawSource: any[], { state }: any) => {
      // Round 1 post_round (stagnant duplicate obs) poisons compactionState watermark to 99
      if (exactTurn === 2 && Number(state?.watermarkedCount) !== 99) {
        return {
          contents: rawSource,
          compactionState: { watermarkedCount: 99 },
          compacted: true,
        };
      }
      // Round 3 pre_round (after recovery pivot triggered during generateRound #3)
      if (exactTurn === 3) {
        seenStatesAfterRecovery.push({
          watermarkedCount: Number(state?.watermarkedCount),
          rawLen: rawSource.length,
        });
      }
      return { contents: rawSource, compactionState: state, compacted: false };
    },
    generateRound: async () => {
      exactTurn += 1;
      if (exactTurn <= 3) {
        const fc = { name: 'search_kb', args: { q: 'repeat' } };
        return { functionCalls: [fc], text: '', content: { role: 'model', parts: [{ functionCall: fc }] } };
      }
      return { functionCalls: [], text: 'Recovered.' };
    },
    executeCallBatch: async ({ calls }: any) => ({
      paused: false,
      responseParts: calls.map((c: any) => ({
        functionResponse: { name: c.name, response: { result: { ok: true, data: 'same' } } },
      })),
    }),
  });
  assert.equal(exactRes.loopRecoveryAttempted, true);
  assert.ok(seenStatesAfterRecovery.length >= 1);
  // Last novel snapshot was after round 0 (initial user + round 0 model + round 0 tool = 3 turns, watermarkedCount = 2)
  assert.equal(seenStatesAfterRecovery[0].watermarkedCount, 2);
  assert.equal(seenStatesAfterRecovery[0].rawLen, 3);
  assert.equal(exactRes.compactionSummary, 'initial-clean');
});

test('slice checkpointing preserves cycleHistory, outcomeErrorHistory, lowGainTracker, loopRecoveryAttempted, and distinguishes >4KB paginated fingerprints', async () => {
  // 1) computeToolOutcomeEvidenceFingerprint distinguishes >4KB paginated JSON differing past char 4000
  const prefix = 'x'.repeat(4500);
  const page1 = { ok: true, ts: '2026-12-21T10:00:00Z', body: `${prefix}PAGE_ONE_TAIL_ALPHA` };
  const page1SameDiffTs = { ok: true, ts: '2026-12-21T11:30:45Z', body: `${prefix}PAGE_ONE_TAIL_ALPHA` };
  const page2 = { ok: true, ts: '2026-12-21T10:00:00Z', body: `${prefix}PAGE_TWO_TAIL_OMEGA_` };
  const fp1 = computeToolOutcomeEvidenceFingerprint('read_run_artifact', page1);
  const fp1Ts = computeToolOutcomeEvidenceFingerprint('read_run_artifact', page1SameDiffTs);
  const fp2 = computeToolOutcomeEvidenceFingerprint('read_run_artifact', page2);
  assert.equal(fp1, fp1Ts);
  assert.notEqual(fp1, fp2);

  // Arrays with >64 items differing past item 64 must not collide
  const rowsBase = Array.from({ length: 80 }, (_, i) => ({ id: i, v: 'same' }));
  const rowsAlt = rowsBase.map((r, i) => (i === 75 ? { id: i, v: 'changed' } : r));
  assert.notEqual(
    computeToolOutcomeEvidenceFingerprint('list_items', { rows: rowsBase }),
    computeToolOutcomeEvidenceFingerprint('list_items', { rows: rowsAlt }),
  );

  // 2) createRepeatCallDetector preserves 6-round cycleHistory (period-3) and outcomeErrorHistory
  const detA = createRepeatCallDetector({ windowRounds: 3, threshold: 3, errorStagnationThreshold: 2 });
  const cA = [{ name: 'tool_a', args: { i: 1 } }];
  const cB = [{ name: 'tool_b', args: { i: 2 } }];
  const cC = [{ name: 'tool_c', args: { i: 3 } }];
  detA.checkAndRecord(cA);
  detA.checkAndRecord(cB);
  detA.checkAndRecord(cC);
  detA.checkAndRecord(cA);
  detA.checkAndRecord(cB);
  const savedCycleState = detA.exportState();
  // Truncated 3-round getHistory() would miss period-3 cycle, full cycleHistory catches it
  const detMissed = createRepeatCallDetector({ windowRounds: 3, threshold: 3, initialHistory: detA.getHistory() });
  assert.equal(detMissed.checkAndRecord(cC).repeated, false);
  const detRestored = createRepeatCallDetector({ windowRounds: 3, threshold: 3, initialState: savedCycleState });
  const cycleVerdict = detRestored.checkAndRecord(cC);
  assert.equal(cycleVerdict.repeated, true);
  assert.equal(cycleVerdict.reason, 'cycle_detected');
  assert.equal(cycleVerdict.cyclePeriod, 3);

  // outcomeErrorHistory survives slice restore and triggers error_stagnation
  const detErr1 = createRepeatCallDetector({ windowRounds: 3, threshold: 3, errorStagnationThreshold: 2 });
  detErr1.checkAndRecord([{ name: 'code_edit_file', args: { path: 'a.ts' } }]);
  detErr1.recordOutcome([{ name: 'code_edit_file', args: { path: 'a.ts' } }], [{ functionResponse: { name: 'code_edit_file', response: { result: { error: 'EACCES denied' } } } }]);
  detErr1.checkAndRecord([{ name: 'code_edit_file', args: { path: 'b.ts' } }]);
  detErr1.recordOutcome([{ name: 'code_edit_file', args: { path: 'b.ts' } }], [{ functionResponse: { name: 'code_edit_file', response: { result: { error: 'EACCES denied' } } } }]);
  const detErr2 = createRepeatCallDetector({ windowRounds: 3, threshold: 3, errorStagnationThreshold: 2, initialState: detErr1.exportState() });
  const stagVerdict = detErr2.checkAndRecord([{ name: 'code_edit_file', args: { path: 'c.ts' } }]);
  assert.equal(stagVerdict.repeated, true);
  assert.equal(stagVerdict.reason, 'error_stagnation');

  // 3) createLowGainStopTracker preserves seen & streak across a simulated slice boundary
  const lg1 = createLowGainStopTracker({ patienceRounds: 2 });
  const readCall = [{ name: 'search_kb', args: { q: 'x' } }];
  const readResp = [{ functionResponse: { name: 'search_kb', response: { result: { ok: true, hit: 'alpha' } } } }];
  assert.equal(lg1.recordRound({ calls: readCall, responseParts: readResp }).shouldStop, false); // sees alpha
  const r2 = lg1.recordRound({ calls: readCall, responseParts: readResp }); // streak = 1
  assert.equal(r2.shouldStop, false);
  assert.equal(r2.streak, 1);
  const lg2 = createLowGainStopTracker({ patienceRounds: 2, initialState: lg1.exportState() });
  const r3 = lg2.recordRound({ calls: readCall, responseParts: readResp }); // streak = 2 -> stop!
  assert.equal(r3.shouldStop, true);
  assert.equal(r3.reason, 'low_gain_plateau');

  // 4) buildLoopCheckpoint normalizes and preserves loopGuardState
  const cp = buildLoopCheckpoint({
    jobId: 'j1',
    runId: 'r1',
    recentCallSignatures: detA.getHistory(),
    loopGuardState: {
      repeatState: savedCycleState,
      lowGainState: lg1.exportState(),
      loopRecoveryAttempted: true,
    },
  });
  assert.equal(cp.loopGuardState?.loopRecoveryAttempted, true);
  assert.equal(cp.loopGuardState?.lowGainState?.streak, 1);
  assert.equal(cp.loopGuardState?.repeatState?.cycleHistory?.length, 5);
  assert.deepEqual(normalizeLoopGuardState(null), null);

  // 5) runManagedToolLoop restores loopGuardState across a slice pause and enforces loopRecoveryAttempted=true (hard-stop, no second pivot)
  let pausedLoopGuardState: any = null;
  let slice1Turns = 0;
  const slice1 = await runManagedToolLoop({
    keys: ['test-key'],
    maxRounds: 8,
    sliceRounds: 2,
    enableLowGainStopping: true,
    lowGainPatienceRounds: 3,
    enableSpeculativeCache: false,
    contents: [{ role: 'user', parts: [{ text: 'Inspect in slices' }] }],
    generateRound: async () => {
      slice1Turns += 1;
      const fc = { name: 'search_kb', args: { q: `slice1-q-${slice1Turns}` } };
      return { functionCalls: [fc], text: '', content: { role: 'model', parts: [{ functionCall: fc }] } };
    },
    executeCallBatch: async ({ calls }: any) => ({
      paused: false,
      responseParts: calls.map((c: any) => ({
        functionResponse: { name: c.name, response: { result: { ok: true, hit: 'shared-evidence' } } },
      })),
    }),
    onSlicePause: async (info: any) => {
      pausedLoopGuardState = info.loopGuardState;
      return true;
    },
  });
  assert.equal(slice1.sliced, true);
  assert.ok(pausedLoopGuardState);
  assert.equal(pausedLoopGuardState.lowGainState?.streak, 1);
  assert.equal(pausedLoopGuardState.lowGainState?.seenCount, 1);

  // Now simulate a resumed slice where loopRecoveryAttempted was already consumed
  let hardStopped = false;
  const resumedRes = await runManagedToolLoop({
    keys: ['test-key'],
    round: 3,
    maxRounds: 8,
    enableLowGainStopping: false,
    enableLoopGuardRecovery: true,
    enableSpeculativeCache: false,
    loopGuardState: {
      repeatState: {
        history: [[buildToolCallSignature('search_kb', { q: 'dup' })], [buildToolCallSignature('search_kb', { q: 'dup' })]],
        cycleHistory: [[buildToolCallSignature('search_kb', { q: 'dup' })], [buildToolCallSignature('search_kb', { q: 'dup' })]],
        outcomeErrorHistory: [],
      },
      lowGainState: pausedLoopGuardState.lowGainState,
      loopRecoveryAttempted: true,
    },
    contents: [{ role: 'user', parts: [{ text: 'Resume loop' }] }],
    generateRound: async () => {
      const fc = { name: 'search_kb', args: { q: 'dup' } };
      return { functionCalls: [fc], text: '', content: { role: 'model', parts: [{ functionCall: fc }] } };
    },
    executeCallBatch: async () => ({ paused: false, responseParts: [] }),
    onLoopGuardStop: async () => {
      hardStopped = true;
    },
  });
  assert.equal(hardStopped, true);
  assert.equal(resumedRes.loopStopped, true);
  assert.equal(resumedRes.loopRecoveryAttempted, true);
});
