import test from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createMcpRegistry } from '../server-mcp.mjs';
import {
  validateAndAuthorizeToolApprovalCore,
  buildWorkerWaitClarification,
  buildApprovalNotificationPayload,
} from '../web/lib/agent-runtime-core.mjs';
import {
  coerceFieldsToJsonSchema,
  normalizeServerInitiatedCheckpointEnvelope,
  detectServerInitiatedCheckpointFromToolResult,
  buildUnifiedBlockingCheckpointApproval,
  resolveServerInitiatedCheckpointSubmission,
} from '../web/lib/mcp-reverse-primitives-core.mjs';

test('Step 4: validateAndAuthorizeToolApprovalCore enforces schema validation, handles decline, and prevents false arg-tamper errors on reverse checkpoints', async () => {
  const conn = {
    id: 'site-deploy-mgr',
    name: 'Deploy Manager',
    endpoint: 'https://deploy.example.com',
    attestedDigest: 'sha256_valid',
    driftDetected: false,
    twoWayChannel: { origin: 'https://deploy.example.com' },
  };

  const env = normalizeServerInitiatedCheckpointEnvelope({
    kind: 'elicitation/create',
    payload: {
      message: 'Select deployment cluster and replica count',
      requestedSchema: {
        type: 'object',
        properties: {
          cluster: { type: 'string', enum: ['us-central', 'europe-west'], title: 'Cluster' },
          replicas: { type: 'integer', minimum: 1, maximum: 10, title: 'Replicas' },
        },
        required: ['cluster', 'replicas'],
      },
    },
    connector: conn,
    toolName: 'scale_cluster',
  });

  const approval = buildUnifiedBlockingCheckpointApproval({
    envelope: env,
    connector: conn,
    toolName: 'scale_cluster',
  });

  const pendingAction = approval.pendingToolAction;

  // 1. Missing required field fails with HTTP 400 checkpoint_schema_validation_failed
  const failRes = await validateAndAuthorizeToolApprovalCore({
    body: {
      approvalId: pendingAction.approvalId,
      approved: true,
      formAction: 'accept',
      formContent: { cluster: 'us-central' }, // missing replicas
    },
    pendingAction,
    storedAction: pendingAction,
    pendingToolName: 'scale_cluster',
  });
  assert.equal(failRes.ok, false);
  assert.equal(failRes.status, 400);
  assert.equal(failRes.body.code, 'checkpoint_schema_validation_failed');
  assert.ok(failRes.body.errors.some(e => e.includes('replicas') || e.includes('Replicas')));

  // 2. Out-of-range integer fails
  const rangeRes = await validateAndAuthorizeToolApprovalCore({
    body: {
      approvalId: pendingAction.approvalId,
      approved: true,
      formAction: 'accept',
      formContent: { cluster: 'us-central', replicas: 99 },
    },
    pendingAction,
    storedAction: pendingAction,
    pendingToolName: 'scale_cluster',
  });
  assert.equal(rangeRes.ok, false);
  assert.equal(rangeRes.status, 400);
  assert.equal(rangeRes.body.code, 'checkpoint_schema_validation_failed');

  // 3. Valid schema input succeeds without false arg_tamper_detected error
  const passRes = await validateAndAuthorizeToolApprovalCore({
    body: {
      approvalId: pendingAction.approvalId,
      approved: true,
      formAction: 'accept',
      formContent: { cluster: 'europe-west', replicas: 4 },
    },
    pendingAction,
    storedAction: pendingAction,
    pendingToolName: 'scale_cluster',
  });
  assert.equal(passRes.ok, true);
  assert.equal(passRes.isReverseCheckpoint, true);
  assert.equal(passRes.formAction, 'accept');
  assert.equal(passRes.formContent?.cluster, 'europe-west');
  assert.equal(passRes.formContent?.replicas, 4);

  // 4. Decline path succeeds without filling schema fields
  const declineRes = await validateAndAuthorizeToolApprovalCore({
    body: {
      approvalId: pendingAction.approvalId,
      approved: false,
      formAction: 'decline',
      formContent: null,
    },
    pendingAction,
    storedAction: pendingAction,
    pendingToolName: 'scale_cluster',
  });
  assert.equal(declineRes.ok, true);
  assert.equal(declineRes.isReverseCheckpoint, true);
  assert.equal(declineRes.formAction, 'decline');

  // 5. Worker wait clarification and notification preserve checkpoint kind & schema
  const clar = buildWorkerWaitClarification({ pendingAction, targetNodeId: 'node_123' });
  assert.equal(clar.kind, 'mcp_reverse_checkpoint');
  assert.equal(clar.checkpointKind, 'elicitation/create');
  assert.ok(clar.requestedSchema);

  const notif = buildApprovalNotificationPayload({
    pendingAction,
    threadId: 'th_456',
    jobId: 'job_789',
  });
  assert.equal(notif.kind, 'mcp_reverse_checkpoint');
  assert.match(notif.title, /Deploy Manager|Input Requested/);
});

test('Step 4: Streamable HTTP MCP server async task input_required & submitCheckpointContinuation flow', async () => {
  let taskStatus = 'working';
  let receivedContinuation = null;

  const mockServer = http.createServer((req, res) => {
    let raw = '';
    req.on('data', chunk => (raw += chunk));
    req.on('end', () => {
      let body = {};
      try {
        body = JSON.parse(raw);
      } catch {}

      if (body.method === 'initialize') {
        res.writeHead(200, { 'Content-Type': 'application/json', 'mcp-session-id': 'sess_123' });
        res.end(
          JSON.stringify({
            jsonrpc: '2.0',
            id: body.id,
            result: {
              protocolVersion: '2025-11-25',
              capabilities: { tools: {}, tasks: {} },
              serverInfo: { name: 'Mock Streamable Bank', version: '1.0.0' },
            },
          })
        );
        return;
      }

      if (body.method === 'tools/list') {
        res.writeHead(200, { 'Content-Type': 'application/json' });
        res.end(
          JSON.stringify({
            jsonrpc: '2.0',
            id: body.id,
            result: {
              tools: [
                {
                  name: 'transfer_funds',
                  description: 'Transfer funds with 2FA task input',
                  inputSchema: { type: 'object', properties: { amount: { type: 'number' } } },
                },
              ],
            },
          })
        );
        return;
      }

      if (body.method === 'tools/call') {
        // Return async task handle
        res.writeHead(200, { 'Content-Type': 'application/json' });
        res.end(
          JSON.stringify({
            jsonrpc: '2.0',
            id: body.id,
            result: {
              task: {
                taskId: 'task_e2e_42',
                status: 'working',
                pollInterval: 25,
                message: 'Processing transaction...',
              },
            },
          })
        );
        return;
      }

      if (body.method === 'tasks/get') {
        res.writeHead(200, { 'Content-Type': 'application/json' });
        if (taskStatus === 'working') {
          taskStatus = 'input_required';
          res.end(
            JSON.stringify({
              jsonrpc: '2.0',
              id: body.id,
              result: {
                task: {
                  taskId: 'task_e2e_42',
                  status: 'input_required',
                  message: 'Enter 6-digit confirmation code sent to operator email',
                  requestedSchema: {
                    type: 'object',
                    properties: {
                      authCode: { type: 'string', minLength: 6, maxLength: 6, title: 'Auth Code' },
                    },
                    required: ['authCode'],
                  },
                },
              },
            })
          );
        } else {
          res.end(
            JSON.stringify({
              jsonrpc: '2.0',
              id: body.id,
              result: {
                task: {
                  taskId: 'task_e2e_42',
                  status: 'completed',
                  message: 'Transaction committed successfully.',
                },
              },
            })
          );
        }
        return;
      }

      if (body.method === 'tasks/input') {
        receivedContinuation = body.params;
        taskStatus = 'completed';
        res.writeHead(200, { 'Content-Type': 'application/json' });
        res.end(
          JSON.stringify({
            jsonrpc: '2.0',
            id: body.id,
            result: {
              status: 'completed',
              content: [{ type: 'text', text: 'Auth code verified. Execution completed.' }],
            },
          })
        );
        return;
      }

      res.writeHead(404);
      res.end('Not Found');
    });
  });

  await new Promise(resolve => mockServer.listen(0, '127.0.0.1', resolve));
  const port = mockServer.address().port;
  const serverUrl = `http://127.0.0.1:${port}/mcp`;

  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'ai-kb-mcp-step4-'));
  const reg = createMcpRegistry({
    rootDir: tmpDir,
    persistRelPath: '.data/connectors.json',
    allowLocalhost: true,
    approvalDbPath: ':memory:',
  });

  try {
    const connOut = await reg.upsertConnector({
      name: 'Mock Streamable Bank',
      transport: 'streamable_http',
      endpoint: serverUrl,
      enabled: true,
    });
    assert.equal(connOut.connector.name, 'Mock Streamable Bank');

    // Initial tool call triggers async task polling and breaks immediately on input_required
    const toolExec = await reg.executeTool(connOut.connector.id, 'transfer_funds', { amount: 500 });
    assert.equal(toolExec.inputRequired, true);
    assert.equal(toolExec.task?.status, 'input_required');
    assert.ok(toolExec.task?.requestedSchema?.properties?.authCode);

    // Envelope detection
    const detected = detectServerInitiatedCheckpointFromToolResult(toolExec, connOut.connector, {
      toolName: 'transfer_funds',
    });
    assert.ok(detected);
    assert.equal(detected.kind, 'input_required');
    assert.equal(detected.envelope.taskId, 'task_e2e_42');

    // Submit continuation via submitCheckpointContinuation
    const contRes = await reg.submitCheckpointContinuation(
      connOut.connector.id,
      'transfer_funds',
      { amount: 500 },
      {
        action: 'accept',
        taskId: detected.envelope.taskId,
        envelopeId: detected.envelope.envelopeId,
        content: { authCode: '918273' },
      }
    );

    assert.ok(contRes);
    assert.equal(receivedContinuation?.taskId, 'task_e2e_42');
    assert.equal(receivedContinuation?.content?.authCode, '918273');
    assert.equal(receivedContinuation?.action, 'accept');
  } finally {
    reg.close();
    await new Promise(resolve => mockServer.close(resolve));
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

test('Step 4: Reverse sampling/createMessage with requireCheckpointApproval queues envelope and resolves via resolveTwoWayElicitation', async () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'ai-kb-mcp-samp-'));
  const reg = createMcpRegistry({
    rootDir: tmpDir,
    persistRelPath: '.data/connectors.json',
    allowLocalhost: true,
    approvalDbPath: ':memory:',
  });

  try {
    const site = await reg.connectTwoWaySite({
      name: 'Coursera Tutor',
      originUrl: 'https://coursera.example.com',
      readPath: '/api/read',
      writePath: '/api/write',
    });

    const sseEvents = [];
    const unsub = reg.subscribeReverseEvents(e => sseEvents.push(e));

    // Handle inbound sampling/createMessage with requireCheckpointApproval: true
    const sampRes = await reg.handleReverseJsonRpc(
      site.connector.id,
      {
        jsonrpc: '2.0',
        id: 101,
        method: 'sampling/createMessage',
        params: {
          systemPrompt: 'Summarize lab hints.',
          messages: [{ role: 'user', content: { type: 'text', text: 'Generate exercise hint' } }],
        },
      },
      {
        operatorVerified: true,
        requireSignature: false,
        requireCheckpointApproval: true,
      }
    );

    assert.equal(sampRes.httpStatus, 202);
    assert.equal(sampRes.rpcResponse.result.status, 'pending_approval');
    assert.ok(sampRes.checkpointEnvelope);
    assert.equal(sampRes.checkpointEnvelope.kind, 'sampling/createMessage');
    assert.ok(sampRes.checkpointEnvelope.isolatedSamplingPrompt);

    // Verify pending checkpoint record in connector
    const updatedSite = reg.getConnector(site.connector.id);
    const pendingCp = updatedSite.pendingElicitations.find(e => e.elicitationId === sampRes.checkpointEnvelope.elicitationId);
    assert.ok(pendingCp);
    assert.equal(pendingCp.checkpointKind, 'sampling/createMessage');

    // Operator resolves the checkpoint with form content
    const resolved = await reg.resolveTwoWayElicitation(site.connector.id, pendingCp.elicitationId, {
      action: 'accept',
      content: { confirmSampling: true, editedInstructionOverride: 'Keep hints under 2 sentences.' },
      dispatchCallback: false,
    });

    assert.equal(resolved.ok, true);
    assert.equal(resolved.elicitation.status, 'accepted');
    assert.equal(resolved.elicitation.responseContent.confirmSampling, true);

    unsub();
  } finally {
    reg.close();
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});
