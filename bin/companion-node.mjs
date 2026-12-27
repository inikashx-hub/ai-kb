#!/usr/bin/env node
/**
 * AI KB Companion Node Daemon (`local_nodes` outbound WebSocket tunnel).
 * Connects outbound from the user's laptop/home server/VPS to Express or Cloudflare Worker
 * `/api/edge/ws` so Free-tier Workers get unattended bash, Python, and persistent Chromium
 * execution over the active leased tunnel.
 */

import WebSocket from 'ws';
import os from 'node:os';
import { createExpressSandboxRuntime } from '../server-sandbox.mjs';
import {
  createBrowserSessionRuntime,
  runWebBrowseExtract,
  runWebInteractiveStep,
} from '../server-browser.mjs';
import { validateLocalNodeCommand } from '../web/lib/duet-core.mjs';

export function createCompanionDaemonRpcHandler({
  sandboxRuntime,
  browserSessionRuntime,
  allowLoopbackForTest = false,
} = {}) {
  const sbx = sandboxRuntime || createExpressSandboxRuntime();
  const bsr = browserSessionRuntime || createBrowserSessionRuntime({ sandboxRuntime: sbx, allowLoopbackForTest });

  return async function handleRpc(method, params = {}) {
    if (method === 'sandbox_run') {
      return sbx.runCode(params.workspaceId || 'default', params.language || 'python', params.args || {});
    }
    if (method === 'vm_tool') {
      if (params.toolName === 'vm_exec') {
        const fullCmd = [params.args?.command || '', ...(params.args?.args || [])].join(' ');
        const cmdChk = validateLocalNodeCommand(fullCmd);
        if (!cmdChk.safe && !cmdChk.allowed) {
          return { ok: false, error: cmdChk.reason || 'Command rejected by local_nodes policy.' };
        }
      }
      return sbx.executeVmTool(params.toolName, params.args || {}, { workspaceId: params.workspaceId || 'default' });
    }
    if (method === 'browser_extract') {
      return runWebBrowseExtract(params, { allowLoopbackForTest, sessionRuntime: bsr });
    }
    if (method === 'browser_step') {
      return runWebInteractiveStep({ ...params, approved: true }, { allowLoopbackForTest, sessionRuntime: bsr });
    }
    if (method === 'browser_takeover') {
      const op = String(params.op || 'open');
      if (op === 'open') return bsr.openOrParkSession(params);
      if (op === 'action') return bsr.performHumanAction(params.sessionId, params);
      if (op === 'handback') return bsr.handBackToAgent(params.sessionId);
      if (op === 'state') return bsr.getSessionPublicState(params.sessionId);
      if (op === 'close') return bsr.closeSession(params.sessionId);
    }
    if (method === 'browser_credential_inject') {
      return bsr.injectCredentialsIntoSession(params.sessionId || '', params);
    }
    throw new Error(`Unsupported companion RPC method: ${method}`);
  };
}

export async function connectCompanionNodeDaemon({
  serverUrl,
  authToken,
  nodeId,
  nodeName = os.hostname(),
  platform = process.platform,
  capabilities = ['python', 'node', 'vm_tools', 'chromium'],
  sandboxRuntime = null,
  browserSessionRuntime = null,
  allowLoopbackForTest = false,
} = {}) {
  const baseHttp = String(serverUrl || '').replace(/\/+$/, '');
  if (!baseHttp) throw new Error('serverUrl is required');

  // Acquire one-time WS ticket using workspace auth token
  const ticketResp = await fetch(`${baseHttp}/api/edge/ws-ticket`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      ...(authToken ? { Authorization: `Bearer ${authToken}` } : {}),
    },
    body: JSON.stringify({ nodeId }),
  });
  if (!ticketResp.ok) {
    throw new Error(`Failed to obtain WS ticket (HTTP ${ticketResp.status})`);
  }
  const { ticket } = await ticketResp.json();
  const wsUrl = `${baseHttp.replace(/^http/i, 'ws')}/api/edge/ws?ticket=${encodeURIComponent(ticket)}&role=companion&nodeId=${encodeURIComponent(nodeId || '')}`;

  const handleRpc = createCompanionDaemonRpcHandler({
    sandboxRuntime,
    browserSessionRuntime,
    allowLoopbackForTest,
  });

  const ws = new WebSocket(wsUrl, {
    headers: authToken ? { Authorization: `Bearer ${authToken}` } : undefined,
  });

  await new Promise((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error('Companion WebSocket connection timed out')), 8000);
    ws.once('open', () => {
      clearTimeout(timer);
      ws.send(JSON.stringify({
        type: 'node_hello',
        nodeId,
        nodeName,
        platform,
        capabilities,
      }));
      resolve();
    });
    ws.once('error', err => {
      clearTimeout(timer);
      reject(err);
    });
  });

  const hbTimer = setInterval(() => {
    if (ws.readyState === WebSocket.OPEN) {
      ws.send(JSON.stringify({ type: 'node_heartbeat', nodeId, ts: Date.now() }));
    }
  }, 20_000);
  hbTimer.unref?.();

  ws.on('message', async raw => {
    let msg = null;
    try {
      msg = JSON.parse(typeof raw === 'string' ? raw : raw.toString('utf8'));
    } catch {
      return;
    }
    if (!msg || msg.type !== 'node_rpc_request' || !msg.rpcId) return;
    try {
      const result = await handleRpc(msg.method, msg.params || {});
      ws.send(JSON.stringify({
        type: 'node_rpc_response',
        rpcId: msg.rpcId,
        ok: true,
        result,
      }));
    } catch (err) {
      ws.send(JSON.stringify({
        type: 'node_rpc_response',
        rpcId: msg.rpcId,
        ok: false,
        error: String(err?.message || 'Companion RPC error'),
      }));
    }
  });

  ws.once('close', () => clearInterval(hbTimer));

  return {
    ws,
    close: () => {
      clearInterval(hbTimer);
      try { ws.close(); } catch {}
    },
  };
}

// Run as CLI if executed directly (`node bin/companion-node.mjs`)
if (import.meta.url === `file://${process.argv[1]}`) {
  const serverUrl = process.env.AIKB_SERVER_URL || 'http://127.0.0.1:3000';
  const authToken = process.env.WORKSPACE_AUTH_SECRET || process.env.AIKB_WORKSPACE_TOKEN || '';
  const nodeId = process.env.AIKB_NODE_ID || '';
  if (!nodeId || !authToken) {
    console.error('Usage: AIKB_NODE_ID=<id> WORKSPACE_AUTH_SECRET=<token> [AIKB_SERVER_URL=https://...] node bin/companion-node.mjs');
    process.exit(1);
  }
  connectCompanionNodeDaemon({ serverUrl, authToken, nodeId })
    .then(() => console.log(`[ai-kb companion] Connected tunnel for node "${nodeId}" -> ${serverUrl}`))
    .catch(err => {
      console.error('[ai-kb companion] Failed:', err.message);
      process.exit(1);
    });
}
