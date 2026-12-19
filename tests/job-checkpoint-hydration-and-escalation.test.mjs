import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';

import { createBackgroundJobStore } from '../server-jobs.mjs';
import { buildLoopCheckpoint } from '../web/lib/agent-loop-core.mjs';
import worker, { WorkspaceDO } from '../workers/worker-workspace/worker.mjs';

test('server-jobs hydrates interrupted running jobs from SQLite checkpoint as paused_resumable instead of failing', () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'aikb-jobs-hydrate-'));
  const dbPath = path.join(tmpDir, 'jobs.sqlite');

  try {
    const store1 = createBackgroundJobStore({ dbPath });
    const created = store1.createJob({ jobId: 'job-hydrate-1', kind: 'chat', primaryModel: 'gemini-3-flash-preview' });
    assert.equal(created.status, 'running');

    const cp = buildLoopCheckpoint({
      jobId: 'job-hydrate-1',
      runId: 'run-hydrate-1',
      round: 3,
      model: 'gemini-3-flash-preview',
      loopContents: [
        { role: 'user', parts: [{ text: 'Solve DI' }] },
        { role: 'model', parts: [{ text: 'Partial step' }] },
      ],
      citedSources: [{ citeKey: 'S1', title: 'DI Notes' }],
      taintedReasons: ['web_browse_extract:https://example.com'],
      isAutonomous: true,
    });
    const cpJob = store1.checkpointJob('job-hydrate-1', cp);
    assert.equal(cpJob.checkpoint.round, 3);
    assert.equal(cpJob.memoryTainted, true);
    store1.close();

    // Simulate process restart by re-opening SQLite on a fresh store instance
    const store2 = createBackgroundJobStore({ dbPath });
    const hydrated = store2.getJob('job-hydrate-1');
    assert.equal(hydrated.status, 'paused_resumable');
    assert.equal(hydrated.checkpoint.round, 3);
    assert.equal(hydrated.memoryTainted, true);
    assert.equal(store2.getResumableJobs().length, 1);

    // Resuming transitions cleanly back to running with preserved checkpoint loopContents
    const resumed = store2.resumeJobFromPause('job-hydrate-1');
    assert.equal(resumed.job.status, 'running');
    assert.equal(resumed.pausedLoopState.round, 3);
    assert.equal(resumed.pausedLoopState.loopContents.length, 2);

    // Also verify pauseJobForBrowserTakeover -> resume
    const pausedTakeover = store2.pauseJobForBrowserTakeover('job-hydrate-1', {
      pendingToolAction: { sessionId: 'bsess-jobs-1', runId: 'run-hydrate-1', url: 'https://portal.example.com/login' },
      checkpoint: cp,
    });
    assert.equal(pausedTakeover.status, 'paused_browser_takeover');
    const afterHandback = store2.resumeJobFromPause('job-hydrate-1');
    assert.equal(afterHandback.job.status, 'running');

    store2.close();
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

test('Worker DO unattended login wall parks browser_takeover_sessions, preserves Privacy Mode, and resumes on handback', async () => {
  const db = new DatabaseSync(':memory:');
  const pendingWaitUntil = [];
  const wsEvents = [];
  const pushCalls = [];
  let nextAlarmMs = null;
  let geminiRound = 0;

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
      async setAlarm(ms) {
        nextAlarmMs = ms;
      },
    },
    waitUntil(p) { pendingWaitUntil.push(Promise.resolve(p)); },
    blockConcurrencyWhile(fn) { return fn(); },
    getWebSockets() {
      return [{
        send(raw) { wsEvents.push(JSON.parse(raw)); },
        deserializeAttachment() { return { clientId: 'tab-1' }; },
        close() {},
      }];
    },
  };

  const mockEnv = {
    WORKSPACE_AUTH_SECRET: 'ws-secret-takeover-e2e',
    GEMINI_API_KEY: 'AIzaTestKey',
    ALLOW_LOCAL_MCP_TEST: '1',
    __FETCH_GEMINI: async () => {
      geminiRound += 1;
      if (geminiRound === 1) {
        return new Response(
          `data: ${JSON.stringify({
            candidates: [{
              content: {
                parts: [{
                  functionCall: {
                    name: 'web_browse_extract',
                    args: { url: 'https://portal.sbi.co.in/auth/login' },
                  },
                }],
              },
            }],
          })}\n\n`,
          { status: 200, headers: { 'Content-Type': 'text/event-stream' } }
        );
      }
      return new Response(
        `data: ${JSON.stringify({
          candidates: [{ content: { parts: [{ text: 'Signed in successfully and fetched mock test report.' }] } }],
        })}\n\n`,
        { status: 200, headers: { 'Content-Type': 'text/event-stream' } }
      );
    },
    __FETCH_PUBLIC: async (url) => {
      return new Response(
        '<html><head><title>SBI Portal Sign In</title></head><body><h1>Sign in to continue</h1><form><input type="text" name="user" /><input type="password" name="pwd" placeholder="Password" /><button type="submit">Login</button></form></body></html>',
        { status: 200, headers: { 'Content-Type': 'text/html; charset=utf-8' } }
      );
    },
  };

  const originalFetch = globalThis.fetch;
  globalThis.fetch = async (url, init) => {
    const str = String(url);
    if (str.includes('push.test.local')) {
      pushCalls.push({ url: str, init });
      return new Response(null, { status: 201 });
    }
    return mockEnv.__FETCH_PUBLIC(url, init);
  };

  try {
    const doInstance = new WorkspaceDO(doCtx, mockEnv);
    const reqHeaders = {
      'Content-Type': 'application/json',
      Authorization: 'Bearer ws-secret-takeover-e2e',
    };

    const callDo = (pathStr, method = 'GET', bodyObj = null) =>
      doInstance.fetch(
        new Request(`https://worker.test${pathStr}`, {
          method,
          headers: reqHeaders,
          body: bodyObj ? JSON.stringify(bodyObj) : undefined,
        })
      );

    // 1. Dispatch an autonomous background job that hits the login wall
    const jobRes = await callDo('/api/project/jobs', 'POST', {
      kind: 'chat',
      threadId: 'thread-auto-portal',
      targetNodeId: 'node-m1',
      model: 'gemini-3-flash-preview',
      thinkingLevel: 'LOW',
      isAutonomous: true,
      contents: [{ role: 'user', parts: [{ text: 'Check my portal score' }] }],
    });
    assert.equal(jobRes.status, 202);
    const { jobId } = await jobRes.json();

    while (pendingWaitUntil.length) {
      await Promise.allSettled(pendingWaitUntil.splice(0, pendingWaitUntil.length));
    }

    // 2. Job & run transitioned to paused_browser_takeover + Outbox card created + WS broadcast fired
    const jobSnap = await (await callDo(`/api/project/jobs/${jobId}`)).json();
    assert.equal(jobSnap.status, 'paused_browser_takeover');

    const takeoverList = await (await callDo('/api/browser/takeover')).json();
    assert.equal(takeoverList.sessions.length, 1);
    const session = takeoverList.sessions[0];
    assert.equal(session.controller, 'human');
    assert.equal(session.privacyMode, true);
    assert.equal(session.jobId, jobId);

    const fullState = await (await callDo('/api/edge/state')).json();
    const outboxCard = fullState.outbox.find(o => o.kind === 'browser_takeover');
    assert.ok(outboxCard);
    assert.equal(outboxCard.priority, 'urgent');
    assert.ok(wsEvents.some(e => e.type === 'browser_takeover_paused' && e.sessionId === session.sessionId));

    // 3. Human types secret OTP/password under Privacy Mode; NEVER persisted in SQLite or echoed
    const actRes = await callDo(`/api/browser/takeover/${session.sessionId}/action`, 'POST', {
      action: 'insert_text',
      selector: 'input[type="password"]',
      text: 'DO_NOT_RECORD_MY_OTP_551234',
      isPassword: true,
    });
    assert.equal(actRes.status, 200);
    const actJson = await actRes.json();
    assert.equal(actJson.privacyMode, true);
    assert.equal(actJson.keystrokesLogged, false);
    assert.equal(JSON.stringify(actJson).includes('DO_NOT_RECORD_MY_OTP_551234'), false);

    for (const tbl of ['browser_takeover_sessions', 'jobs', 'agent_runs', 'agent_run_steps', 'outbox_items', 'notifications']) {
      const rows = db.prepare(`SELECT * FROM ${tbl}`).all();
      assert.equal(JSON.stringify(rows).includes('DO_NOT_RECORD_MY_OTP_551234'), false, `Secret leaked in table ${tbl}`);
    }

    // 4. Hand back control to agent & finish resumed run
    const hbRes = await callDo(`/api/browser/takeover/${session.sessionId}/handback`, 'POST', {});
    assert.equal(hbRes.status, 200);
    const hbJson = await hbRes.json();
    assert.equal(hbJson.session.controller, 'agent');
    assert.equal(hbJson.session.privacyMode, false);

    while (pendingWaitUntil.length) {
      await Promise.allSettled(pendingWaitUntil.splice(0, pendingWaitUntil.length));
    }
    if (nextAlarmMs) {
      nextAlarmMs = null;
      await doInstance.alarm();
      while (pendingWaitUntil.length) {
        await Promise.allSettled(pendingWaitUntil.splice(0, pendingWaitUntil.length));
      }
    }

    const doneSnap = await (await callDo(`/api/project/jobs/${jobId}`)).json();
    assert.equal(doneSnap.status, 'done');
    assert.match(doneSnap.text, /Signed in successfully/i);
  } finally {
    globalThis.fetch = originalFetch;
  }
});
