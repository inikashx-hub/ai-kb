import test from 'node:test';
import assert from 'node:assert/strict';
import { DatabaseSync } from 'node:sqlite';
import {
  buildLoopCheckpoint,
  offloadLargeToolOutputs,
  prepareCompactedLoopContext,
} from '../web/lib/agent-loop-core.mjs';
import {
  createCooldownTracker,
  buildTextModelAttemptSequence,
} from '../web/lib/gemini-cascade-core.mjs';
import { runManagedToolLoop } from '../web/lib/managed-agent-harness.mjs';
import { createBackgroundJobStore } from '../server-jobs.mjs';
import { createAgentRunStore } from '../server-runs.mjs';
import worker, { WorkspaceDO } from '../workers/worker-workspace/worker.mjs';

function createWorkerHarness({ envOverrides = {}, db = null, geminiHandler = null } = {}) {
  const sqlite = db || new DatabaseSync(':memory:');
  const pendingWaitUntil = [];
  const wsEvents = [];
  const mockSockets = [
    {
      send(msg) {
        try {
          wsEvents.push(JSON.parse(msg));
        } catch {}
      },
      deserializeAttachment() {
        return { clientId: 'test-client', isBrowserClient: false };
      },
      close() {},
    },
  ];
  let nextAlarmMs = null;

  const doCtx = {
    storage: {
      sql: {
        exec(query, ...params) {
          if (/^\s*(SELECT|PRAGMA)\b/i.test(query)) {
            const stmt = sqlite.prepare(query);
            return { toArray: () => stmt.all(...params) };
          }
          if (params.length === 0) {
            sqlite.exec(query);
            return { toArray: () => [] };
          }
          const stmt = sqlite.prepare(query);
          stmt.run(...params);
          return { toArray: () => [] };
        },
      },
      async setAlarm(ms) {
        nextAlarmMs = ms;
      },
    },
    waitUntil(p) {
      pendingWaitUntil.push(Promise.resolve(p));
    },
    blockConcurrencyWhile(fn) {
      const p = Promise.resolve(fn());
      pendingWaitUntil.push(p);
      return p;
    },
    getWebSockets() {
      return mockSockets;
    },
  };

  const env = {
    WORKSPACE_AUTH_SECRET: 'ws-secret-harness',
    GEMINI_API_KEY: 'AIzaTestKeyZero',
    GEMINI_API_KEY_1: 'AIzaTestKeyOne',
    __FETCH_GEMINI: geminiHandler || (async () => makeSseTextResponse('ok')),
    ...envOverrides,
  };

  const doInstance = new WorkspaceDO(doCtx, env);
  env.WORKSPACE_DO = {
    idFromName(name) {
      return name;
    },
    get() {
      return {
        fetch: req => doInstance.fetch(req),
      };
    },
  };

  return {
    sqlite,
    env,
    doInstance,
    wsEvents,
    getNextAlarmMs: () => nextAlarmMs,
    async flush() {
      while (pendingWaitUntil.length) {
        const batch = pendingWaitUntil.splice(0, pendingWaitUntil.length);
        await Promise.allSettled(batch);
      }
    },
  };
}

function makeSseTextResponse(text) {
  const enc = new TextEncoder();
  const stream = new ReadableStream({
    start(controller) {
      const payload = JSON.stringify({ candidates: [{ content: { parts: [{ text }] } }] });
      controller.enqueue(enc.encode(`data: ${payload}\n\n`));
      controller.enqueue(enc.encode('data: [DONE]\n\n'));
      controller.close();
    },
  });
  return new Response(stream, { status: 200, headers: { 'Content-Type': 'text/event-stream' } });
}

function makeGeminiFunctionCallJson(name, args) {
  return new Response(
    JSON.stringify({
      candidates: [
        {
          content: {
            role: 'model',
            parts: [{ functionCall: { name, args } }],
          },
        },
      ],
    }),
    { status: 200, headers: { 'Content-Type': 'application/json' } }
  );
}

function makeGeminiTextJson(text) {
  return new Response(
    JSON.stringify({
      candidates: [
        {
          content: {
            role: 'model',
            parts: [{ text }],
          },
        },
      ],
    }),
    { status: 200, headers: { 'Content-Type': 'application/json' } }
  );
}

test('agent-loop-core: two-stage compaction offloads >8KB tool outputs and performs rolling summary without splitting call/response pairs', async () => {
  const turns = [{ role: 'user', parts: [{ text: 'Initial research prompt' }] }];
  const bigOutput = 'DETAIL_HEADER\n' + 'Z'.repeat(12_000) + '\nDETAIL_TAIL';

  for (let i = 0; i < 16; i++) {
    turns.push({
      role: 'model',
      parts: [{ functionCall: { name: 'search_kb_hybrid', args: { query: `topic-${i}` } } }],
    });
    turns.push({
      role: 'user',
      parts: [
        {
          functionResponse: {
            name: 'search_kb_hybrid',
            response: {
              result: i === 2 ? { ok: true, markdown: bigOutput } : { ok: true, note: `compact-${i}` },
            },
          },
        },
      ],
    });
  }

  const savedArtifacts = [];
  let summarizePromptSeen = '';
  const res = await prepareCompactedLoopContext({
    contents: turns,
    runId: 'run-compact-1',
    turnThreshold: 20,
    keepRecentTurns: 8,
    thresholdBytes: 8192,
    saveArtifactFn: async art => {
      savedArtifacts.push(art);
    },
    summarizeFn: async ({ prompt }) => {
      summarizePromptSeen = prompt;
      return {
        model: 'gemini-3.5-flash-lite',
        text: '<session-summary>\nGoal: Initial research prompt\nArtifact: preserved [[OFFLOAD]] reference\n</session-summary>',
      };
    },
  });

  assert.equal(res.offloadedCount, 1);
  assert.equal(savedArtifacts.length, 1);
  assert.ok(res.savedBytes > 8000);
  assert.equal(res.compacted, true);
  assert.equal(res.compactorModel, 'gemini-3.5-flash-lite');
  assert.ok(summarizePromptSeen.includes('topic-2'));
  assert.ok(res.contents[0].parts[0].text.includes('Initial research prompt'));
  const summaryIdx = res.contents.findIndex(t => t.parts?.[0]?.text?.includes('<session-summary>'));
  assert.ok(summaryIdx >= 1);
  // Ensure tail does not start with an orphaned functionResponse without its preceding model functionCall
  const firstTailTurn = res.contents[summaryIdx + 1];
  assert.equal(firstTailTurn.role, 'model');
  assert.ok(firstTailTurn.parts.some(p => Boolean(p.functionCall)));
  for (let i = 1; i < res.contents.length; i++) {
    assert.notEqual(res.contents[i].role, res.contents[i - 1].role, 'Strict user/model alternation must hold after compaction');
  }

  // Verify deterministic fallback when LLM summary throws
  const fallbackRes = await prepareCompactedLoopContext({
    contents: turns,
    turnThreshold: 20,
    keepRecentTurns: 8,
    summarizeFn: async () => {
      throw new Error('Summarizer unavailable');
    },
  });
  assert.equal(fallbackRes.compacted, true);
  assert.ok(fallbackRes.compactionSummary.includes('<session-summary>'));
  assert.ok(fallbackRes.compactionSummary.includes('search_kb_hybrid'));
});

test('managed-agent-harness: mid-run 429 cascade after Round 1 preserves completed tool output and continues from Round 2 (never restarts Round 0)', async () => {
  const tracker = createCooldownTracker();
  const modelFallbackEvents = [];
  const checkpoints = [];
  const toolExecRounds = [];
  const generationAttempts = [];

  const result = await runManagedToolLoop({
    keys: ['AIzaKey0', 'AIzaKey1'],
    primaryModel: 'gemini-4-hydrogen',
    fallbackModels: ['gemini-3.8-flash'],
    cooldownTracker: tracker,
    contents: [{ role: 'user', parts: [{ text: 'Compute telemetry then summarize' }] }],
    maxRounds: 8,
    onModelFallback: info => modelFallbackEvents.push(info),
    onRoundCheckpoint: cp => checkpoints.push(cp),
    generateRound: async ({ step, round, contents }) => {
      generationAttempts.push({ model: step.model, keyIdx: step.idx, round, turnCount: contents.length });
      if (round === 0 && step.model === 'gemini-4-hydrogen' && step.idx === 0) {
        return {
          content: { role: 'model', parts: [{ functionCall: { name: 'search_kb_hybrid', args: { query: 'telemetry' } } }] },
          functionCalls: [{ id: 'c1', name: 'search_kb_hybrid', args: { query: 'telemetry' } }],
          text: '',
        };
      }
      if (round === 1 && step.model === 'gemini-4-hydrogen' && step.idx === 0) {
        const err = new Error('RESOURCE_EXHAUSTED: 429 quota exceeded');
        err.status = 429;
        throw err;
      }
      // Recovered key/model MUST see Round 0 tool result already in contents and MUST be called at round === 1
      assert.equal(round, 1);
      assert.ok(JSON.stringify(contents).includes('TELEMETRY_VERIFIED_OK'));
      return {
        content: null,
        functionCalls: [],
        text: 'Final synthesized answer using verified telemetry.',
      };
    },
    executeCallBatch: async ({ calls, round }) => {
      toolExecRounds.push({ round, name: calls[0].name });
      return {
        paused: false,
        responseParts: [
          {
            functionResponse: {
              name: calls[0].name,
              response: { result: { ok: true, value: 'TELEMETRY_VERIFIED_OK' } },
            },
          },
        ],
      };
    },
  });

  assert.equal(result.completed, true);
  assert.equal(result.round, 1);
  assert.equal(result.text, 'Final synthesized answer using verified telemetry.');
  assert.deepEqual(toolExecRounds, [{ round: 0, name: 'search_kb_hybrid' }]);
  assert.equal(checkpoints.length, 1);
  assert.equal(checkpoints[0].round, 1);
  assert.equal(modelFallbackEvents.length, 1);
  assert.equal(modelFallbackEvents[0].round, 1);
  assert.equal(generationAttempts[0].round, 0);
  assert.equal(generationAttempts[2].round, 1);
});

test('managed-agent-harness: post-approval resume falls back cleanly on transient 503 without losing approved tool execution', async () => {
  const tracker = createCooldownTracker();
  const approvedCalls = [];

  const result = await runManagedToolLoop({
    keys: ['AIzaKeyA', 'AIzaKeyB'],
    primaryModel: 'gemini-4-hydrogen',
    fallbackModels: ['gemini-3.8-flash'],
    cooldownTracker: tracker,
    contents: [
      { role: 'user', parts: [{ text: 'Write project note' }] },
      { role: 'model', parts: [{ functionCall: { name: 'ws_drive_write', args: { name: 'doc' } } }] },
    ],
    round: 0,
    pendingCall: { id: 'p1', name: 'ws_drive_write', args: { name: 'doc' } },
    forceDecision: 'approve',
    executeCallBatch: async ({ calls, isFirstResumed, forceDecision }) => {
      assert.equal(isFirstResumed, true);
      assert.equal(forceDecision, 'approve');
      approvedCalls.push(calls[0].name);
      return {
        paused: false,
        responseParts: [
          { functionResponse: { name: 'ws_drive_write', response: { result: { ok: true, fileId: 'file_99' } } } },
        ],
      };
    },
    generateRound: async ({ step, round, contents }) => {
      assert.equal(round, 1);
      assert.ok(JSON.stringify(contents).includes('file_99'));
      if (step.model === 'gemini-4-hydrogen' && step.idx === 0) {
        const err = new Error('503 Service Unavailable');
        err.status = 503;
        throw err;
      }
      return { functionCalls: [], text: 'Saved document file_99 after fallback recovery.' };
    },
  });

  assert.equal(result.completed, true);
  assert.deepEqual(approvedCalls, ['ws_drive_write']);
  assert.equal(result.text, 'Saved document file_99 after fallback recovery.');
});

test('cooldown tracker persistence via server-runs runtime_kv_state survives full rehydration', () => {
  const store = createAgentRunStore({ dbPath: ':memory:' });
  try {
    let fakeNow = 1_700_000_000_000;
    const tracker1 = createCooldownTracker({
      nowFn: () => fakeNow,
      persistFn: state => store.setRuntimeKv('gemini_cooldowns', state),
    });
    const keys = ['AIzaK0', 'AIzaK1'];
    tracker1.syncKeys(keys);
    tracker1.markPairCooldown('gemini-4-hydrogen', 0);
    tracker1.setPreferredKeyIndex(1);

    // Rehydrate on a brand-new tracker from SQLite runtime_kv_state
    const saved = store.getRuntimeKv('gemini_cooldowns');
    const tracker2 = createCooldownTracker({
      initialState: saved,
      nowFn: () => fakeNow + 5000,
    });
    const attempts = buildTextModelAttemptSequence({
      keys,
      preferredKeyIndex: tracker2.getPreferredKeyIndex(),
      primaryModel: 'gemini-4-hydrogen',
      fallbackModels: ['gemini-3.8-flash'],
      skippedModels: tracker2.getSkippedModels(),
      cooldownPairs: tracker2.getCooldownPairs(),
      disabledKeys: tracker2.getDisabledKeySet(keys),
    });
    // Key 1 must come first for primary model because Key 0 is still in persisted cooldown
    assert.equal(attempts[0].idx, 1);
    assert.equal(attempts[0].model, 'gemini-4-hydrogen');
  } finally {
    store.close();
  }
});

test('server-jobs: capacity eviction never deletes or aborts running/queued/waiting_approval jobs, and restart converts checkpointed running job to paused_resumable', () => {
  const db = new DatabaseSync(':memory:');
  const store1 = createBackgroundJobStore({ db, maxJobs: 3 });
  const jRunning = store1.createJob({ jobId: 'job_active_run', status: 'running' });
  const jQueued = store1.createJob({ jobId: 'job_queued_1', status: 'queued' });
  const jDone = store1.createJob({ jobId: 'job_settled_1', status: 'running' });
  store1.finishJob(jDone.jobId, { model: 'gemini-4-hydrogen' });

  const cp = buildLoopCheckpoint({
    jobId: jRunning.jobId,
    round: 2,
    model: 'gemini-4-hydrogen',
    loopContents: [{ role: 'user', parts: [{ text: 'hello' }] }],
  });
  store1.checkpointJob(jRunning.jobId, cp);

  // Adding a 4th job at maxJobs: 3 evicts only the settled job, keeping active + queued untouched
  const jWaiting = store1.createJob({ jobId: 'job_wait_1', status: 'queued' });
  assert.equal(store1.getJob(jDone.jobId), null);
  assert.equal(store1.getJob(jRunning.jobId)?.status, 'running');
  assert.equal(store1.getJob(jQueued.jobId)?.status, 'queued');
  assert.equal(store1.getJob(jWaiting.jobId)?.status, 'queued');
  assert.equal(store1.getAbortSignal(jRunning.jobId)?.aborted, false);

  // Simulate process restart on same SQLite DB
  const store2 = createBackgroundJobStore({ db, maxJobs: 4 });
  const recovered = store2.getJob(jRunning.jobId);
  assert.equal(recovered?.status, 'paused_resumable');
  assert.equal(store2.getJob(jQueued.jobId)?.status, 'queued');
  assert.equal(store2.getResumableJobs().length, 1);
  assert.equal(store2.getResumableJobs()[0].jobId, jRunning.jobId);
  db.close();
});

test('Worker DO integration: persists cooldowns in SQLite across restart, queues excess runs FIFO, reaps stale crashed runs, offloads >8KB artifacts, and supports read_run_artifact + cursor events', async () => {
  const sharedDb = new DatabaseSync(':memory:');
  let callCounter = 0;

  const harness1 = createWorkerHarness({
    db: sharedDb,
    envOverrides: { MAX_CONCURRENT_RUNS: '1' },
    geminiHandler: async (url, init) => {
      callCounter += 1;
      const body = JSON.parse(String(init?.body || '{}'));
      const urlStr = String(url);
      // Force Key 0 on gemini-4-hydrogen to return 429 once so cooldown gets persisted
      if (urlStr.includes('gemini-4-hydrogen') && urlStr.includes('key=AIzaTestKeyZero')) {
        return new Response('quota exceeded', { status: 429 });
      }
      const contentsJson = JSON.stringify(body.contents || []);
      // On round 0 of generateContent, invoke vm_read_file on the large seeded workspace file
      if (urlStr.includes(':generateContent') && !urlStr.includes(':streamGenerateContent') && !contentsJson.includes('[[OFFLOAD:') && contentsJson.includes('TRIGGER_BIG_TOOL')) {
        return makeGeminiFunctionCallJson('vm_read_file', { path: 'big-spec.txt' });
      }
      if (urlStr.includes(':generateContent') && contentsJson.includes('[[OFFLOAD:') && !contentsJson.includes('"name":"read_run_artifact"')) {
        // Extract artifactId from marker and call read_run_artifact
        const match = contentsJson.match(/\[\[OFFLOAD:([a-zA-Z0-9_-]+)/);
        const artifactId = match?.[1] || 'missing';
        return makeGeminiFunctionCallJson('read_run_artifact', { artifactId, offsetChars: 0, maxChars: 1000 });
      }
      if (urlStr.includes(':generateContent') && !urlStr.includes(':streamGenerateContent')) {
        return makeGeminiTextJson('Completed after persisted cooldown');
      }
      return makeSseTextResponse('Completed after persisted cooldown');
    },
  });

  const authHeaders = {
    Authorization: 'Bearer ws-secret-harness',
    'Content-Type': 'application/json',
  };

  // Seed a large file (>9.5KB) in workspace_files so vm_read_file triggers >8KB offloading
  const bigMarkdown = 'KB_START ' + 'M'.repeat(9500) + ' KB_END';
  const seedTs = new Date().toISOString();
  harness1.sqlite
    .prepare("INSERT OR REPLACE INTO workspace_files (path, content, bytes, updated_at) VALUES (?, ?, ?, ?)")
    .run('big-spec.txt', bigMarkdown, bigMarkdown.length, seedTs);

  // Start Run 1 with a thread trigger that hits 429 on Key Zero -> falls back -> finishes
  const res1 = await worker.fetch(
    new Request('https://ai-kb.inikashx.workers.dev/api/edge/jobs', {
      method: 'POST',
      headers: authHeaders,
      body: JSON.stringify({
        clientJobId: 'job-res-big-1',
        threadId: 'thr-res-1',
        kind: 'chat',
        primaryModel: 'gemini-4-hydrogen',
        messages: [{ role: 'user', text: 'TRIGGER_BIG_TOOL verify fallback and offload' }],
      }),
    }),
    harness1.env
  );
  assert.equal(res1.status, 202);
  const res1Json = await res1.json();
  assert.ok(res1Json.jobId);
  await harness1.flush();
  // Execute follow-up Worker alarm slice if multi-round tool calls paused at slice boundary
  for (let s = 0; s < 3; s++) {
    const jobState = harness1.doInstance.getJob(res1Json.jobId);
    if (!jobState || jobState.status !== 'running') break;
    await harness1.doInstance.alarm();
    await harness1.flush();
  }
  assert.equal(harness1.doInstance.getJob(res1Json.jobId)?.status, 'done');

  const runId1 = `run-${res1Json.jobId}`;
  // Verify artifacts API lists the offloaded >8KB tool output and serves paged slices
  const artsListRes = await worker.fetch(
    new Request(`https://ai-kb.inikashx.workers.dev/api/edge/runs/${runId1}/artifacts`, { headers: authHeaders }),
    harness1.env
  );
  assert.equal(artsListRes.status, 200);
  const artsList = await artsListRes.json();
  assert.ok(artsList.artifacts.length >= 1, 'Expected >8KB tool output to be saved in run_artifacts');

  const artId = artsList.artifacts[0].artifactId;
  const artSliceRes = await worker.fetch(
    new Request(`https://ai-kb.inikashx.workers.dev/api/edge/runs/${runId1}/artifacts/${artId}?offsetChars=0&maxChars=500`, { headers: authHeaders }),
    harness1.env
  );
  assert.equal(artSliceRes.status, 200);
  const artSlice = await artSliceRes.json();
  assert.equal(artSlice.ok, true);
  assert.equal(artSlice.returnedChars, 500);
  assert.equal(artSlice.hasMore, true);

  // Verify cursor-paginated agent_run_events endpoint returns events cleanly
  const evRes1 = await worker.fetch(
    new Request(`https://ai-kb.inikashx.workers.dev/api/edge/runs/${runId1}/events?format=json&afterSeq=0&limit=2`, { headers: authHeaders }),
    harness1.env
  );
  assert.equal(evRes1.status, 200);
  const evJson1 = await evRes1.json();
  assert.equal(evJson1.events.length, 2);
  const evRes2 = await worker.fetch(
    new Request(`https://ai-kb.inikashx.workers.dev/api/edge/runs/${runId1}/events?format=json&afterSeq=${evJson1.events[1].seq}&limit=50`, { headers: authHeaders }),
    harness1.env
  );
  const evJson2 = await evRes2.json();
  assert.ok(evJson2.events.length >= 1);

  // Simulate DO isolate restart on SAME SQLite DB -> verify persisted cooldown + crashed reaper + FIFO queue
  const oldBeat = Date.now() - 180_000;
  const orphanCp = buildLoopCheckpoint({
    jobId: 'job_orphan_1',
    runId: 'run-job_orphan_1',
    round: 1,
    model: 'gemini-3.8-flash',
    loopContents: [{ role: 'user', parts: [{ text: 'orphan recovery check' }] }],
  });
  harness1.sqlite
    .prepare(
      `INSERT INTO jobs (job_id, thread_id, kind, status, text, model_used, effective_thinking_level, fallback_from, requested_thinking_level, tool_calls_json, added_sources_json, checkpoint_json, error, routine_id, trigger_source, created_at, updated_at, updated_at_ms)
       VALUES (?, ?, 'chat', 'running', '', 'gemini-3.8-flash', 'HIGH', '', 'HIGH', '[]', '[]', ?, '', '', 'manual', ?, ?, ?)`
    )
    .run('job_orphan_1', 'thr-res-1', JSON.stringify(orphanCp), new Date(oldBeat).toISOString(), new Date(oldBeat).toISOString(), oldBeat);
  harness1.sqlite
    .prepare(
      `INSERT INTO agent_runs (run_id, job_id, thread_id, workspace_id, kind, status, sandbox_mode, model_used, current_step, max_steps, slice_rounds, current_round, queue_seq, heartbeat_ms, checkpoint_json, created_at, updated_at, updated_at_ms)
       VALUES ('run-job_orphan_1', 'job_orphan_1', 'thr-res-1', 'default', 'chat', 'running', 'cloud_vm', 'gemini-3.8-flash', 1, 12, 2, 1, 99, ?, ?, ?, ?, ?)`
    )
    .run(oldBeat, JSON.stringify(orphanCp), new Date(oldBeat).toISOString(), new Date(oldBeat).toISOString(), oldBeat);

  const harness2 = createWorkerHarness({
    db: sharedDb,
    envOverrides: { MAX_CONCURRENT_RUNS: '1' },
  });
  await harness2.flush();
  // Verify cooldown state survived DO restart in runtime_kv_state
  const cooldownPairs = harness2.doInstance.cooldownTracker.getCooldownPairs();
  assert.ok(cooldownPairs.has('gemini-4-hydrogen:0'), 'Persisted pair cooldown must survive DO restart');

  // Reap stale run without auto-launching yet -> becomes paused_resumable
  const prePromoteCount = harness2.doInstance.countActiveRunningRuns();
  assert.equal(prePromoteCount, 1);

  // Enqueue two jobs while maxConcurrentRuns=1 and slot occupied by job_orphan_1 -> both enqueue as `queued`
  const q1 = await harness2.doInstance.enqueueOrStartWorkerJob({
    jobId: 'job_fifo_1',
    threadId: 'thr-res-1',
    body: { prompt: 'fifo 1' },
  });
  const q2 = await harness2.doInstance.enqueueOrStartWorkerJob({
    jobId: 'job_fifo_2',
    threadId: 'thr-res-1',
    body: { prompt: 'fifo 2' },
  });
  assert.equal(q1.queued, true);
  assert.equal(q2.queued, true);
  assert.equal(harness2.doInstance.getJob('job_fifo_1')?.status, 'queued');
  assert.equal(harness2.doInstance.getJob('job_fifo_2')?.status, 'queued');

  // Now run wake-up reap + drain (without launching network loop for deterministic assertion)
  const promoted = await harness2.doInstance.reapOrphanedRunsAndDrainQueue({
    staleMs: 60_000,
    launchDrained: false,
  });
  // Orphaned run had a checkpoint, so it transitioned to `paused_resumable` and holds FIFO priority
  assert.equal(harness2.doInstance.getDurableRun('run-job_orphan_1')?.status, 'paused_resumable');
  assert.ok(Array.isArray(promoted));
  sharedDb.close();
});

test('managed-agent-harness: resolveToolDeclarations surfaces newly discovered tools on the very next round', async () => {
  const tracker = createCooldownTracker();
  const activeDecls = [{ name: 'discover_mcp_tools', description: 'Discover more tools' }];
  const roundSeenToolNames = [];

  const result = await runManagedToolLoop({
    keys: ['AIzaKeyDyn'],
    primaryModel: 'gemini-4-hydrogen',
    fallbackModels: [],
    cooldownTracker: tracker,
    contents: [{ role: 'user', parts: [{ text: 'Discover and call a hidden tool' }] }],
    toolDeclarations: activeDecls,
    resolveToolDeclarations: () => [...activeDecls],
    enableFocusTools: false,
    maxRounds: 4,
    generateRound: async ({ round, toolDeclarations }) => {
      roundSeenToolNames.push({ round, names: toolDeclarations.map(d => d.name) });
      if (round === 0) {
        return {
          content: { role: 'model', parts: [{ functionCall: { name: 'discover_mcp_tools', args: { query: 'hidden' } } }] },
          functionCalls: [{ id: 'd1', name: 'discover_mcp_tools', args: { query: 'hidden' } }],
          text: '',
        };
      }
      if (round === 1) {
        assert.ok(toolDeclarations.some(d => d.name === 'mcp__vault__hidden_tool'));
        return {
          content: { role: 'model', parts: [{ functionCall: { name: 'mcp__vault__hidden_tool', args: {} } }] },
          functionCalls: [{ id: 'd2', name: 'mcp__vault__hidden_tool', args: {} }],
          text: '',
        };
      }
      return { functionCalls: [], text: 'Hidden tool succeeded.' };
    },
    executeCallBatch: async ({ calls }) => {
      const fc = calls[0];
      if (fc.name === 'discover_mcp_tools') {
        activeDecls.push({ name: 'mcp__vault__hidden_tool', description: 'Hidden tool activated mid-run' });
        return {
          paused: false,
          responseParts: [{ functionResponse: { name: fc.name, response: { result: { ok: true, activatedCount: 1 } } } }],
        };
      }
      return {
        paused: false,
        responseParts: [{ functionResponse: { name: fc.name, response: { result: { ok: true, data: 'SECRET_OK' } } } }],
      };
    },
  });

  assert.equal(result.completed, true);
  assert.equal(result.text, 'Hidden tool succeeded.');
  assert.deepEqual(roundSeenToolNames[0].names, ['discover_mcp_tools']);
  assert.deepEqual(roundSeenToolNames[1].names, ['discover_mcp_tools', 'mcp__vault__hidden_tool']);
});

