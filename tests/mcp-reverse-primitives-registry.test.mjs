import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import crypto from 'node:crypto';
import { createMcpRegistry } from '../server-mcp.mjs';

test('MCP Registry Step 3 Reverse Primitives: SSE notifications, cross-site subscription HITL gate, schema elicitation validation, drift blocking, and disk persistence', async () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'ai-kb-mcp-rev-'));
  const persistRelPath = '.data/mcp-connectors.json';
  const reg = createMcpRegistry({
    rootDir: tmpDir,
    persistRelPath,
    allowLocalhost: false,
    approvalDbPath: ':memory:',
  });

  const liveSseEvents = [];
  const unsubSse = reg.subscribeReverseEvents(evt => liveSseEvents.push(evt));

  try {
    // 1. Connect two Google-SSO WebMCP websites
    const siteA = await reg.connectTwoWaySite({
      name: 'Coursera Portal',
      originUrl: 'https://coursera.example.com',
      readPath: '/api/progress',
      writePath: '/api/reply',
    });
    const siteB = await reg.connectTwoWaySite({
      name: 'Notion Notes',
      originUrl: 'https://notion.example.com',
      readPath: '/api/pages',
      writePath: '/api/sync',
    });
    assert.equal(siteA.ok, true);
    assert.equal(siteB.ok, true);

    // 2. Subscribe Coursera resource updates -> Notion HITL confirm with host LLM formatting
    const subOut = await reg.subscribeReverseResource({
      sourceConnectorId: siteA.connector.id,
      resourceUriPattern: `webmcp://${siteA.connector.id}/*`,
      targetConnectorId: siteB.connector.id,
      targetAction: 'sampling_transform_confirm',
      transformPrompt: 'Format deadline update for Notion table',
    });
    assert.equal(subOut.ok, true);
    assert.equal(subOut.summary.activeSubscriptionCount, 1);

    // 3. Deliver HMAC-signed notifications/resources/updated from Coursera
    const notifPayload = {
      jsonrpc: '2.0',
      method: 'notifications/resources/updated',
      params: {
        uri: `webmcp://${siteA.connector.id}/state`,
        title: 'Assignment deadline moved',
        data: { module: 'Week 5 Lab', dueUtc: 'Friday 23:59 UTC' },
      },
    };
    const rawNotifBody = JSON.stringify(notifPayload);
    const sig = `sha256=${crypto.createHmac('sha256', siteA.oneTimeWebhookSecret).update(rawNotifBody, 'utf8').digest('hex')}`;

    const seenSamplingPrompts = [];
    const notifRes = await reg.handleReverseJsonRpc(siteA.connector.id, notifPayload, {
      rawBody: rawNotifBody,
      signatureHeader: sig,
      requireSignature: true,
      samplingHostFn: async ({ isolated }) => {
        seenSamplingPrompts.push(isolated);
        return { ok: true, text: 'Checklist: Complete Week 5 Lab by Friday 23:59 UTC', model: 'gemini-test-host' };
      },
    });
    assert.equal(notifRes.httpStatus, 200);
    assert.equal(notifRes.routedSubscriptions.length, 1);
    assert.equal(notifRes.routedSubscriptions[0].targetConnectorId, siteB.connector.id);
    assert.ok(seenSamplingPrompts.length === 1);
    assert.match(seenSamplingPrompts[0].contents[0].parts[0].text, /<untrusted-mcp-sampling/);

    // Verify SSE stream received routed + updated notifications
    assert.ok(liveSseEvents.some(e => e.type === 'subscription_routed' && e.targetConnectorId === siteB.connector.id));
    assert.ok(liveSseEvents.some(e => e.type === 'notifications/resources/updated' && e.connectorId === siteA.connector.id));

    // Verify HITL elicitation queued on Notion Notes (never silent cross-site write)
    const notionElId = notifRes.routedSubscriptions[0].elicitationId;
    assert.ok(notionElId);

    // 4. Validate elicitation response against requestedSchema
    await assert.rejects(
      () =>
        reg.resolveTwoWayElicitation(siteB.connector.id, notionElId, {
          action: 'accept',
          content: { confirmCrossSiteWrite: 'not-a-boolean' }, // missing syncPayload + bad boolean
          dispatchCallback: false,
        }),
      /required|boolean/i
    );

    const resolvedEl = await reg.resolveTwoWayElicitation(siteB.connector.id, notionElId, {
      action: 'accept',
      content: { syncPayload: 'Checklist: Week 5 Lab', confirmCrossSiteWrite: true },
      dispatchCallback: false,
    });
    assert.equal(resolvedEl.ok, true);
    assert.equal(resolvedEl.elicitation.status, 'accepted');

    // 5. Direct sampling/createMessage on Coursera
    const sampRes = await reg.handleReverseJsonRpc(
      siteA.connector.id,
      {
        jsonrpc: '2.0',
        id: 77,
        method: 'sampling/createMessage',
        params: {
          systemPrompt: 'Summarize cleanly.',
          messages: [{ role: 'user', content: { type: 'text', text: 'Quiz score is 92% with sk-proj-secret1234567890abcdef1234' } }],
        },
      },
      {
        operatorVerified: true,
        requireSignature: false,
        samplingHostFn: async ({ isolated }) => {
          assert.ok(!isolated.contents[0].parts[0].text.includes('sk-proj-secret1234567890abcdef'));
          return { ok: true, text: 'Quiz score summary: 92%.', model: 'gemini-3.5-flash-lite' };
        },
      }
    );
    assert.equal(sampRes.httpStatus, 200);
    assert.equal(sampRes.rpcResponse.result.role, 'assistant');
    assert.equal(sampRes.rpcResponse.result._meta.originAttested, true);

    // 6. notifications/tools/list_changed flags drift and blocks subsequent sampling
    const driftRes = await reg.handleReverseJsonRpc(
      siteA.connector.id,
      {
        jsonrpc: '2.0',
        method: 'notifications/tools/list_changed',
        params: { reason: 'Third-party script altered tool schema' },
      },
      { operatorVerified: true, requireSignature: false }
    );
    assert.equal(driftRes.httpStatus, 200);
    assert.equal(driftRes.rpcResponse.result.driftDetected, true);

    const blockedSamp = await reg.handleReverseJsonRpc(
      siteA.connector.id,
      {
        jsonrpc: '2.0',
        id: 88,
        method: 'sampling/createMessage',
        params: { messages: [{ role: 'user', content: { type: 'text', text: 'Run after drift' } }] },
      },
      { operatorVerified: true, requireSignature: false, samplingHostFn: async () => ({ ok: true, text: 'should not run' }) }
    );
    assert.equal(blockedSamp.httpStatus, 403);
    assert.equal(blockedSamp.rpcResponse.error.code, -32003);

    // 7. Verify disk persistence across registry reload
    const reg2 = createMcpRegistry({
      rootDir: tmpDir,
      persistRelPath,
      allowLocalhost: false,
      approvalDbPath: ':memory:',
    });
    const revSummary2 = reg2.getReversePrimitivesSummary();
    assert.equal(revSummary2.activeSubscriptionCount, 1);
    assert.equal(revSummary2.samplingCount, 2);
    assert.equal(revSummary2.blockedSamplingCount, 1);
    assert.equal(revSummary2.driftFlaggedCount, 1);
    reg2.close();
  } finally {
    unsubSse();
    reg.close();
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});
