import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';

import {
  SLEEP_COMPUTE_MODEL,
  createSleepTimeComputeManager,
} from '../web/lib/sleep-time-compute-core.mjs';
import { createAgentRunStore } from '../server-runs.mjs';
import { createLocalEdgeRouter } from '../server-edge.mjs';
import worker, { WorkspaceDO } from '../workers/worker-workspace/worker.mjs';
import workerB2 from '../workers/worker-b2/worker.mjs';

function createWorkerSleepHarness({ geminiHandler } = {}) {
  const db = new DatabaseSync(':memory:');
  const pendingWaitUntil = [];
  const wsEvents = [];
  const mockSockets = [
    {
      send(msg) {
        wsEvents.push(JSON.parse(msg));
      },
      deserializeAttachment() {
        return { clientId: 'sleep-tab' };
      },
      close() {},
    },
  ];
  const kvStore = new Map();
  const mockKv = {
    async getWithMetadata(key) {
      const entry = kvStore.get(key);
      if (!entry) return { value: null, metadata: null };
      return { value: entry.value.slice(0), metadata: { ...entry.metadata } };
    },
    async put(key, value, opts = {}) {
      const buf = value instanceof ArrayBuffer
        ? value.slice(0)
        : new TextEncoder().encode(String(value)).buffer;
      kvStore.set(key, { value: buf, metadata: opts.metadata || {} });
    },
    async delete(key) {
      kvStore.delete(key);
    },
  };
  const b2Bucket = new Map();
  const b2Env = {
    B2_ENDPOINT: 's3.us-west-004.backblazeb2.com',
    B2_BUCKET: 'ai-kb-sleep-test',
    B2_KEY_ID: 'b2-key',
    B2_APP_KEY: 'b2-secret',
    VAULT_SECRET: 'shared-vault-secret',
    KB_CACHE: mockKv,
    __FETCH_B2: async (url, init) => {
      if (init.method === 'PUT') {
        b2Bucket.set(url, { body: new Uint8Array(init.body), contentType: init.headers.get('content-type') || 'application/json' });
        return new Response(null, { status: 200 });
      }
      if (init.method === 'GET') {
        const hit = b2Bucket.get(url);
        return hit ? new Response(hit.body, { status: 200 }) : new Response('Not Found', { status: 404 });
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
      return mockSockets;
    },
  };
  const env = {
    WORKSPACE_AUTH_SECRET: 'ws-sleep-secret-9999',
    VAULT_SECRET: 'shared-vault-secret',
    GEMINI_API_KEY: 'AIzaSleepTestKeyPrimary',
    PAGES_ORIGIN: 'https://inikashx-hub.github.io/ai-kb',
    B2_VAULT: {
      fetch: (req) => workerB2.fetch(req, b2Env, { waitUntil: (p) => pendingWaitUntil.push(Promise.resolve(p)) }),
    },
    __FETCH_GEMINI: geminiHandler,
    __FETCH_PAGES: async () => new Response('ok', { status: 200 }),
  };
  const doInstance = new WorkspaceDO(doCtx, env);
  env.WORKSPACE_DO = {
    idFromName: (n) => n,
    get: () => ({ fetch: (req) => doInstance.fetch(req) }),
  };
  return {
    env,
    doInstance,
    wsEvents,
    async flush() {
      while (pendingWaitUntil.length) {
        const batch = pendingWaitUntil.splice(0, pendingWaitUntil.length);
        await Promise.allSettled(batch);
      }
    },
  };
}

test('Sleep-time Compute SQLite runtime_kv persistence + Express Edge webhook burst callback', async (t) => {
  const tmpRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'aikb-sleep-int-'));
  t.after(() => fs.rmSync(tmpRoot, { recursive: true, force: true }));

  const dbPath = path.join(tmpRoot, 'runs.sqlite');
  const kvKey = 'sleep_time_compute:ws-sleep-int';

  const store1 = createAgentRunStore({ dbPath });
  await store1.init();

  const mgr1 = createSleepTimeComputeManager({
    workspaceId: 'ws-sleep-int',
    persistFn: (state) => store1.setRuntimeKv(kvKey, state),
  });

  // Wire local edge router with onWebhookBurst hook pointing at Sleep-time Compute manager
  let burstPromise = null;
  const edge = createLocalEdgeRouter({
    rootDir: tmpRoot,
    dbPath: path.join(tmpRoot, 'edge.sqlite'),
    startScheduler: false,
    onWebhookBurst: ({ event }) => {
      mgr1.recordWebhookBurstEvent();
      burstPromise = mgr1.runPass({
        triggerKind: 'webhook_burst',
        contextInput: {
          threadId: 'th-payments',
          topicScope: event.subject || 'Payments',
          ingestedEvents: [event],
        },
        keys: ['AIzaTestKey1'],
        callGeminiJson: async ({ model }) => {
          assert.equal(model, SLEEP_COMPUTE_MODEL);
          return JSON.stringify({
            consolidatedSummary: 'Stripe webhook reported elevated EU checkout latency.',
            recentBurstDigest: 'Payments webhook: EU checkout latency spike',
            openActionItems: ['Check EU payment gateway retry rate'],
            inferences: [
              {
                kind: 'webhook_digest',
                title: 'EU Checkout Latency Correlation',
                insight: 'Webhook burst points to EU checkout p95 rising above 2.1s.',
                topicScope: 'Payments',
                confidence: 0.88,
              },
            ],
            followupDrafts: [
              {
                predictedQuestion: 'What is happening with EU checkout payments right now?',
                draftAnswer: 'An incoming Payments webhook flagged EU checkout p95 rising above 2.1s; retry rate checks are the immediate next step.',
                topicScope: 'Payments',
                confidence: 0.89,
                requiresLiveTools: false,
              },
            ],
          });
        },
      });
    },
  });
  await edge.init();

  const ingestOut = await edge.ingestCanonicalEventAsync({
    sourceKind: 'webhook',
    sourceId: 'wh-stripe',
    subject: 'Payments',
    urgency: 'high',
    title: 'EU Checkout Latency Spike',
    summary: 'EU checkout p95 latency crossed 2.1s for 5 minutes.',
  });
  assert.equal(ingestOut.ok, true);
  assert.ok(burstPromise);
  await burstPromise;
  await store1.flushPendingWrites?.();
  edge.close?.();
  store1.close?.();

  // Restart store and verify persisted Sleep-time Compute state serves live follow-up in O(1)
  const store2 = createAgentRunStore({ dbPath });
  await store2.init();
  const saved = await store2.getRuntimeKvAsync(kvKey);
  assert.ok(saved);

  const mgr2 = createSleepTimeComputeManager({ workspaceId: 'ws-sleep-int' });
  mgr2.loadState(saved);
  const lookup = mgr2.lookupForLiveQuery({
    threadId: 'th-payments',
    topicScope: 'Payments',
    queryText: 'What is happening with EU checkout payments right now?',
  });
  assert.equal(lookup.hit, true);
  assert.equal(lookup.canDirectServe, true);
  assert.match(lookup.bestFollowupDraft?.draftAnswer || '', /2\.1s/);
  store2.close?.();
});

test('Worker DO Sleep-time Compute: webhook burst pre-computes draft, telemetry reports stats, and live job direct-serves without LLM round-trip', async () => {
  let sleepCalls = 0;
  let liveLlmCalls = 0;

  const { env, doInstance, wsEvents, flush } = createWorkerSleepHarness({
    geminiHandler: async (_url, init) => {
      const reqBody = JSON.parse(String(init?.body || '{}'));
      const promptText = JSON.stringify(reqBody?.contents || []);
      if (promptText.includes('Sleep-time Compute')) {
        sleepCalls += 1;
        return new Response(
          JSON.stringify({
            candidates: [
              {
                content: {
                  parts: [
                    {
                      text: JSON.stringify({
                        consolidatedSummary: 'Deploy pipeline finished migrating search index shards to v4.',
                        recentBurstDigest: 'Deploy webhook: search shards v4 live',
                        openActionItems: ['Monitor query p99 latency on v4 shards'],
                        inferences: [
                          {
                            kind: 'webhook_digest',
                            title: 'Search Shards V4 Migration Completed',
                            insight: 'Search index shards migrated to v4 with zero dropped queries.',
                            topicScope: 'Infrastructure',
                            confidence: 0.9,
                          },
                        ],
                        followupDrafts: [
                          {
                            predictedQuestion: 'Did the search shards migration to v4 finish?',
                            draftAnswer: 'Yes — the Infrastructure webhook confirmed search index shards finished migrating to v4 cleanly.',
                            topicScope: 'Infrastructure',
                            confidence: 0.92,
                            requiresLiveTools: false,
                          },
                        ],
                      }),
                    },
                  ],
                },
              },
            ],
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } }
        );
      }
      liveLlmCalls += 1;
      return new Response(
        JSON.stringify({
          candidates: [{ content: { parts: [{ text: 'Fallback live response' }] } }],
        }),
        { status: 200, headers: { 'Content-Type': 'application/json' } }
      );
    },
  });

  const authHdr = {
    Authorization: `Bearer ${env.WORKSPACE_AUTH_SECRET}`,
    'Content-Type': 'application/json',
  };

  // Register a webhook source & fire a signed inbound webhook burst
  const srcRes = await worker.fetch(
    new Request('https://ai-kb.inikashx.workers.dev/api/edge/ingest/sources', {
      method: 'POST',
      headers: authHdr,
      body: JSON.stringify({
        label: 'Infra Deploy Hooks',
        subject: 'Infrastructure',
        defaultPriority: 'high',
      }),
    }),
    env
  );
  assert.equal(srcRes.status, 201);
  const { source, webhookSecret } = await srcRes.json();

  const whRes = await worker.fetch(
    new Request(`https://ai-kb.inikashx.workers.dev/api/edge/ingest/webhooks/${source.id}`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'X-Webhook-Secret': webhookSecret,
      },
      body: JSON.stringify({
        title: 'Search index shards migrated to v4',
        summary: 'Zero dropped queries across all 12 search partitions.',
        urgency: 'high',
      }),
    }),
    env
  );
  assert.equal(whRes.status, 202);
  await flush();

  assert.ok(sleepCalls >= 1, 'Expected Sleep-time Compute cascade to execute on webhook burst');
  assert.ok(wsEvents.some((e) => e.type === 'sleep_compute_updated'));

  // Inspect /api/edge/sleep-compute & /api/edge/quota
  const scGet = await worker.fetch(
    new Request('https://ai-kb.inikashx.workers.dev/api/edge/sleep-compute', { headers: authHdr }),
    env
  );
  assert.equal(scGet.status, 200);
  const scBody = await scGet.json();
  assert.equal(scBody.inferences.length, 1);
  assert.equal(scBody.followupDrafts.length, 1);
  assert.equal(scBody.stats.webhookBurstRuns, 1);

  const qRes = await worker.fetch(
    new Request('https://ai-kb.inikashx.workers.dev/api/edge/quota', { headers: authHdr }),
    env
  );
  const qBody = await qRes.json();
  assert.equal(qBody.sleepCompute.webhookBurstRuns, 1);

  // Live follow-up query matching the pre-drafted question serves in O(1) with 0 live LLM calls
  const jobRes = await worker.fetch(
    new Request('https://ai-kb.inikashx.workers.dev/api/edge/jobs', {
      method: 'POST',
      headers: authHdr,
      body: JSON.stringify({
        kind: 'chat',
        threadId: 'th-infra-followup',
        topicScope: 'Infrastructure',
        enableTools: false,
        messages: [{ role: 'user', text: 'Did the search shards migration to v4 finish?' }],
      }),
    }),
    env
  );
  assert.equal(jobRes.status, 202);
  const createdJob = await jobRes.json();
  assert.ok(createdJob.jobId);
  await flush();

  const pollRes = await worker.fetch(
    new Request(`https://ai-kb.inikashx.workers.dev/api/edge/jobs/${createdJob.jobId}`, { headers: authHdr }),
    env
  );
  const pollBody = await pollRes.json();
  assert.equal(pollBody.status, 'done');
  assert.equal(pollBody.modelUsed, 'sleep-time-compute');
  assert.match(pollBody.text, /search index shards finished migrating to v4 cleanly/i);
  assert.equal(liveLlmCalls, 0);

  // Manual run + DELETE clear endpoints work cleanly
  const manualRes = await worker.fetch(
    new Request('https://ai-kb.inikashx.workers.dev/api/edge/sleep-compute/run', {
      method: 'POST',
      headers: authHdr,
      body: JSON.stringify({
        triggerKind: 'manual',
        force: true,
        topicScope: 'Infrastructure',
        recentMessages: [{ role: 'user', text: 'Any new alerts?' }],
      }),
    }),
    env
  );
  assert.equal(manualRes.status, 200);
  const manualJson = await manualRes.json();
  assert.equal(manualJson.ok, true);

  const delRes = await worker.fetch(
    new Request('https://ai-kb.inikashx.workers.dev/api/edge/sleep-compute', {
      method: 'DELETE',
      headers: authHdr,
    }),
    env
  );
  assert.equal(delRes.status, 200);
  const delJson = await delRes.json();
  assert.equal(delJson.cleared, true);
});
