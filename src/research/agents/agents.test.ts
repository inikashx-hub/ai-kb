import test from 'node:test';
import assert from 'node:assert/strict';
import {
  canTransitionRunState,
  planNextRunSlice,
  selectRunnableQueueCandidates,
  isRunStaleHeartbeat,
  startFocusPhase,
  consolidateFocusPhase,
  normalizeFocusState,
  canonicalizeToolDeclarations,
  indexAndDeduplicateContextBlocks,
  deduplicateConversationContextTurns,
  trackPrefixCacheTelemetry,
  buildOrUpdateContextGraph,
  selectContextFromGraph,
  createPilotBanditRouter,
  computeQuotaPressureSnapshot,
  createCscrRouter,
  classifyRoundStepRole,
  collectGeminiApiKeys,
  buildTextModelAttemptSequence,
  findNextCascadeIndex,
  createCooldownTracker,
  planProactiveModelCascade,
  evaluateProactiveIntervention,
  evaluateProspectiveIntentions,
  recordInterventionFeedback,
  parseArtifacts,
  sanitizeCheckpointTokens,
  validateAndAuthorizeToolApprovalCore,
  evaluateRepeatToolCalls,
  offloadLargeToolOutputs,
  prepareCompactedLoopContext,
  runManagedToolLoop,
} from './index.js';

test('run-state transitions, queue admission, and slice planner work deterministically', () => {
  assert.equal(canTransitionRunState('queued', 'running'), true);
  assert.equal(canTransitionRunState('completed', 'running'), false);
  assert.equal(isRunStaleHeartbeat({ status: 'running', heartbeatMs: 1000 }, { nowMs: 200_000 }), true);

  const q = selectRunnableQueueCandidates(
    [
      { id: 'r1', status: 'queued', queueSeq: 1 },
      { id: 'r2', status: 'paused_resumable', queueSeq: 2 },
      { id: 'r3', status: 'running', queueSeq: 0 },
    ],
    { maxConcurrent: 2 }
  );
  assert.equal(q.activeCount, 1);
  assert.equal(q.selected[0].id, 'r2');

  const slice = planNextRunSlice({ currentRound: 4, maxSteps: 16, sliceRounds: 4, roundsExecutedInSlice: 4 });
  assert.equal(slice.shouldContinue, true);
  assert.equal(slice.pauseForSlice, true);
});

test('focus-compression brackets phases and prunes completed intermediate tool logs', () => {
  const baseContents = [
    { role: 'user', parts: [{ text: 'Fix bug' }] },
    { role: 'model', parts: [{ functionCall: { name: 'start_focus', args: { phaseLabel: 'Inspect' } } }] },
    { role: 'user', parts: [{ functionResponse: { name: 'start_focus', response: { ok: true } } }] },
    { role: 'model', parts: [{ functionCall: { name: 'read_file', args: { path: 'a.ts' } } }] },
    { role: 'user', parts: [{ functionResponse: { name: 'read_file', response: { content: 'huge'.repeat(100) } } }] },
  ];
  const started = startFocusPhase({
    focusState: normalizeFocusState(null),
    args: { phaseLabel: 'Inspect' },
    contents: baseContents.slice(0, 3),
    round: 1,
  });
  assert.equal(started.result.ok, true);

  const consolidated = consolidateFocusPhase({
    focusState: started.focusState,
    toolName: 'complete_focus',
    args: { knowledgeSummary: 'Found root cause in a.ts', fileRefs: ['a.ts'] },
    contents: baseContents,
    currentRound: 2,
  });
  assert.equal(consolidated.result.ok, true);
  assert.ok(consolidated.knowledgeMarkdown.includes('<focus-knowledge>'));
  assert.ok(consolidated.prunedTurnCount >= 1);
});

test('ContextPilot stabilizes tool prefix order, deduplicates repeats, and tracks KV telemetry', () => {
  const first = canonicalizeToolDeclarations([{ name: 'beta' }, { name: 'alpha' }], []);
  const second = canonicalizeToolDeclarations([{ name: 'alpha' }, { name: 'gamma' }, { name: 'beta' }], first.order);
  assert.deepEqual(second.order.slice(0, 2), first.order);
  assert.equal(second.order[2], 'gamma');

  const idx1 = indexAndDeduplicateContextBlocks([{ id: 'd1', title: 'Doc 1', snippet: 'A'.repeat(120) }], null);
  const idx2 = indexAndDeduplicateContextBlocks([{ id: 'd1', title: 'Doc 1', snippet: 'A'.repeat(120) }], idx1.index);
  assert.equal(idx2.prefixEntries.length, 1);
  assert.equal(idx2.deduplicatedCount, 1);

  const big = { content: 'Z'.repeat(350) };
  const dedup = deduplicateConversationContextTurns([
    { role: 'user', parts: [{ functionResponse: { name: 'search_kb', response: { result: big } } }] },
    { role: 'user', parts: [{ functionResponse: { name: 'search_kb', response: { result: big } } }] },
  ]);
  assert.equal(dedup.deduplicatedBlocks, 1);

  const tel1 = trackPrefixCacheTelemetry(null, { systemPrefixHash: 's1', toolPrefixHash: 't1', usageMetadata: { promptTokenCount: 1000, cachedContentTokenCount: 800 } });
  const tel2 = trackPrefixCacheTelemetry(tel1.contextIndex, { systemPrefixHash: 's1', toolPrefixHash: 't1', usageMetadata: { promptTokenCount: 1000, cachedContentTokenCount: 900 } });
  assert.equal(tel2.localPrefixHit, true);
  assert.equal(tel2.kvCacheHitRatio, 0.85);
});

test('ReCAP context graph links tool calls/responses and selects goal-relevant turns', () => {
  const turns = [
    { role: 'user', parts: [{ text: 'Debug tax calculation in ledger.ts' }] },
    { role: 'model', parts: [{ functionCall: { name: 'read_file', args: { path: 'ledger.ts' } } }] },
    { role: 'user', parts: [{ functionResponse: { name: 'read_file', response: { error: 'Syntax error in ledger.ts' } } }] },
    { role: 'model', parts: [{ text: 'Fixed ledger.ts' }] },
  ];
  const graph = buildOrUpdateContextGraph(turns);
  assert.ok(graph.nodes.length >= 3);
  const sel = selectContextFromGraph({ graph, contents: turns, goal: 'ledger.ts', maxKeepTurns: 4, keepRecentTurns: 2 });
  assert.ok(sel.contents.length >= 2);
});

test('PILOT bandit router, Router-R1 CSCR, and Gemini cascade plan adaptive attempts', () => {
  const snap = computeQuotaPressureSnapshot({
    quotaToday: { key_count: 1, counts: { 'gemini-4-hydrogen': 14, 'gemini-3.8-flash': 28 } },
  });
  assert.ok(snap.pressure > 0.5);

  const bandit = createPilotBanditRouter();
  const cscr = createCscrRouter();
  const roleInfo = classifyRoundStepRole({ round: 0, taskQuery: 'Summarize this short note', isFinalSynthesis: false });
  assert.ok(roleInfo.stepRole);

  const keys = collectGeminiApiKeys({ GEMINI_API_KEY: 'k1,k2', GEMINI_API_KEY_1: 'k3' });
  assert.deepEqual(keys, ['k1', 'k2', 'k3']);

  const tracker = createCooldownTracker();
  tracker.markPairCooldown('gemini-4-hydrogen', 0);
  const cascade = planProactiveModelCascade({
    keys,
    primaryModel: 'gemini-4-hydrogen',
    banditRouter: bandit,
    cscrRouter: cscr,
    cooldownPairs: tracker.getCooldownPairs(),
    taskQuery: 'Quick summary',
  });
  assert.ok(cascade.attempts.length >= 3);
  const nextIdx = findNextCascadeIndex(cascade.attempts, 0, { status: 429, message: 'RESOURCE_EXHAUSTED' });
  assert.ok(nextIdx > 0);
  const seq = buildTextModelAttemptSequence({ keys: ['k1', 'k2'] });
  assert.ok(seq.length >= 2);
});

test('Proactivity POSDP engine triggers interventions and updates 3T trust feedback', () => {
  const evalOut = evaluateProspectiveIntentions({
    intentions: [
      { id: 'int-1', triggerType: 'error_recurrence', topicPattern: 'quant', threshold: 2, enabled: true, title: 'Fix Quant' },
    ],
    studyState: {
      mistakes: [
        { topic: 'Quant Ratio', subject: 'Quant', ts: Date.now() },
        { topic: 'Quant Speed', subject: 'Quant', ts: Date.now() },
      ],
    },
    calibration: { posture: 'proactive', trustScore: 0.9 },
  });
  assert.ok(evalOut.matchedCount >= 1);

  const policy = evaluateProactiveIntervention({
    candidate: evalOut.results[0].candidate,
    calibration: { posture: 'proactive', trustScore: 0.9 },
  });
  assert.equal(policy.decision, 'INTERVENE_NOW');

  const updated = recordInterventionFeedback({ posture: 'balanced', trustScore: 0.7 }, 'accepted');
  assert.ok(updated.trustScore > 0.7);
});

test('Agent runtime sanitizes tokens, parses artifacts, and validates tool approvals', async () => {
  const parsed = parseArtifacts('Here <kb-artifact title="Chart" type="html"><div>hi</div></kb-artifact>');
  assert.equal(parsed.artifacts.length, 1);
  assert.equal(parsed.artifacts[0].title, 'Chart');

  const clean = sanitizeCheckpointTokens({ access_token: 'secret-123', cap: 'cap_ok_1', nested: { apiKey: 'xyz' } });
  assert.equal(clean.access_token, '[REDACTED]');
  assert.equal(clean.nested.apiKey, '[REDACTED]');

  const gateFail = await validateAndAuthorizeToolApprovalCore({
    jobId: 'j1',
    expectedApprovalId: 'ap1',
    body: { approvalId: 'ap2', approved: true },
  });
  assert.equal(gateFail.ok, false);
  assert.equal(gateFail.status, 409);
});

test('Agent loop compaction and managed harness complete multi-turn tool loop', async () => {
  const rep = evaluateRepeatToolCalls({
    history: [['search_kb:{"a":1}'], ['search_kb:{"a":1}']],
    calls: [{ name: 'search_kb', args: { a: 1 } }],
    threshold: 3,
  });
  assert.equal(rep.repeated, true);

  const offloaded = offloadLargeToolOutputs(
    [
      { role: 'user', parts: [{ text: 'go' }] },
      { role: 'user', parts: [{ functionResponse: { name: 'read_file', response: { content: 'X'.repeat(1600) } } }] },
    ],
    { thresholdBytes: 1024, workspaceId: 'ws1' }
  );
  assert.ok(offloaded.artifacts.length >= 1);

  const longTurns = [
    { role: 'user', parts: [{ text: 'start task' }] },
    ...Array.from({ length: 8 }, (_, idx) => ({
      role: idx % 2 === 0 ? 'model' : 'user',
      parts: [{ text: `turn ${idx} ` + 'B'.repeat(400) }],
    })),
    { role: 'user', parts: [{ text: 'latest question' }] },
  ];
  const compacted = await prepareCompactedLoopContext({
    contents: longTurns,
    turnThreshold: 6,
    byteThreshold: 500,
    keepRecentTurns: 4,
  });
  assert.equal(compacted.compacted, true);

  let stepCount = 0;
  const loopRes = await runManagedToolLoop({
    keys: ['test-key'],
    contents: [{ role: 'user', parts: [{ text: 'Hello' }] }],
    generateRound: async () => {
      stepCount += 1;
      if (stepCount === 1) {
        const fc = { name: 'echo_tool', args: { v: 1 } };
        return {
          functionCalls: [fc],
          content: { role: 'model', parts: [{ functionCall: fc }] },
        };
      }
      return { text: 'Final Answer' };
    },
    executeCallBatch: async ({ calls }: any) => ({
      paused: false,
      responseParts: calls.map((c: any) => ({
        functionResponse: { name: c.name, response: { ok: true, echoed: c.args.v } },
      })),
    }),
    toolDeclarations: [{ name: 'echo_tool', description: 'Echo' }],
  });
  assert.equal(loopRes.completed, true);
  assert.equal(loopRes.text, 'Final Answer');
  assert.equal(stepCount, 2);
});
