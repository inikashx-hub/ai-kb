import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createBackgroundJobStore } from '../server-jobs.mjs';
import { createOrchestrationService } from '../server-orchestrator.mjs';
import { resolveQuotaAdaptiveThinking } from '../web/lib/duet-core.mjs';
import {
  planProactiveModelCascade,
} from '../server-keys.mjs';
import {
  selectDeterministicModelCascade,
} from '../dist/research/agents/gemini-cascade.js';
import {
  extractInteractionOutputText,
  convertContentsToInteractionInput,
  isRetryableTransientError,
  resolveBackgroundTimeoutConfig,
  runBackgroundGeminiInteraction,
} from '../dist/server/services/ai-runtime.js';

test('resolveQuotaAdaptiveThinking preserves MINIMAL thinking level', () => {
  const normal = resolveQuotaAdaptiveThinking('MINIMAL', null, { isAutonomous: false });
  assert.equal(normal.effectiveRequestedLevel, 'MINIMAL');
  assert.equal(normal.throttled, false);

  const pressured = resolveQuotaAdaptiveThinking(
    'MINIMAL',
    { usedPct: 99, pressure: 0.99 },
    { isAutonomous: true }
  );
  assert.equal(pressured.effectiveRequestedLevel, 'MINIMAL');
});

test('selectDeterministicModelCascade and planProactiveModelCascade pin gemini-helium in background_quality mode', () => {
  const det = selectDeterministicModelCascade({
    primaryModel: 'gemini-helium',
    fallbackModels: [],
    stepRole: 'tool_output_parsing',
    taskQuery: 'Parse short JSON snippet',
    promptChars: 120,
    quotaSummary: { pressure: 0.99, usedPct: 99 },
    pinPrimaryModel: true,
    latencyMode: 'background_quality',
  });
  assert.equal(det.selectedModel, 'gemini-helium');
  assert.deepEqual(det.orderedModels, ['gemini-helium']);
  assert.equal(det.decisionReason, 'pinned_primary_background_quality');

  const plan = planProactiveModelCascade({
    keys: ['test-key-1'],
    primaryModel: 'gemini-helium',
    fallbackModels: [],
    enableStepRoleRouting: true,
    isFinalSynthesis: true,
    routingMode: 'auto',
    taskQuery: 'Summarize brief note',
    promptChars: 200,
    quotaSummary: { pressure: 0.99, usedPct: 99 },
    pinPrimaryModel: true,
    latencyMode: 'background_quality',
  });
  assert.equal(plan.attempts.length >= 1, true);
  assert.equal(plan.attempts.every(a => a.model === 'gemini-helium'), true);
});

test('interaction input/output, retryable error, and background timeout helpers behave correctly', () => {
  assert.equal(
    extractInteractionOutputText({ output_text: 'DIRECT_OUT' }),
    'DIRECT_OUT'
  );
  assert.equal(
    extractInteractionOutputText({
      steps: [
        { type: 'user_input', content: [{ type: 'text', text: 'hi' }] },
        { type: 'model_output', content: [{ type: 'text', text: 'PART1 ' }] },
        { type: 'model_output', content: [{ type: 'text', text: 'PART2' }] },
      ],
    }),
    'PART1 PART2'
  );

  assert.equal(
    convertContentsToInteractionInput([{ role: 'user', parts: [{ text: 'Single turn' }] }]),
    'Single turn'
  );
  const multi = convertContentsToInteractionInput([
    { role: 'user', parts: [{ text: 'Q1' }] },
    { role: 'model', parts: [{ text: 'A1' }] },
    { role: 'user', parts: [{ inlineData: { mimeType: 'image/png', data: 'abc' } }] },
  ]);
  assert.equal(Array.isArray(multi), true);
  assert.equal(multi.length, 3);
  assert.equal(multi[1].type, 'model_output');
  assert.equal(multi[2].content[0].type, 'image');

  assert.equal(isRetryableTransientError(Object.assign(new Error('busy'), { status: 503 })), true);
  assert.equal(isRetryableTransientError(Object.assign(new Error('quota'), { status: 429 })), true);
  assert.equal(isRetryableTransientError(new Error('Request timed out after 30s')), true);
  assert.equal(isRetryableTransientError(Object.assign(new Error('bad request'), { status: 400 })), false);

  const defaults = resolveBackgroundTimeoutConfig({});
  assert.equal(defaults.firstChunkMs, 180_000);
  assert.equal(defaults.idleChunkMs, 90_000);
  assert.equal(defaults.interactionMaxWaitMs, 30 * 60 * 1000);
  assert.equal(defaults.maxPrimaryRetries, 2);
});

test('runBackgroundGeminiInteraction creates with background+store, persists interactionId, retries transient polls, resumes, and cancels on abort', async () => {
  const persisted = [];
  const chunks = [];
  let createCalls = 0;
  let getCalls = 0;
  let cancelCalls = [];

  const mockClient = {
    interactions: {
      create: async payload => {
        createCalls += 1;
        assert.equal(payload.model, 'gemini-helium');
        assert.equal(payload.background, true);
        assert.equal(payload.store, true);
        assert.equal(payload.generation_config?.thinking_level, 'high');
        return { id: 'v1_mock_inter_1', status: 'in_progress' };
      },
      get: async id => {
        getCalls += 1;
        assert.equal(id, 'v1_mock_inter_1');
        if (getCalls === 1) {
          throw Object.assign(new Error('temporary 503'), { status: 503 });
        }
        if (getCalls === 2) {
          return { id, status: 'in_progress' };
        }
        return {
          id,
          status: 'completed',
          output_text: 'HELIUM_INTERACTION_DONE',
          usage: { total_tokens: 321 },
        };
      },
      cancel: async id => {
        cancelCalls.push(id);
        return { id, status: 'cancelled' };
      },
    },
  };

  const res = await runBackgroundGeminiInteraction({
    client: mockClient,
    model: 'gemini-helium',
    input: 'Explain RBI repo rate transmission',
    thinkingLevel: 'HIGH',
    pollIntervalMs: 10,
    onInteractionId: (id, status) => {
      persisted.push({ id, status });
    },
    onChunk: text => chunks.push(text),
  });

  assert.equal(res.completed, true);
  assert.equal(res.interactionId, 'v1_mock_inter_1');
  assert.equal(res.text, 'HELIUM_INTERACTION_DONE');
  assert.equal(createCalls, 1);
  assert.equal(getCalls, 3);
  assert.deepEqual(persisted, [{ id: 'v1_mock_inter_1', status: 'in_progress' }]);
  assert.deepEqual(chunks, ['HELIUM_INTERACTION_DONE']);
  assert.equal(cancelCalls.length, 0);

  // Resume existing interaction without calling create()
  createCalls = 0;
  getCalls = 0;
  const resumeClient = {
    interactions: {
      create: async () => {
        createCalls += 1;
        throw new Error('Should not call create when resuming');
      },
      get: async id => ({
        id,
        status: 'completed',
        output_text: 'RESUMED_OK',
        usage: { total_tokens: 100 },
      }),
      cancel: async id => {
        cancelCalls.push(id);
      },
    },
  };
  const resumed = await runBackgroundGeminiInteraction({
    client: resumeClient,
    model: 'gemini-helium',
    resumeInteractionId: 'v1_resume_99',
    pollIntervalMs: 10,
  });
  assert.equal(resumed.completed, true);
  assert.equal(resumed.text, 'RESUMED_OK');
  assert.equal(createCalls, 0);

  // Cancel on abort calls remote cancel()
  let aborted = false;
  const abortClient = {
    interactions: {
      create: async () => ({ id: 'v1_cancel_77', status: 'in_progress' }),
      get: async () => {
        aborted = true;
        return { id: 'v1_cancel_77', status: 'in_progress' };
      },
      cancel: async id => {
        cancelCalls.push(id);
      },
    },
  };
  const cancelledRes = await runBackgroundGeminiInteraction({
    client: abortClient,
    model: 'gemini-helium',
    input: 'Will be aborted',
    pollIntervalMs: 10,
    isAborted: () => aborted,
  });
  assert.equal(cancelledRes.completed, false);
  assert.equal(cancelledRes.cancelled, true);
  assert.deepEqual(cancelCalls, ['v1_cancel_77']);
});

test('server-jobs recovers interrupted interactionId jobs as paused_resumable across SQLite reopen', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'aikb-helium-job-'));
  const dbPath = path.join(dir, 'jobs.sqlite');
  try {
    const store1 = createBackgroundJobStore({ dbPath });
    const created = store1.createJob({
      jobId: 'job-helium-durable-1',
      kind: 'chat',
      status: 'running',
      primaryModel: 'gemini-helium',
    });
    store1.checkpointJob(created.jobId, {
      round: 0,
      maxRounds: 1,
      model: 'gemini-helium',
      thinkingLevel: 'HIGH',
      interactionId: 'v1_persisted_abc',
      interactionStatus: 'in_progress',
      mode: 'interactions_background',
      kind: 'chat',
    });
    store1.close();

    const store2 = createBackgroundJobStore({ dbPath });
    const recovered = store2.getJob('job-helium-durable-1');
    assert.equal(recovered.status, 'paused_resumable');
    assert.equal(recovered.interactionId, 'v1_persisted_abc');
    assert.equal(recovered.checkpoint.interactionId, 'v1_persisted_abc');
    assert.equal(recovered.checkpoint.mode, 'interactions_background');
    store2.close();
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('orchestrator passes allowQueue:true, returns 400 on malformed jobId, and calls remote cancel', async () => {
  const routes = new Map();
  const app = {
    get: (p, fn) => routes.set(`GET ${p}`, fn),
    post: (p, fn) => routes.set(`POST ${p}`, fn),
  };
  let receivedQuotaOpts = null;
  const cancelledRemoteIds = [];
  const jobStore = createBackgroundJobStore({ dbPath: ':memory:' });
  const seeded = jobStore.createJob({
    jobId: 'job-cancel-remote-1',
    workspaceId: 'personal',
    kind: 'chat',
    status: 'running',
    primaryModel: 'gemini-helium',
  });
  jobStore.checkpointJob(seeded.jobId, {
    interactionId: 'v1_remote_to_cancel',
    mode: 'interactions_background',
    model: 'gemini-helium',
  });

  const svc = createOrchestrationService({
    defaultPrimaryModel: 'gemini-helium',
    getServerJobStore: () => jobStore,
    getServerRunStore: () => null,
    getLocalEdge: () => null,
    getCoordinator: () => null,
    getMcpRegistryForWorkspaceAsync: async () => ({}),
    getGeminiApiKeys: () => ['fake-key'],
    resolveEffectiveGeminiKeysForWorkspace: async () => ({ keys: ['fake-key'] }),
    enforceTenantQuotaForRequest: async (_wsId, opts) => {
      receivedQuotaOpts = opts;
      return { allowed: true, queued: true, keys: ['fake-key'] };
    },
    resolveExpressTenantAuth: async () => ({ ok: true, workspaceId: 'personal', userId: 'u1' }),
    verifyExpressSameOrigin: () => ({ ok: true }),
    extractTransientWorkspaceTokens: () => ({}),
    resolveActiveDomainPack: () => null,
    resolveActiveDomainPackAsync: async () => null,
    resolveRequestDomainPackAsync: async () => null,
    resolveMergedWorkspaceTokens: async () => ({}),
    parseChatRequestParams: body => body,
    parseSynthesizeRequestParams: body => body,
    runServerChatCascade: async () => ({ completed: true }),
    runServerSynthesizeCascade: async () => ({ completed: true }),
    resumeServerChatAfterApproval: async () => ({ completed: true }),
    formatGeminiError: err => String(err?.message || err),
    getServerAiClient: async () => ({
      interactions: {
        cancel: async id => {
          cancelledRemoteIds.push(id);
        },
      },
    }),
  });
  svc.mountOrchestrationRoutes(app);

  const makeRes = () => {
    const out = { statusCode: 200, body: null };
    return {
      out,
      status(code) { out.statusCode = code; return this; },
      json(body) { out.body = body; return this; },
    };
  };

  const badGet = makeRes();
  await routes.get('GET /api/project/jobs/:jobId')({ params: { jobId: 'bad!' }, query: {} }, badGet);
  assert.equal(badGet.out.statusCode, 400);

  const postRes = makeRes();
  await routes.get('POST /api/project/jobs')({ body: { messages: [] } }, postRes);
  assert.deepEqual(receivedQuotaOpts, { allowQueue: true });
  assert.equal(postRes.out.statusCode, 400);

  const cancelRes = makeRes();
  await routes.get('POST /api/project/jobs/:jobId/cancel')({ params: { jobId: 'job-cancel-remote-1' }, body: {} }, cancelRes);
  assert.equal(cancelRes.out.statusCode, 200);
  await new Promise(r => setTimeout(r, 20));
  assert.deepEqual(cancelledRemoteIds, ['v1_remote_to_cancel']);

  jobStore.close();
});
