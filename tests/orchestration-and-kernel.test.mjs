import test from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import express from 'express';

import { createBackgroundJobStore, MAX_JOB_TOOLS } from '../server-jobs.mjs';
import { createAgentRunStore } from '../server-runs.mjs';
import { createOrchestrationService } from '../server-orchestrator.mjs';
import { attachWebSocketGateway } from '../server-ws.mjs';
import { createLocalEdgeRouter } from '../server-edge.mjs';
import { computeNextWorkflowDeadlineMs } from '../web/lib/edge-storage-core.mjs';
import {
  DEFAULT_MAX_CONCURRENT_RUNS,
  DEFAULT_MAX_RUN_STEPS,
  MAX_ALLOWED_RUN_STEPS,
  DEFAULT_RUN_SLICE_ROUNDS,
} from '../web/lib/run-state-core.mjs';
import { getBuiltInDomainPack } from '../web/lib/domain-packs-core.mjs';
import { buildTutorSystemPromptCore, parseArtifacts } from '../web/lib/agent-runtime-core.mjs';
import { ROUTINE_TEMPLATES } from '../web/lib/duet-core.mjs';
import {
  evaluateProspectiveIntentions,
  normalizeDomainTelemetrySnapshot,
  normalizeProspectiveIntention,
} from '../web/lib/proactivity-core.mjs';

test('run-state & job-store ceilings support deep multi-step execution', () => {
  assert.equal(DEFAULT_MAX_RUN_STEPS, 48);
  assert.equal(MAX_ALLOWED_RUN_STEPS, 128);
  assert.equal(DEFAULT_MAX_CONCURRENT_RUNS, 8);
  assert.equal(DEFAULT_RUN_SLICE_ROUNDS, 4);
  assert.equal(MAX_JOB_TOOLS, 96);

  const runStore = createAgentRunStore({ dbPath: ':memory:' });
  try {
    const run = runStore.createRun({
      runId: 'run-deep-horizon-1',
      jobId: 'job-deep-horizon-1',
      maxSteps: 64,
    });
    assert.equal(run.maxSteps, 64);
    for (let i = 1; i <= 32; i++) {
      runStore.appendStep(run.runId, {
        round: i,
        kind: 'tool',
        toolName: 'search_kb_hybrid',
        status: 'done',
        summary: `Deep step ${i}`,
      });
    }
    const fetched = runStore.getRun(run.runId);
    assert.equal(fetched.steps.length, 32);
    assert.equal(fetched.currentStep, 32);
  } finally {
    runStore.close();
  }
});

test('createOrchestrationService keeps serverRunStore and serverJobStore synchronized on job start/completion', async () => {
  const jobStore = createBackgroundJobStore({ dbPath: ':memory:' });
  const runStore = createAgentRunStore({ dbPath: ':memory:' });
  const edge = createLocalEdgeRouter({ dbPath: ':memory:', startScheduler: false });

  try {
    await edge.init();
    const orch = createOrchestrationService({
      defaultPrimaryModel: 'gemini-4-hydrogen',
      getServerJobStore: () => jobStore,
      getServerRunStore: () => runStore,
      getLocalEdge: () => edge,
      getCoordinator: () => null,
      getMcpRegistryForWorkspaceAsync: async () => null,
      getGeminiApiKeys: () => ['AIzaTestKey1'],
      resolveEffectiveGeminiKeysForWorkspace: async () => ({ keys: ['AIzaTestKey1'], hasByok: false }),
      enforceTenantQuotaForRequest: async () => ({ allowed: true, keys: ['AIzaTestKey1'], hasByok: false }),
      resolveExpressTenantAuth: async () => ({ ok: true, userId: 'u-1', workspaceId: 'default', role: 'owner' }),
      verifyExpressSameOrigin: () => ({ ok: true }),
      extractTransientWorkspaceTokens: () => ({}),
      resolveActiveDomainPack: () => getBuiltInDomainPack('general-research'),
      resolveActiveDomainPackAsync: async () => getBuiltInDomainPack('general-research'),
      resolveRequestDomainPackAsync: async () => getBuiltInDomainPack('general-research'),
      resolveMergedWorkspaceTokens: async () => ({}),
      parseChatRequestParams: body => body,
      parseSynthesizeRequestParams: body => body,
      runServerChatCascade: async ({ callbacks: cbs } = {}) => {
        cbs.onMeta({ model: 'gemini-4-hydrogen', thinkingLevel: 'HIGH' });
        cbs.onChunk('Finding 1: ');
        cbs.onToolEvent({ id: 'tc-1', round: 1, name: 'search_kb', status: 'done', summary: 'Found 3 files' });
        cbs.onRoundCheckpoint({ round: 2, loopContents: [{ role: 'user', parts: [{ text: 'hi' }] }], compactionSummary: 'Compact summary' });
        cbs.onChunk('All verified.');
        return {
          completed: true,
          meta: { model: 'gemini-4-hydrogen', thinkingLevel: 'HIGH' },
          compactionSummary: 'Compact summary',
        };
      },
      runServerSynthesizeCascade: async () => ({ model: 'gemini-4-hydrogen' }),
      resumeServerChatAfterApproval: async () => ({ model: 'gemini-4-hydrogen' }),
      formatGeminiError: err => String(err?.message || err),
    });

    const started = await orch.startBackgroundJob(
      {
        kind: 'chat',
        workspaceId: 'default',
        threadId: 'thr-sync-1',
        threadTitle: 'Architecture Audit',
        primaryModel: 'gemini-4-hydrogen',
        messages: [{ role: 'user', text: 'Audit distributed state' }],
      },
      { workspaceId: 'default', actorUserId: 'u-1' }
    );
    assert.equal(started.ok, true);
    assert.ok(started.job?.jobId);
    assert.ok(started.run?.runId);

    // Wait briefly for in-process job execution to settle
    await new Promise(r => setTimeout(r, 80));

    const finalJob = jobStore.getJob(started.job.jobId);
    const finalRun = runStore.getRun(started.run.runId);

    assert.equal(finalJob.status, 'done');
    assert.equal(finalJob.text, 'Finding 1: All verified.');
    assert.equal(finalJob.toolCalls.length, 1);

    assert.equal(finalRun.status, 'completed');
    assert.equal(finalRun.text, 'Finding 1: All verified.');
    assert.equal(finalRun.currentRound, 2);
    assert.ok(finalRun.steps.some(s => s.kind === 'tool' && s.toolName === 'search_kb'));
  } finally {
    edge.close();
    jobStore.close();
    runStore.close();
  }
});

test('event-driven workflow deadline planner & edge scheduler routes + SSRF guard', async () => {
  const now = 1_700_000_000_000;
  const dl1 = computeNextWorkflowDeadlineMs({
    nowMs: now,
    minReminderMs: now + 2500,
    minRoutineMs: now + 50000,
    lastIngestMs: now - 10_000,
    ingestIntervalMs: 120_000,
    lastConsolidateMs: now - 10_000,
    consolidateIntervalMs: 300_000,
  });
  assert.equal(dl1.reason, 'reminder');
  assert.equal(dl1.delayMs, 2500);

  const edge = createLocalEdgeRouter({ dbPath: ':memory:', startScheduler: false });
  const app = express();
  app.use(express.json());
  app.use('/api/edge', edge.router);
  const srv = http.createServer(app);
  await new Promise(resolve => srv.listen(0, '127.0.0.1', resolve));
  const port = srv.address().port;
  const origin = `http://127.0.0.1:${port}`;

  try {
    // SSRF guard checks
    assert.equal(edge.validateWorkflowDispatchUrl('https://workflows.example.com/dispatch').ok, true);
    assert.equal(edge.validateWorkflowDispatchUrl('http://workflows.example.com/dispatch').ok, false);
    assert.equal(edge.validateWorkflowDispatchUrl('https://127.0.0.1:8080/hook').ok, false);
    assert.equal(edge.validateWorkflowDispatchUrl('https://169.254.169.254/latest/meta-data').ok, false);
    assert.equal(edge.validateWorkflowDispatchUrl('https://10.0.0.5/internal').ok, false);

    // Bootstrap edge auth & inspect workflow status / wake
    const boot = await fetch(`${origin}/api/edge/auth/bootstrap`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Origin: origin },
      body: JSON.stringify({ passcode: 'kernel-test-passcode' }),
    });
    assert.equal(boot.status, 201);
    const cookie = String(boot.headers.get('set-cookie') || '').split(';')[0];

    const rem = edge.createReminder({
      fireAtMs: Date.now() + 8000,
    });
    assert.equal(rem.message, 'Workspace check-in');

    const statusRes = await fetch(`${origin}/api/edge/workflows/status`, {
      headers: { Cookie: cookie },
    });
    assert.equal(statusRes.status, 200);
    const statusJson = await statusRes.json();
    assert.equal(statusJson.mode, 'event_driven');
    assert.ok(statusJson.pendingDeadlines.minReminderMs > 0);

    const wakeRes = await fetch(`${origin}/api/edge/workflows/wake`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Cookie: cookie, Origin: origin },
      body: JSON.stringify({ reason: 'unit_test_wake' }),
    });
    assert.equal(wakeRes.status, 200);
    const wakeJson = await wakeRes.json();
    assert.equal(wakeJson.ok, true);
    assert.equal(wakeJson.lastWakeReason, 'unit_test_wake');
  } finally {
    edge.close();
    await new Promise(resolve => srv.close(resolve));
  }
});

test('kernel prompts, artifacts, routines, and telemetry decouple domain lock-in', () => {
  const swPack = getBuiltInDomainPack('software-engineering');
  const swPrompt = buildTutorSystemPromptCore({
    activePack: swPack,
    threadRole: 'synthesizer',
    instructions: 'Audit microservice retry behavior.',
  });
  assert.ok(swPrompt.includes('Software Engineering'));
  assert.ok(!swPrompt.includes('SBI PO'));
  assert.ok(!swPrompt.includes('study priorities'));
  assert.ok(!swPrompt.includes('"subject":"Quant"'));

  const resPack = getBuiltInDomainPack('general-research');
  const resPrompt = buildTutorSystemPromptCore({
    activePack: resPack,
    threadRole: 'worker',
    instructions: 'Literature Review synthesis',
  });
  assert.ok(!resPrompt.includes('SBI PO'));
  assert.ok(resPrompt.includes('Research'));

  const { artifacts } = parseArtifacts('<kb-artifact type="markdown">Neutral output</kb-artifact>');
  assert.equal(artifacts[0].title, 'Workspace Artifact 1');

  for (const tpl of ROUTINE_TEMPLATES) {
    assert.ok(!/sbi po/i.test(tpl.title), `Routine template "${tpl.title}" should be domain-neutral`);
    assert.ok(!/sbi po/i.test(tpl.goalPrompt), `Routine template prompt "${tpl.id}" should be domain-neutral`);
  }

  // Neutral telemetry triggers backlog & benchmark cues cleanly alongside legacy keys
  const tel = normalizeDomainTelemetrySnapshot({
    pendingReviews: 14,
    nextMilestoneDays: 10,
    milestoneLabel: 'Production Launch',
    signals: [{ id: 's1', subject: 'Backend', topic: 'Locks' }],
    benchmarks: [{ id: 'b1', label: 'Load Test', score: 62, max: 100 }],
  });
  assert.equal(tel.pendingReviews, 14);
  assert.equal(tel.dueCards, 14);
  assert.equal(tel.milestoneLabel, 'Production Launch');

  const cue = normalizeProspectiveIntention({
    id: 'int-neutral',
    title: 'Clear backlog before launch',
    triggerType: 'pending_reviews',
    threshold: 10,
  });
  const evalOut = evaluateProspectiveIntentions({
    intentions: [cue],
    studyState: tel,
  });
  assert.equal(evalOut.matchedCount, 1);
  assert.ok(evalOut.results[0].cueMatch.evidenceSummary.includes('14 review item(s) currently due'));
});

test('server-ws enforces fail-closed auth and propagates Redis distributed broadcasts via isDistributed', async () => {
  const published = [];
  const fakeCoordinator = {
    replicaId: 'replica-a',
    isDistributed: true,
    subscribe: () => () => {},
    publish: async (channel, payload) => {
      published.push({ channel, payload });
      return 1;
    },
  };

  const srv = http.createServer((_req, res) => {
    res.statusCode = 404;
    res.end();
  });

  const gateway = attachWebSocketGateway({
    server: srv,
    getLocalEdge: () => ({
      authService: { needsInitialBootstrap: async () => false },
      getWorkspaceContext: () => ({}),
      resolveUpgradeAuthContext: async () => null,
      consumeWsTicketWithContextAsync: async () => null,
    }),
    getCoordinator: () => fakeCoordinator,
    verifyExpressSameOrigin: () => ({ ok: false }),
    browserSessionRuntime: {
      getSessionPublicState: sessionId =>
        sessionId === 'sess-ws-other' ? { sessionId, workspaceId: 'team-b' } : null,
    },
  });

  try {
    // Distributed broadcast uses coordinator.publish even when only `isDistributed: true` is present
    gateway.broadcastEdgeEvent({ type: 'routine_updated', workspaceId: 'ws-1' });
    assert.equal(published.length, 1);
    assert.equal(published[0].channel, 'edge:broadcast');
    assert.equal(published[0].payload.originReplicaId, 'replica-a');

    // Unauthenticated WebSocket upgrades must be rejected fail-closed with 401
    const decLive = await gateway.resolveUpgradeRoute({
      url: '/api/live',
      headers: { host: 'localhost:3000' },
    });
    assert.equal(decLive.action, 'reject');
    assert.equal(decLive.status, 401);

    const decEdge = await gateway.resolveUpgradeRoute({
      url: '/api/edge/ws',
      headers: { host: 'localhost:3000' },
    });
    assert.equal(decEdge.action, 'reject');
    assert.equal(decEdge.status, 401);

    // Cross-tenant takeover WS stream rejected with 403
    const gwCross = attachWebSocketGateway({
      getLocalEdge: () => ({
        consumeWsTicketWithContextAsync: async () => ({
          userId: 'u-1',
          workspaceId: 'team-a',
          role: 'owner',
        }),
      }),
      browserSessionRuntime: {
        getSessionPublicState: sessionId =>
          sessionId === 'sess-ws-other' ? { sessionId, workspaceId: 'team-b' } : null,
      },
      verifyExpressSameOrigin: () => ({ ok: true }),
    });
    const decCross = await gwCross.resolveUpgradeRoute({
      url: '/api/browser/takeover/sess-ws-other/stream?ticket=tkt-1',
      headers: { host: 'localhost:3000' },
    });
    assert.equal(decCross.action, 'reject');
    assert.equal(decCross.status, 403);
    gwCross.close();
  } finally {
    gateway.close();
  }
});
