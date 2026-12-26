/**
 * server-ws.mjs
 *
 * Unified WebSocket Gateway attaching to HTTP `upgrade` events:
 *   - `/api/edge/ws`    (browser edge push, Tier-0 WASM client tool RPCs, companion node tunnel)
 *   - `/api/node/ws`    (dedicated companion node tunnel alias)
 *   - `/api/coding/ws`  (live coding worktree terminal/diff/diagnostics stream)
 *   - `/api/browser/takeover/:sessionId/stream` (live CDP screencast & Privacy Mode input bridge)
 *   - `/api/live`       (Gemini Live interactive voice + KB tool bridge)
 */

import { WebSocket, WebSocketServer } from 'ws';
import {
  DEFAULT_PERSONAL_WORKSPACE_ID,
  hasMinimumRole,
  sanitizeTenantId,
} from './web/lib/tenancy-core.mjs';
import {
  formatProjectSourcePromptHeader,
  getKbToolDeclarations,
  normalizeRoleThinkingLevel,
} from './web/lib/project-core.mjs';
import {
  buildToolInstructionsSection,
} from './web/lib/project-core.mjs';
import { logSwallowed } from './lib/error-log.mjs';

function rejectUpgrade(socket, statusCode = 401, message = 'Unauthorized') {
  try {
    socket.write(`HTTP/1.1 ${statusCode} ${message}\r\nConnection: close\r\nContent-Type: text/plain\r\n\r\n${message}`);
  } catch (_err) { logSwallowed('server-ws:L30', _err); }
  try { socket.destroy(); } catch (_err) { logSwallowed('server-ws:L31', _err); }
}

function safeJsonParse(raw) {
  try {
    return JSON.parse(typeof raw === 'string' ? raw : raw.toString('utf8'));
  } catch (_err) { logSwallowed('server-ws:L37', _err); return null; }
}

export function attachWebSocketGateway({
  server,
  rootReal = process.cwd(),
  getLocalEdge,
  getCoordinator,
  getMcpRegistryForWorkspaceAsync,
  getCooldownTrackerForWorkspace,
  enforceTenantQuotaForRequest,
  resolveActiveDomainPackAsync,
  verifyExpressSameOrigin,
  getOrderedKeyEntries,
  getLiveAiClient,
  formatGeminiError,
  isKeyAuthOrDisabledError,
  shouldRotateGeminiKey,
  executeServerKbTool,
  browserSessionRuntime,
  codingManager,
  companionManager,
  connectedBrowserClientWs = new Set(),
  pendingBrowserClientRpcs = new Map(),
} = {}) {
  const wss = new WebSocketServer({ noServer: true });
  const edgeSubscribers = new Set(); // ws

  const authenticateUpgrade = async (req, parsedUrl, { allowTicket = true, minRole = 'viewer' } = {}) => {
    const edge = getLocalEdge?.();
    if (!edge) {
      return { ok: false, status: 503, error: 'Auth router not ready' };
    }
    const ticket = allowTicket ? String(parsedUrl.searchParams.get('ticket') || '').trim() : '';
    if (ticket) {
      const tCtx = edge.consumeWsTicketWithContextAsync
        ? await edge.consumeWsTicketWithContextAsync(ticket)
        : (edge.consumeWsTicketWithContext ? edge.consumeWsTicketWithContext(ticket) : null);
      if (tCtx && (tCtx.ok === true || (tCtx.ok !== false && (tCtx.workspaceId || tCtx.userId)))) {
        const wsId = sanitizeTenantId(tCtx.workspaceId || parsedUrl.searchParams.get('workspaceId') || DEFAULT_PERSONAL_WORKSPACE_ID, DEFAULT_PERSONAL_WORKSPACE_ID);
        return {
          ok: true,
          workspaceId: wsId,
          userId: String(tCtx.userId || ''),
          role: String(tCtx.role || 'member'),
          nodeId: String(tCtx.nodeId || parsedUrl.searchParams.get('nodeId') || ''),
          via: 'ticket',
        };
      }
      return { ok: false, status: 401, error: 'Invalid or expired WebSocket ticket' };
    }

    if (typeof edge.resolveUpgradeAuthContextAsync === 'function') {
      const ctx = await edge.resolveUpgradeAuthContextAsync(req, {
        workspaceId: parsedUrl.searchParams.get('workspaceId') || '',
        minRole,
      });
      if (ctx?.ok) return ctx;
      return { ok: false, status: ctx?.status || 401, error: ctx?.error || 'Unauthorized' };
    }
    if (typeof edge.resolveUpgradeAuthContext === 'function') {
      const ctx = await edge.resolveUpgradeAuthContext(req);
      if (ctx?.ok) {
        const role = String(ctx.role || 'member');
        if (!hasMinimumRole(role, minRole)) {
          return { ok: false, status: 403, error: 'Insufficient workspace role' };
        }
        return {
          ...ctx,
          workspaceId: sanitizeTenantId(ctx.workspaceId || parsedUrl.searchParams.get('workspaceId') || DEFAULT_PERSONAL_WORKSPACE_ID, DEFAULT_PERSONAL_WORKSPACE_ID),
        };
      }
    }
    const rawExplicitWs = String(parsedUrl.searchParams.get('workspaceId') || '').trim();
    const resolvedExplicitWs = sanitizeTenantId(rawExplicitWs || '', DEFAULT_PERSONAL_WORKSPACE_ID);
    const hasExplicitNonDefaultWs = Boolean(rawExplicitWs) && resolvedExplicitWs !== DEFAULT_PERSONAL_WORKSPACE_ID;
    const needsBootstrap = typeof edge.authService?.needsInitialBootstrap === 'function'
      ? await edge.authService.needsInitialBootstrap()
      : false;
    if (
      needsBootstrap === true &&
      !hasExplicitNonDefaultWs &&
      typeof verifyExpressSameOrigin === 'function' &&
      verifyExpressSameOrigin(req)?.ok
    ) {
      return {
        ok: true,
        workspaceId: DEFAULT_PERSONAL_WORKSPACE_ID,
        userId: 'owner',
        role: 'owner',
        via: 'unbootstrapped_same_origin',
      };
    }
    return { ok: false, status: 401, error: 'WebSocket authentication required' };
  };

  const broadcastEdgeEventLocal = evt => {
    if (!evt || typeof evt !== 'object') return;
    const targetWs = evt.workspaceId
      ? sanitizeTenantId(evt.workspaceId, DEFAULT_PERSONAL_WORKSPACE_ID)
      : '';
    const json = JSON.stringify(evt);
    for (const ws of edgeSubscribers) {
      if (ws.readyState !== WebSocket.OPEN) continue;
      if (targetWs && ws.workspaceId && ws.workspaceId !== targetWs) continue;
      try {
        ws.send(json);
      } catch (_err) { logSwallowed('server-ws:L146', _err); }
    }
  };

  const broadcastEdgeEvent = evt => {
    broadcastEdgeEventLocal(evt);
    const coordinator = getCoordinator?.();
    if (coordinator?.isDistributed && typeof coordinator.publish === 'function') {
      void coordinator.publish('edge:broadcast', {
        ...evt,
        originReplicaId: coordinator.replicaId || '',
      }).catch(() => {});
    }
  };

  let unsubCoordinatorBroadcast = null;
  const coordinator = getCoordinator?.();
  if (coordinator?.isDistributed && typeof coordinator.subscribe === 'function') {
    void Promise.resolve(
      coordinator.subscribe('edge:broadcast', evt => {
        if (!evt || typeof evt !== 'object') return;
        if (evt.originReplicaId && coordinator.replicaId && evt.originReplicaId === coordinator.replicaId) return;
        broadcastEdgeEventLocal(evt);
      })
    )
      .then(unsub => { unsubCoordinatorBroadcast = unsub; })
      .catch(() => {});
  }

  const handleEdgeOrNodeWs = (ws, req, parsedUrl, auth, forceCompanion = false) => {
    const role = forceCompanion ? 'companion' : String(parsedUrl.searchParams.get('role') || 'client').toLowerCase();
    ws.workspaceId = auth.workspaceId;
    ws.userId = auth.userId;

    if (role === 'companion') {
      ws.on('message', raw => {
        const msg = safeJsonParse(raw);
        if (!msg) return;
        companionManager?.handleIncomingMessage?.(ws, msg);
      });
      ws.on('close', () => {
        companionManager?.unregisterSocket?.(ws);
      });
      return;
    }

    edgeSubscribers.add(ws);
    connectedBrowserClientWs.add(ws);
    const coord = getCoordinator?.();
    if (coord?.isClustered && typeof coord.setEx === 'function' && coord.replicaId) {
      void coord.setEx(`client:ws:${auth.workspaceId}`, 300, coord.replicaId).catch(() => {});
    }
    try {
      ws.send(JSON.stringify({ type: 'edge_ready', workspaceId: auth.workspaceId }));
    } catch (_err) { logSwallowed('server-ws:L200', _err); }

    ws.on('message', raw => {
      const msg = safeJsonParse(raw);
      if (!msg || typeof msg !== 'object') return;
      if (msg.type === 'ping') {
        try { ws.send(JSON.stringify({ type: 'pong', ts: Date.now() })); } catch (_err) { logSwallowed('server-ws:L206', _err); }
        return;
      }
      if (msg.type === 'client_tool_response' && msg.rpcId) {
        const pending = pendingBrowserClientRpcs.get(String(msg.rpcId));
        if (pending) {
          pendingBrowserClientRpcs.delete(String(msg.rpcId));
          pending.resolve(msg.result ?? (msg.error ? { ok: false, error: msg.error } : { ok: true }));
        }
      }
    });

    ws.on('close', () => {
      edgeSubscribers.delete(ws);
      connectedBrowserClientWs.delete(ws);
    });
  };

  const handleCodingWs = (ws, parsedUrl, auth) => {
    const sessionId = String(parsedUrl.searchParams.get('sessionId') || '').trim();
    if (!sessionId || !codingManager) {
      try { ws.send(JSON.stringify({ type: 'coding_error', error: 'sessionId is required' })); } catch (_err) { logSwallowed('server-ws:L227', _err); }
      ws.close(1008, 'sessionId required');
      return;
    }
    const existing = codingManager.listSessions(auth.workspaceId).find(s => s.sessionId === sessionId);
    if (!existing) {
      try { ws.send(JSON.stringify({ type: 'coding_error', error: 'Coding session not found for workspace' })); } catch (_err) { logSwallowed('server-ws:L233', _err); }
      ws.close(1008, 'Coding session not found');
      return;
    }
    try {
      ws.send(JSON.stringify({ type: 'coding_ready', sessionId, session: existing }));
    } catch (_err) { logSwallowed('server-ws:L239', _err); }
    const unsub = codingManager.subscribeSession(sessionId, evt => {
      if (ws.readyState !== WebSocket.OPEN) return;
      try { ws.send(JSON.stringify(evt)); } catch (_err) { logSwallowed('server-ws:L242', _err); }
    });
    ws.on('close', () => {
      unsub();
    });
  };

  const handleTakeoverWs = async (ws, sessionId, auth) => {
    if (!browserSessionRuntime) {
      ws.close(1011, 'Browser runtime unavailable');
      return;
    }
    const pub = browserSessionRuntime.getSessionPublicStateAsync
      ? await browserSessionRuntime.getSessionPublicStateAsync(sessionId)
      : browserSessionRuntime.getSessionPublicState(sessionId);
    if (!pub) {
      try { ws.send(JSON.stringify({ type: 'error', error: 'Browser takeover session not found.' })); } catch (_err) { logSwallowed('server-ws:L258', _err); }
      ws.close(1008, 'Session not found');
      return;
    }
    if (sanitizeTenantId(pub.workspaceId, DEFAULT_PERSONAL_WORKSPACE_ID) !== auth.workspaceId) {
      try { ws.send(JSON.stringify({ type: 'error', error: 'Session belongs to another workspace.' })); } catch (_err) { logSwallowed('server-ws:L263', _err); }
      ws.close(1008, 'Forbidden');
      return;
    }

    await browserSessionRuntime.attachStreamSubscriber(sessionId, ws);
    ws.on('message', async raw => {
      const msg = safeJsonParse(raw);
      if (!msg) return;
      const out = await browserSessionRuntime.dispatchLiveInput(sessionId, msg);
      if (out && out.type === 'pong') {
        try { ws.send(JSON.stringify(out)); } catch (_err) { logSwallowed('server-ws:L274', _err); }
      } else if (out && out.ok === false && out.error) {
        try { ws.send(JSON.stringify({ type: 'error', error: out.error })); } catch (_err) { logSwallowed('server-ws:L276', _err); }
      }
    });
    ws.on('close', () => {
      void browserSessionRuntime.detachStreamSubscriber(sessionId, ws).catch(() => {});
    });
  };

  const handleLiveVoiceWs = async (ws, auth) => {
    let liveSession = null;
    let activeCfg = null;
    let toolAbortCtrl = null;
    const sendJson = obj => {
      if (ws.readyState === WebSocket.OPEN) {
        try { ws.send(JSON.stringify(obj)); } catch (_err) { logSwallowed('server-ws:L290', _err); }
      }
    };

    const closeLive = () => {
      try { toolAbortCtrl?.abort?.(); } catch (_err) { logSwallowed('server-ws:L295', _err); }
      try { liveSession?.close?.(); } catch (_err) { logSwallowed('server-ws:L296', _err); }
      liveSession = null;
    };

    ws.on('close', closeLive);

    ws.on('message', async raw => {
      const msg = safeJsonParse(raw);
      if (!msg || typeof msg !== 'object') return;

      if (msg.type === 'start') {
        closeLive();
        if (typeof enforceTenantQuotaForRequest === 'function') {
          const qc = await enforceTenantQuotaForRequest(auth.workspaceId);
          if (!qc.allowed) {
            sendJson({ type: 'error', error: qc.message || 'Quota exceeded' });
            return;
          }
        }
        const keys = typeof getOrderedKeyEntries === 'function' ? getOrderedKeyEntries(0) : [];
        if (!keys.length) {
          sendJson({ type: 'error', error: 'Server GEMINI_API_KEY is not configured.' });
          return;
        }

        const activePack = resolveActiveDomainPackAsync
          ? await resolveActiveDomainPackAsync(msg.domainPackId || '', auth.workspaceId)
          : null;
        const sysParts = [
          `You are the live voice tutor for ${activePack?.name || 'the AI Knowledge Base'}. Keep spoken answers clear, structured, and concise.`,
          msg.instructions ? `Project Instructions:\n${String(msg.instructions).slice(0, 4000)}` : '',
          msg.projectMemory ? `Shared Project Memory:\n${String(msg.projectMemory).slice(0, 3000)}` : '',
          Array.isArray(msg.sources) && msg.sources.length
            ? `Sources:\n${msg.sources.slice(0, 8).map(s => formatProjectSourcePromptHeader(s, { includeCategory: true })).join('\n')}`
            : '',
          buildToolInstructionsSection('worker', { activePack }),
        ].filter(Boolean);
        const systemInstruction = sysParts.join('\n\n');
        const toolDecls = msg.enableTools === false ? [] : getKbToolDeclarations();
        const tracker = getCooldownTrackerForWorkspace?.(auth.workspaceId);
        const liveModel = String(process.env.AIKB_LIVE_MODEL || 'gemini-2.5-flash-native-audio-preview-09-2025');

        activeCfg = { topicScope: String(msg.topicScope || ''), filterEnabled: msg.filterEnabled !== false };

        let connected = false;
        let lastErr = null;
        for (const entry of keys) {
          const ai = getLiveAiClient?.(entry.apiKey);
          if (!ai?.live?.connect) continue;
          try {
            toolAbortCtrl = new AbortController();
            liveSession = await ai.live.connect({
              model: liveModel,
              config: {
                responseModalities: ['AUDIO'],
                systemInstruction: { parts: [{ text: systemInstruction }] },
                ...(toolDecls.length ? { tools: [{ functionDeclarations: toolDecls }] } : {}),
                inputAudioTranscription: {},
                outputAudioTranscription: {},
              },
              callbacks: {
                onopen: () => {
                  sendJson({ type: 'ready', model: liveModel, thinkingLevel: normalizeRoleThinkingLevel(msg.thinkingLevel, 'LOW', false) });
                },
                onmessage: async serverMsg => {
                  const sc = serverMsg?.serverContent;
                  if (sc?.interrupted) sendJson({ type: 'interrupted' });
                  if (sc?.inputTranscription?.text) sendJson({ type: 'inputTranscript', text: sc.inputTranscription.text });
                  if (sc?.outputTranscription?.text) sendJson({ type: 'outputTranscript', text: sc.outputTranscription.text });
                  if (Array.isArray(sc?.modelTurn?.parts)) {
                    for (const part of sc.modelTurn.parts) {
                      if (part?.text) sendJson({ type: 'text', text: part.text });
                      if (part?.inlineData?.data && String(part.inlineData.mimeType || '').startsWith('audio/')) {
                        sendJson({ type: 'audio', data: part.inlineData.data, mimeType: part.inlineData.mimeType });
                      }
                    }
                  }
                  if (sc?.turnComplete) {
                    sendJson({ type: 'status', turnComplete: true, interactionStatus: 'IDLE' });
                  }
                  const calls = serverMsg?.toolCall?.functionCalls;
                  if (Array.isArray(calls) && calls.length && typeof executeServerKbTool === 'function') {
                    const responses = [];
                    for (const fc of calls) {
                      const exec = await executeServerKbTool(fc.name, fc.args || {}, {
                        rootDir: rootReal,
                        topicScope: activeCfg.topicScope,
                        filterEnabled: activeCfg.filterEnabled,
                        abortSignal: toolAbortCtrl.signal,
                        citedSources: [],
                      });
                      sendJson({ type: 'toolEvent', name: fc.name, status: exec?.toolResult?.error ? 'error' : 'done', summary: exec?.summary || '' });
                      responses.push({
                        ...(fc.id ? { id: fc.id } : {}),
                        name: fc.name,
                        response: { result: exec?.toolResult || {} },
                      });
                    }
                    try {
                      await liveSession?.sendToolResponse?.({ functionResponses: responses });
                    } catch (_err) { logSwallowed('server-ws:L396', _err); }
                  }
                },
                onerror: e => {
                  sendJson({ type: 'error', error: formatGeminiError ? formatGeminiError(e, 'Live session error') : String(e?.message || 'Live error') });
                },
                onclose: () => {
                  sendJson({ type: 'status', interactionStatus: 'IDLE' });
                },
              },
            });
            tracker?.markSuccess?.(entry.idx);
            connected = true;
            break;
          } catch (err) {
            lastErr = err;
            if (isKeyAuthOrDisabledError?.(err)) tracker?.markKeyDisabled?.(entry.idx);
            if (!shouldRotateGeminiKey?.(err)) break;
          }
        }
        if (!connected) {
          sendJson({
            type: 'error',
            error: formatGeminiError ? formatGeminiError(lastErr, 'Could not connect to Gemini Live') : String(lastErr?.message || 'Live connect failed'),
          });
        }
        return;
      }

      if (!liveSession) return;
      if (msg.type === 'audio' && msg.data) {
        try {
          await liveSession.sendRealtimeInput({
            media: { data: String(msg.data), mimeType: String(msg.mimeType || 'audio/pcm;rate=16000') },
          });
        } catch (_err) { logSwallowed('server-ws:L431', _err); }
      } else if (msg.type === 'audioEnd') {
        try { await liveSession.sendRealtimeInput({ audioStreamEnd: true }); } catch (_err) { logSwallowed('server-ws:L433', _err); }
      } else if (msg.type === 'text' && msg.text) {
        try {
          await liveSession.sendClientContent({
            turns: [{ role: 'user', parts: [{ text: String(msg.text) }] }],
            turnComplete: true,
          });
        } catch (_err) { logSwallowed('server-ws:L440', _err); }
      } else if (msg.type === 'stop') {
        closeLive();
      }
    });
  };

  const resolveUpgradeRoute = async req => {
    let parsedUrl;
    try {
      parsedUrl = new URL(req?.url || '/', 'http://127.0.0.1');
    } catch {
      return { action: 'reject', status: 400, error: 'Bad Request' };
    }

    const pathname = parsedUrl.pathname;
    const takeoverMatch = pathname.match(/^\/api\/browser\/takeover\/([a-zA-Z0-9_-]{3,64})\/stream$/);
    const isEdgeWs = pathname === '/api/edge/ws';
    const isNodeWs = pathname === '/api/node/ws';
    const isCodingWs = pathname === '/api/coding/ws';
    const isLiveWs = pathname === '/api/live';

    if (!isEdgeWs && !isNodeWs && !isCodingWs && !takeoverMatch && !isLiveWs) {
      return { action: 'ignore' };
    }

    const minRole = isNodeWs || takeoverMatch || isLiveWs || isCodingWs ? 'member' : 'viewer';
    const auth = await authenticateUpgrade(req, parsedUrl, { allowTicket: true, minRole });
    if (!auth.ok) {
      return { action: 'reject', status: auth.status || 401, error: auth.error || 'Unauthorized' };
    }

    if (!isNodeWs && !parsedUrl.searchParams.has('ticket') && typeof verifyExpressSameOrigin === 'function') {
      const originChk = verifyExpressSameOrigin(req);
      if (!originChk.ok && (req?.headers?.origin || req?.headers?.referer)) {
        return { action: 'reject', status: 403, error: 'Cross-site WebSocket rejected' };
      }
    }

    if (takeoverMatch && browserSessionRuntime) {
      const sessionId = takeoverMatch[1];
      const pub = browserSessionRuntime.getSessionPublicStateAsync
        ? await browserSessionRuntime.getSessionPublicStateAsync(sessionId)
        : browserSessionRuntime.getSessionPublicState(sessionId);
      if (pub && sanitizeTenantId(pub.workspaceId, DEFAULT_PERSONAL_WORKSPACE_ID) !== auth.workspaceId) {
        return { action: 'reject', status: 403, error: 'Session belongs to another workspace.' };
      }
    }

    return {
      action: 'accept',
      parsedUrl,
      auth,
      isEdgeWs,
      isNodeWs,
      isCodingWs,
      takeoverSessionId: takeoverMatch ? takeoverMatch[1] : '',
      isLiveWs,
    };
  };

  const onUpgrade = async (req, socket, head) => {
    const decision = await resolveUpgradeRoute(req);
    if (decision.action === 'ignore') {
      return;
    }
    if (decision.action === 'reject') {
      rejectUpgrade(socket, decision.status || 401, decision.error || 'Unauthorized');
      return;
    }

    const { parsedUrl, auth, isEdgeWs, isNodeWs, isCodingWs, takeoverSessionId, isLiveWs } = decision;
    wss.handleUpgrade(req, socket, head, ws => {
      if (isEdgeWs || isNodeWs) {
        handleEdgeOrNodeWs(ws, req, parsedUrl, auth, isNodeWs);
      } else if (isCodingWs) {
        handleCodingWs(ws, parsedUrl, auth);
      } else if (takeoverSessionId) {
        void handleTakeoverWs(ws, takeoverSessionId, auth);
      } else if (isLiveWs) {
        void handleLiveVoiceWs(ws, auth);
      }
    });
  };

  if (server && typeof server.on === 'function') {
    server.on('upgrade', onUpgrade);
  }

  const close = () => {
    if (typeof unsubCoordinatorBroadcast === 'function') {
      try { void unsubCoordinatorBroadcast(); } catch (_err) { logSwallowed('server-ws:L531', _err); }
    }
    if (server && typeof server.off === 'function') {
      server.off('upgrade', onUpgrade);
    }
    try { wss.close(); } catch (_err) { logSwallowed('server-ws:L536', _err); }
  };

  return {
    broadcastEdgeEvent,
    resolveUpgradeRoute,
    close,
  };
}
