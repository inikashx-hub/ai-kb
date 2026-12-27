import test from 'node:test';
import assert from 'node:assert/strict';
import { DatabaseSync } from 'node:sqlite';

import {
  RECAP_EDGE_TYPES,
  RECAP_GRAPH_VERSION,
  RECAP_NODE_KINDS,
  buildOrUpdateContextGraph,
  buildRecapGraphSummary,
  computeTurnDigest61,
  extractFailureRecoveryChains,
  extractTurnSignals,
  normalizeContextGraph,
  scoreNodeTaskRelevance,
  selectContextFromGraph,
} from '../web/lib/recap-context-graph-core.mjs';
import {
  assembleTokenBudgetedMessages,
  buildLoopCheckpoint,
  hydrateCheckpointLoopContents,
  prepareCompactedLoopContext,
} from '../web/lib/agent-loop-core.mjs';
import { runManagedToolLoop } from '../web/lib/managed-agent-harness.mjs';
import { createAgentRunStore } from '../server-runs.mjs';
import workerB2 from '../workers/worker-b2/worker.mjs';
import { WorkspaceDO } from '../workers/worker-workspace/worker.mjs';

function makeTurnPair(toolName, args, resultObj, { callId } = {}) {
  const idPart = callId ? { id: callId } : {};
  return [
    {
      role: 'model',
      parts: [{ functionCall: { ...idPart, name: toolName, args } }],
    },
    {
      role: 'user',
      parts: [
        {
          functionResponse: {
            ...idPart,
            name: toolName,
            response: { result: resultObj },
          },
        },
      ],
    },
  ];
}

function createRecapWorkerHarness({ geminiHandler } = {}) {
  const db = new DatabaseSync(':memory:');
  const pendingWaitUntil = [];
  const wsEvents = [];
  const b2Bucket = new Map();
  const kvStore = new Map();

  const b2Env = {
    B2_ENDPOINT: 's3.us-west-004.backblazeb2.com',
    B2_BUCKET: 'ai-kb-vault-recap-test',
    B2_KEY_ID: 'b2-key',
    B2_APP_KEY: 'b2-secret',
    VAULT_SECRET: 'shared-vault-secret',
    KB_CACHE: {
      async getWithMetadata(key) {
        const entry = kvStore.get(key);
        return entry ? { value: entry.value.slice(0), metadata: { ...entry.metadata } } : { value: null, metadata: null };
      },
      async put(key, value, opts = {}) {
        const buf = value instanceof ArrayBuffer ? value.slice(0) : new TextEncoder().encode(String(value)).buffer;
        kvStore.set(key, { value: buf, metadata: opts.metadata || {} });
      },
      async delete(key) {
        kvStore.delete(key);
      },
    },
    __FETCH_B2: async (url, init) => {
      if (init.method === 'PUT') {
        b2Bucket.set(url, {
          body: new Uint8Array(init.body),
          contentType: init.headers.get('content-type') || 'application/json',
          etag: '"b2-etag"',
        });
        return new Response(null, { status: 200, headers: { ETag: '"b2-etag"' } });
      }
      if (init.method === 'GET') {
        const hit = b2Bucket.get(url);
        if (!hit) return new Response('Not Found', { status: 404 });
        return new Response(hit.body, { status: 200, headers: { 'Content-Type': hit.contentType } });
      }
      return new Response(null, { status: 204 });
    },
  };

  const doCtx = {
    storage: {
      sql: {
        exec(query, ...params) {
          if (params.length === 0 && !/^\s*SELECT\b/i.test(query)) {
            db.exec(query);
            return { toArray: () => [] };
          }
          const stmt = db.prepare(query);
          if (/^\s*SELECT\b/i.test(query)) {
            return { toArray: () => stmt.all(...params) };
          }
          stmt.run(...params);
          return { toArray: () => [] };
        },
      },
      async setAlarm() {},
    },
    waitUntil(p) {
      pendingWaitUntil.push(Promise.resolve(p));
    },
    blockConcurrencyWhile(fn) {
      return fn();
    },
    getWebSockets() {
      return [{
        send(msg) { wsEvents.push(JSON.parse(msg)); },
        deserializeAttachment() { return { clientId: 'tab-recap' }; },
        close() {},
      }];
    },
  };

  const env = {
    WORKSPACE_AUTH_SECRET: 'ws-recap-secret-9999',
    VAULT_SECRET: 'shared-vault-secret',
    GEMINI_API_KEY: 'AIzaTestKeyPrimary',
    PAGES_ORIGIN: 'https://inikashx-hub.github.io/ai-kb',
    B2_VAULT: {
      fetch: req => workerB2.fetch(req, b2Env, { waitUntil: p => pendingWaitUntil.push(Promise.resolve(p)) }),
    },
    __FETCH_GEMINI: geminiHandler,
    __FETCH_PUBLIC: async () => new Response('OK', { status: 200, headers: { 'content-type': 'text/plain' } }),
  };

  const doInstance = new WorkspaceDO(doCtx, env);
  env.WORKSPACE_DO = {
    idFromName(name) { return name; },
    get() { return { fetch: req => doInstance.fetch(req) }; },
  };

  return {
    doInstance,
    db,
    env,
    wsEvents,
    async flush() {
      while (pendingWaitUntil.length) {
        const batch = pendingWaitUntil.splice(0, pendingWaitUntil.length);
        await Promise.allSettled(batch);
      }
    },
  };
}

test('recap-context-graph-core: builds persistent graph, detects error-repair chains, correlates runSteps, and selects context deterministically', () => {
  const contents = [
    { role: 'user', parts: [{ text: 'Fix failing parser in web/parser.mjs and verify tests pass' }] },
    // Turn 1-2: Failure on vm_exec
    ...makeTurnPair('vm_exec', { cmd: 'node', args: ['--test', 'web/parser.mjs'] }, { ok: false, error: 'SyntaxError: Unexpected token at web/parser.mjs:14' }, { callId: 'c1' }),
    // Turn 3-4: Repair via vm_write_file
    ...makeTurnPair('vm_write_file', { path: 'web/parser.mjs', content: 'export const ok = true;' }, { ok: true, bytes: 24, artifactId: 'art_repair_1' }, { callId: 'c2' }),
    // Turn 5-16: Routine unrelated telemetry checks
    ...makeTurnPair('search_kb_hybrid', { query: 'telemetry alpha' }, { ok: true, note: 'ROUTINE_ALPHA' }, { callId: 'c3' }),
    ...makeTurnPair('search_kb_hybrid', { query: 'telemetry beta' }, { ok: true, note: 'ROUTINE_BETA' }, { callId: 'c4' }),
    ...makeTurnPair('search_kb_hybrid', { query: 'telemetry gamma' }, { ok: true, note: 'ROUTINE_GAMMA' }, { callId: 'c5' }),
    ...makeTurnPair('search_kb_hybrid', { query: 'telemetry delta' }, { ok: true, note: 'ROUTINE_DELTA' }, { callId: 'c6' }),
    ...makeTurnPair('search_kb_hybrid', { query: 'telemetry epsilon' }, { ok: true, note: 'ROUTINE_EPSILON' }, { callId: 'c7' }),
    ...makeTurnPair('search_kb_hybrid', { query: 'telemetry zeta' }, { ok: true, note: 'ROUTINE_ZETA' }, { callId: 'c8' }),
  ];

  const runSteps = [
    { seq: 1, round: 0, kind: 'tool', toolName: 'vm_exec', status: 'error', summary: 'SyntaxError in web/parser.mjs', evidenceHash: 'evhash_1' },
    { seq: 2, round: 1, kind: 'tool', toolName: 'vm_write_file', status: 'done', summary: 'Updated web/parser.mjs', evidenceHash: 'evhash_2' },
  ];

  const graph = buildOrUpdateContextGraph(contents, {
    runId: 'run-recap-unit-1',
    ropeRootHash: 'rope_root_abc',
    runSteps,
  });

  assert.equal(graph.version, RECAP_GRAPH_VERSION);
  assert.equal(graph.runId, 'run-recap-unit-1');
  assert.equal(graph.stats.nodeCount, contents.length);
  assert.equal(graph.nodes[0].kind, RECAP_NODE_KINDS.GOAL);
  assert.ok(graph.nodes[2].hasError);
  assert.ok(graph.nodes[3].isRepair);
  assert.ok(graph.nodes[4].artifactIds.includes('art_repair_1'));
  assert.equal(graph.nodes[1].stepSeq, 1);
  assert.equal(graph.nodes[1].evidenceHash, 'evhash_1');
  assert.equal(computeTurnDigest61(contents[0]), graph.nodes[0].turnHash);

  const callResponseEdges = graph.edges.filter(e => e.type === RECAP_EDGE_TYPES.CALL_RESPONSE);
  assert.ok(callResponseEdges.length >= 8);
  const errorRepairEdges = graph.edges.filter(e => e.type === RECAP_EDGE_TYPES.ERROR_REPAIR);
  assert.ok(errorRepairEdges.length >= 1);
  const fileEdges = graph.edges.filter(e => e.type === RECAP_EDGE_TYPES.FILE_RESOURCE);
  assert.ok(fileEdges.length >= 1);

  const chains = extractFailureRecoveryChains(graph);
  assert.equal(chains.length, 1);
  assert.equal(chains[0].failedCallIdx, 1);
  assert.equal(chains[0].errorIdx, 2);
  assert.equal(chains[0].repairCallIdx, 3);
  assert.equal(chains[0].repairResponseIdx, 4);
  assert.equal(chains[0].resolved, true);

  // Incremental update with one more turn batch preserves stable digests
  const extended = [
    ...contents,
    ...makeTurnPair('vm_exec', { cmd: 'node', args: ['--test', 'web/parser.mjs'] }, { ok: true, passed: 5 }, { callId: 'c9' }),
  ];
  const updatedGraph = buildOrUpdateContextGraph(extended, { existingGraph: graph, runId: 'run-recap-unit-1', runSteps });
  assert.equal(updatedGraph.stats.nodeCount, extended.length);
  assert.equal(updatedGraph.nodes[0].turnHash, graph.nodes[0].turnHash);
  assert.ok(scoreNodeTaskRelevance(updatedGraph.nodes[3], 'verify web/parser.mjs fix') > scoreNodeTaskRelevance(updatedGraph.nodes[5], 'verify web/parser.mjs fix'));

  // Deterministic selection under a tight keepRecentTurns window keeps Turn 0, error-repair chain (1..4), and recent tail
  const sel = selectContextFromGraph({
    contents: extended,
    graph: updatedGraph,
    taskQuery: 'verify web/parser.mjs fix',
    keepRecentTurns: 4,
    maxTokens: 1200,
  });

  assert.equal(sel.selectedIndices[0], 0);
  assert.ok(sel.selectedIndices.includes(1));
  assert.ok(sel.selectedIndices.includes(2));
  assert.ok(sel.selectedIndices.includes(3));
  assert.ok(sel.selectedIndices.includes(4));
  assert.ok(sel.preservedErrorChainIds.includes(chains[0].chainId));

  // Verify strict user/model role alternation in sel.contents
  for (let i = 1; i < sel.contents.length; i++) {
    assert.notEqual(sel.contents[i].role, sel.contents[i - 1].role);
  }
  const summary = buildRecapGraphSummary({
    graph: updatedGraph,
    contents: extended,
    droppedIndices: sel.droppedIndices,
    preservedChainIds: sel.preservedErrorChainIds,
  });
  assert.ok(summary.includes('<session-summary>'));
  assert.ok(summary.includes('Preserved failure-recovery chains'));

  const signals = extractTurnSignals(extended[2]);
  assert.equal(signals.hasError, true);
  assert.ok(signals.filePaths.some(p => p.includes('web/parser.mjs')));

  const normalized = normalizeContextGraph(updatedGraph, 'run-recap-unit-1');
  assert.equal(normalized.nodes.length, updatedGraph.nodes.length);
});

test('agent-loop-core: recap_graph skips LLM calls, recap_hybrid falls back on slow/hanging summarizeFn, and checkpoints round-trip recapGraph', async () => {
  const turns = [{ role: 'user', parts: [{ text: 'Debug config loader in server.js' }] }];
  // Early failure + repair
  turns.push(...makeTurnPair('read_file', { path: 'server.js' }, { ok: false, error: 'ENOENT: old_config.json missing' }, { callId: 'err1' }));
  turns.push(...makeTurnPair('write_file', { path: 'old_config.json', content: '{}' }, { ok: true, artifactId: 'art_cfg_1' }, { callId: 'fix1' }));
  // Many intermediate turns to trigger compaction
  for (let i = 0; i < 14; i++) {
    turns.push(...makeTurnPair('search_kb_hybrid', { query: `noise-${i}` }, { ok: true, note: `NOISE_${i}_${'x'.repeat(200)}` }, { callId: `n_${i}` }));
  }

  // 1. recap_graph mode: zero LLM calls
  let llmCalls = 0;
  const zeroLlmRes = await prepareCompactedLoopContext({
    contents: turns,
    runId: 'run-recap-zerollm',
    compactionMode: 'recap_graph',
    turnThreshold: 14,
    keepRecentTurns: 4,
    taskQuery: 'verify old_config.json in server.js',
    summarizeFn: async () => {
      llmCalls++;
      return { model: 'gemini-3.5-flash-lite', text: 'SHOULD_NOT_BE_CALLED' };
    },
  });

  assert.equal(llmCalls, 0);
  assert.equal(zeroLlmRes.compacted, true);
  assert.equal(zeroLlmRes.recapUsed, true);
  assert.equal(zeroLlmRes.llmCompactionSkipped, true);
  assert.equal(zeroLlmRes.compactorModel, 'recap-context-graph');
  assert.ok(zeroLlmRes.recapGraph && zeroLlmRes.recapGraph.nodes.length === turns.length);
  const serializedZero = JSON.stringify(zeroLlmRes.contents);
  assert.ok(serializedZero.includes('ENOENT: old_config.json missing'), 'Early failure must be preserved by ReCAP selector');
  assert.ok(serializedZero.includes('art_cfg_1'), 'Early repair response must be preserved by ReCAP selector');
  for (let i = 1; i < zeroLlmRes.contents.length; i++) {
    assert.notEqual(zeroLlmRes.contents[i].role, zeroLlmRes.contents[i - 1].role);
  }

  // 2. recap_hybrid mode with hanging summarizeFn hits bounded timeout cleanly and falls back to ReCAP
  const t0 = Date.now();
  const timeoutFallbackRes = await prepareCompactedLoopContext({
    contents: turns,
    runId: 'run-recap-timeout',
    compactionMode: 'recap_hybrid',
    compactionTimeoutMs: 45,
    turnThreshold: 14,
    keepRecentTurns: 4,
    taskQuery: 'verify old_config.json in server.js',
    summarizeFn: async () => new Promise(() => {}), // Never resolves
  });
  const elapsed = Date.now() - t0;

  assert.ok(elapsed < 1000, `Expected quick timeout fallback, got ${elapsed}ms`);
  assert.equal(timeoutFallbackRes.compacted, true);
  assert.equal(timeoutFallbackRes.recapUsed, true);
  assert.equal(timeoutFallbackRes.llmFallbackToRecap, true);
  assert.equal(timeoutFallbackRes.compactorModel, 'recap-context-graph');
  assert.ok(timeoutFallbackRes.compactionSummary.includes('<session-summary>'));
  assert.ok(JSON.stringify(timeoutFallbackRes.contents).includes('ENOENT: old_config.json missing'));

  // 3. assembleTokenBudgetedMessages preserves error/repair turns when tightening token budget
  const budgeted = assembleTokenBudgetedMessages(turns, {
    maxTokens: 1500,
    taskQuery: 'old_config.json repair check',
  });
  assert.ok(budgeted.recapGraph);
  assert.ok(budgeted.stats.recapPreservedErrorChains >= 1);
  assert.ok(JSON.stringify(budgeted.contents).includes('old_config.json'));

  // 4. Checkpoint round-trip preserves recapGraph
  const cp = buildLoopCheckpoint({
    jobId: 'job_recap_1',
    runId: 'run-recap-cp',
    loopContents: timeoutFallbackRes.contents,
    recapGraph: timeoutFallbackRes.recapGraph,
    compactionSummary: timeoutFallbackRes.compactionSummary,
    round: 4,
  });
  assert.ok(cp.recapGraph && cp.recapGraph.nodes.length === turns.length);
  const hydrated = hydrateCheckpointLoopContents(cp);
  assert.ok(hydrated.recapGraph && hydrated.recapGraph.nodes.length === turns.length);
});

test('managed-agent-harness: ReCAP preserves early error-repair chains across multi-round compaction even when summarizeHistory stalls', async () => {
  const compactionEvents = [];
  const checkpoints = [];
  const observedFinalRoundTurns = [];
  let roundSeen = 0;

  const res = await runManagedToolLoop({
    keys: ['AIzaTestRecap'],
    primaryModel: 'gemini-3.8-flash',
    fallbackModels: [],
    contents: [{ role: 'user', parts: [{ text: 'Investigate db migration error in src/migrate.mjs and run verification' }] }],
    maxRounds: 12,
    compactionTurnThreshold: 12,
    compactionRecentTurns: 4,
    compactionMode: 'recap_hybrid',
    compactionTimeoutMs: 40,
    runId: 'run-harness-recap-1',
    runSteps: [
      { seq: 1, round: 0, kind: 'tool', toolName: 'vm_exec', status: 'error', summary: 'Migration failed at table users', evidenceHash: 'ev1' },
      { seq: 2, round: 1, kind: 'tool', toolName: 'vm_write_file', status: 'done', summary: 'Fixed src/migrate.mjs', evidenceHash: 'ev2' },
    ],
    summarizeHistory: async () => new Promise(() => {}), // Simulate stalled LLM compactor
    onContextCompacted: evt => compactionEvents.push(evt),
    onRoundCheckpoint: cp => checkpoints.push(cp),
    generateRound: async ({ round, contents }) => {
      roundSeen = round;
      if (round === 0) {
        return {
          content: { role: 'model', parts: [{ functionCall: { id: 'm1', name: 'vm_exec', args: { cmd: 'node', args: ['src/migrate.mjs'] } } }] },
          functionCalls: [{ id: 'm1', name: 'vm_exec', args: { cmd: 'node', args: ['src/migrate.mjs'] } }],
          text: '',
        };
      }
      if (round === 1) {
        return {
          content: { role: 'model', parts: [{ functionCall: { id: 'm2', name: 'vm_write_file', args: { path: 'src/migrate.mjs', content: 'CREATE TABLE IF NOT EXISTS users;' } } }] },
          functionCalls: [{ id: 'm2', name: 'vm_write_file', args: { path: 'src/migrate.mjs', content: 'CREATE TABLE IF NOT EXISTS users;' } }],
          text: '',
        };
      }
      if (round >= 2 && round < 8) {
        return {
          content: { role: 'model', parts: [{ functionCall: { id: `q_${round}`, name: 'search_kb_hybrid', args: { query: `background step ${round}` } } }] },
          functionCalls: [{ id: `q_${round}`, name: 'search_kb_hybrid', args: { query: `background step ${round}` } }],
          text: '',
        };
      }
      observedFinalRoundTurns.push(...contents);
      return { content: null, functionCalls: [], text: 'All checks done.' };
    },
    executeCallBatch: async ({ calls }) => ({
      paused: false,
      responseParts: calls.map(fc => {
        if (fc.name === 'vm_exec') {
          return {
            functionResponse: {
              id: fc.id,
              name: fc.name,
              response: { result: { ok: false, error: 'SQLITE_ERROR: duplicate column email in src/migrate.mjs' } },
            },
          };
        }
        if (fc.name === 'vm_write_file') {
          return {
            functionResponse: {
              id: fc.id,
              name: fc.name,
              response: { result: { ok: true, path: 'src/migrate.mjs', artifactId: 'art_migrate_fix' } },
            },
          };
        }
        return {
          functionResponse: {
            id: fc.id,
            name: fc.name,
            response: { result: { ok: true, snippet: `routine_${fc.id}_${'y'.repeat(1200)}` } },
          },
        };
      }),
    }),
    streamFinalAnswer: async () => 'Migration error fixed and verified via ReCAP context.',
  });

  assert.equal(res.completed, true);
  assert.ok(roundSeen >= 8);
  assert.ok(compactionEvents.length >= 1);
  assert.equal(compactionEvents[0].llmFallbackToRecap, true);
  assert.equal(compactionEvents[0].compactorModel, 'recap-context-graph');
  assert.ok(res.recapGraph && res.recapGraph.nodes.length > 0);
  assert.ok(checkpoints.some(cp => cp.recapGraph && cp.recapGraph.edges.some(e => e.type === RECAP_EDGE_TYPES.ERROR_REPAIR)));

  const finalSerialized = JSON.stringify(observedFinalRoundTurns);
  assert.ok(finalSerialized.includes('SQLITE_ERROR: duplicate column email in src/migrate.mjs'));
  assert.ok(finalSerialized.includes('art_migrate_fix'));
});

test('server-runs: persists recap_graph_json and reconstructs context graph from steps/checkpoint via getRunContextGraph', () => {
  const store = createAgentRunStore({ dbPath: ':memory:' });
  try {
    const loopContents = [
      { role: 'user', parts: [{ text: 'Check telemetry script' }] },
      ...makeTurnPair('vm_exec', { cmd: 'node', args: ['check.mjs'] }, { ok: false, error: 'ReferenceError: foo is not defined' }, { callId: 'e1' }),
      ...makeTurnPair('vm_write_file', { path: 'check.mjs', content: 'export const foo = 1;' }, { ok: true, path: 'check.mjs' }, { callId: 'f1' }),
    ];

    const run = store.createRun({
      runId: 'run-server-recap-1',
      jobId: 'job-recap-srv-1',
      threadId: 'thread-srv-1',
      workspaceId: 'default',
      status: 'running',
      checkpoint: { loopContents },
    });
    assert.ok(run);

    store.appendStep('run-server-recap-1', {
      round: 0,
      kind: 'tool',
      toolName: 'vm_exec',
      status: 'error',
      summary: 'ReferenceError in check.mjs',
    });
    store.appendStep('run-server-recap-1', {
      round: 1,
      kind: 'tool',
      toolName: 'vm_write_file',
      status: 'done',
      summary: 'Patched check.mjs',
    });

    // 1. Reconstruction before explicit recapGraph persistence
    const reconstructed = store.getRunContextGraph('run-server-recap-1');
    assert.equal(reconstructed.ok, true);
    assert.equal(reconstructed.source, 'reconstructed');
    assert.equal(reconstructed.graph.nodes.length, loopContents.length);
    assert.ok(reconstructed.graph.edges.some(e => e.type === RECAP_EDGE_TYPES.ERROR_REPAIR));

    // 2. Explicit persistence via updateRunState
    store.updateRunState('run-server-recap-1', 'completed', {
      recapGraph: reconstructed.graph,
      text: 'Done',
    });

    const loadedRun = store.getRun('run-server-recap-1');
    assert.ok(loadedRun.recapGraph && loadedRun.recapGraph.nodes.length === loopContents.length);

    const persisted = store.getRunContextGraph('run-server-recap-1');
    assert.equal(persisted.ok, true);
    assert.equal(persisted.source, 'persisted');
    assert.equal(persisted.graph.runId, 'run-server-recap-1');
    assert.ok(persisted.graph.edges.some(e => e.type === RECAP_EDGE_TYPES.ERROR_REPAIR));
  } finally {
    store.close();
  }
});

test('WorkspaceDO: persists recap_graph_json and exposes GET /api/edge/runs/:runId/context-graph', async () => {
  const harness = createRecapWorkerHarness({
    geminiHandler: async () =>
      new Response(
        JSON.stringify({
          candidates: [{ content: { parts: [{ text: 'Worker ReCAP reply completed.' }] } }],
        }),
        { status: 200, headers: { 'Content-Type': 'application/json' } }
      ),
  });

  // Create durable run via DO API & update it with a ReCAP graph + steps
  const jobId = 'worker-recap-test-1';
  const expectedRunId = `run-${jobId}`;
  const ensuredId = harness.doInstance.ensureDurableRunForJob({
    jobId,
    threadId: 'thread-worker-1',
    kind: 'chat',
    sandboxMode: 'cloud_vm',
    primaryModel: 'gemini-3.8-flash',
  });
  assert.equal(ensuredId, expectedRunId);

  const turns = [
    { role: 'user', parts: [{ text: 'Fix worker parser bug' }] },
    ...makeTurnPair('wasm_run_js', { code: 'throw new Error("boom")' }, { ok: false, error: 'Error: boom' }, { callId: 'w1' }),
    ...makeTurnPair('wasm_run_js', { code: 'return 42' }, { ok: true, stdout: '42' }, { callId: 'w2' }),
  ];
  const graph = buildOrUpdateContextGraph(turns, { runId: ensuredId });

  harness.doInstance.updateDurableRun(ensuredId, 'completed', {
    currentRound: 2,
    partialText: 'Fixed parser bug.',
    recapGraph: graph,
    compactionSummary: buildRecapGraphSummary({ graph, contents: turns }),
  });

  const fetchedRun = harness.doInstance.getDurableRun(ensuredId, { includeSteps: true });
  assert.ok(fetchedRun.recapGraph && fetchedRun.recapGraph.nodes.length === turns.length);

  // Verify HTTP endpoint GET /api/edge/runs/:runId/context-graph
  const req = new Request(`https://worker.example/api/edge/runs/${ensuredId}/context-graph`, { method: 'GET' });
  const resp = await harness.doInstance.fetch(req);
  assert.equal(resp.status, 200);
  const body = await resp.json();
  assert.equal(body.ok, true);
  assert.equal(body.runId, ensuredId);
  assert.equal(body.source, 'persisted');
  assert.equal(body.graph.nodes.length, turns.length);
  assert.ok(body.graph.edges.some(e => e.type === RECAP_EDGE_TYPES.ERROR_REPAIR));
});
