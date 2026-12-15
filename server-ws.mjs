/**
 * server-ws.mjs
 *
 * Encapsulated WebSocket gateway for:
 *   - `/api/live` (Gemini Live voice/multimodal session bridge)
 *   - `/api/edge/ws` (Tenant edge event fan-out, client WASM RPC, companion nodes)
 *   - `/api/browser/takeover/:sessionId/stream` (Live interactive CDP takeover)
 */

import { WebSocketServer, WebSocket } from 'ws';
import {
  Behavior,
  InteractionStatus,
  Modality,
  ThinkingLevel,
  Type,
} from '@google/genai';
import {
  DEFAULT_OWNER_USER_ID,
  DEFAULT_PERSONAL_WORKSPACE_ID,
  hasMinimumRole,
  sanitizeTenantId,
} from './web/lib/tenancy-core.mjs';
import { constantTimeEqual } from './web/lib/duet-core.mjs';
import { DEFAULT_DOMAIN_PACK_ID, getBuiltInDomainPack } from './web/lib/domain-packs-core.mjs';
import { getKbToolDeclarations, makeThreadUid } from './web/lib/project-core.mjs';

export function sendWsJson(ws, payload) {
  if (ws && ws.readyState === WebSocket.OPEN) {
    try {
      ws.send(JSON.stringify(payload));
    } catch {}
  }
}

export function buildLiveVoiceSystemInstruction({
  activePack = null,
  voiceMode = 'drill',
  scenarioPrompt = 'Introduce yourself briefly.',
  threadContext = {},
} = {}) {
  const pack = activePack || getBuiltInDomainPack(DEFAULT_DOMAIN_PACK_ID);
  const packName = pack?.name || 'Workspace';
  const ctx = threadContext && typeof threadContext === 'object' ? threadContext : {};

  if (voiceMode === 'thread') {
    const baseRole =
      String(pack?.persona?.voiceThreadPrompt || '').trim() ||
      `You are the ${packName} Assistant in Voice-in-Chat mode.`;
    return [
      baseRole,
      ctx.title ? `Current thread: ${String(ctx.title).slice(0, 140)}.` : '',
      ctx.topicScope ? `Focused scope: ${String(ctx.topicScope).slice(0, 120)}.` : '',
      ctx.memory ? `Shared workspace memory:\n${String(ctx.memory).slice(0, 1500)}` : '',
      ctx.historySummary ? `Recent thread context:\n${String(ctx.historySummary).slice(0, 2000)}` : '',
      'Use your read-only knowledge base and workspace tools cleanly when asked about rules, files, tracked items, or domain records.',
      'Give crisp, high-signal spoken explanations in 2-4 concise sentences unless solving step-by-step.',
    ]
      .filter(Boolean)
      .join('\n');
  }

  const drillRole =
    String(pack?.persona?.voicePrompt || '').trim() ||
    `You are a sharp ${pack?.capabilities?.audioPromptPrefix || `${packName} Coach`} & Panelist in Voice mode.`;
  return `${drillRole} Scenario prompt: ${String(scenarioPrompt || 'Introduce yourself briefly.').slice(0, 1200)}. Wait for the user to speak first, then give sharp 1-2 sentence feedback + rapid follow-up.`;
}

export function attachWebSocketGateway(deps = {}) {
  const {
    server,
    rootReal,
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
    connectedBrowserClientWs,
    pendingBrowserClientRpcs,
  } = deps;

  const edgeWsClients = new Set();

  const liveWss = new WebSocketServer({
    noServer: true,
    maxPayload: 4 * 1024 * 1024,
  });
  const edgeWsWss = new WebSocketServer({
    noServer: true,
    maxPayload: 1024 * 1024,
  });
  const takeoverWsWss = new WebSocketServer({
    noServer: true,
    maxPayload: 512 * 1024,
  });
  const codingWsWss = new WebSocketServer({
    noServer: true,
    maxPayload: 1024 * 1024,
  });

  function deliverEdgeBroadcastLocally(evt) {
    if (!evt || typeof evt !== 'object' || !edgeWsClients.size) return;
    const targetWs = sanitizeTenantId(evt.workspaceId || DEFAULT_PERSONAL_WORKSPACE_ID, DEFAULT_PERSONAL_WORKSPACE_ID);
    const payload = JSON.stringify(evt);
    for (const client of edgeWsClients) {
      if (client.readyState === WebSocket.OPEN) {
        const clientWs = sanitizeTenantId(client.workspaceId || DEFAULT_PERSONAL_WORKSPACE_ID, DEFAULT_PERSONAL_WORKSPACE_ID);
        if (clientWs !== targetWs) continue;
        try {
          client.send(payload);
        } catch {}
      }
    }
  }

  function broadcastEdgeEvent(evt) {
    if (!evt || typeof evt !== 'object') return;
    deliverEdgeBroadcastLocally(evt);
    const coordinator = getCoordinator?.();
    const distributed = Boolean(
      coordinator?.isRemoteEnabled?.() || coordinator?.isClustered || coordinator?.isDistributed
    );
    if (distributed && typeof coordinator?.publish === 'function') {
      const stamped = evt.originReplicaId ? evt : { ...evt, originReplicaId: coordinator.replicaId };
      void coordinator.publish('edge:ws:broadcast', stamped).catch(() => {});
    }
  }

  const coordinator = getCoordinator?.();
  if (typeof coordinator?.subscribe === 'function') {
    void coordinator.subscribe('edge:ws:broadcast', evt => {
      if (!evt || (evt.originReplicaId && evt.originReplicaId === coordinator.replicaId)) return;
      deliverEdgeBroadcastLocally(evt);
    });
  }

  edgeWsWss.on('connection', (ws, request) => {
    const wsAuth = request?.wsAuth || {
      userId: DEFAULT_OWNER_USER_ID,
      workspaceId: DEFAULT_PERSONAL_WORKSPACE_ID,
      role: 'owner',
    };
    ws.workspaceId = sanitizeTenantId(wsAuth.workspaceId || DEFAULT_PERSONAL_WORKSPACE_ID, DEFAULT_PERSONAL_WORKSPACE_ID);
    ws.userId = String(wsAuth.userId || DEFAULT_OWNER_USER_ID);
    ws.role = String(wsAuth.role || 'owner');
    edgeWsClients.add(ws);
    const cleanup = () => {
      edgeWsClients.delete(ws);
      connectedBrowserClientWs?.delete?.(ws);
      companionManager?.unregisterSocket?.(ws);
    };
    ws.on('close', cleanup);
    ws.on('error', cleanup);
    ws.on('message', raw => {
      try {
        const msg = JSON.parse(typeof raw === 'string' ? raw : raw.toString('utf8'));
        if (!msg || typeof msg !== 'object') return;
        if (msg.type === 'ping') {
          sendWsJson(ws, { type: 'pong', ts: Date.now() });
          return;
        }
        if (msg.type === 'client_register') {
          connectedBrowserClientWs?.add?.(ws);
          const activeCoord = getCoordinator?.();
          if (activeCoord?.isClustered && activeCoord.setEx) {
            void activeCoord.setEx(`client:ws:${ws.workspaceId}`, activeCoord.replicaId, 120).catch(() => {});
          }
          sendWsJson(ws, {
            type: 'client_registered',
            ok: true,
            workspaceId: ws.workspaceId,
            capabilities: Array.isArray(msg.capabilities) ? msg.capabilities : ['sandbox_wasm'],
          });
          return;
        }
        if (msg.type === 'client_tool_result' && msg.rpcId) {
          const pending = pendingBrowserClientRpcs?.get?.(msg.rpcId);
          if (pending) {
            pendingBrowserClientRpcs.delete(msg.rpcId);
            pending.resolve({
              approved: msg.approved !== false,
              sandboxResult: msg.sandboxResult || null,
              error: msg.error || '',
            });
          }
          return;
        }
        if (msg.type === 'node_hello' || msg.type === 'node_heartbeat' || msg.type === 'node_rpc_response') {
          if (msg.type === 'node_hello') {
            const authHdr = String(request?.headers?.authorization || '').trim();
            const expectedSecret = String(process.env.WORKSPACE_AUTH_SECRET || '').trim();
            const hasBearer = Boolean(
              expectedSecret &&
                authHdr.toLowerCase().startsWith('bearer ') &&
                constantTimeEqual(authHdr.slice(7).trim(), expectedSecret)
            );
            const localEdge = getLocalEdge?.();
            const wsCtx = localEdge?.getWorkspaceContext?.(ws.workspaceId) || localEdge;
            const leaseStatus = wsCtx?.getLocalNodeStatus?.() || null;
            const matchesNode = Boolean(leaseStatus?.node?.nodeId && msg.nodeId && leaseStatus.node.nodeId === msg.nodeId);
            if (!hasBearer && !matchesNode && !request?.isTicketAuthenticated) {
              sendWsJson(ws, { type: 'node_error', error: 'Unauthorized companion node registration.' });
              return;
            }
          }
          companionManager?.handleIncomingMessage?.(ws, msg);
        }
      } catch {}
    });
  });

  takeoverWsWss.on('connection', async (ws, request) => {
    const sessionId = String(request?.takeoverSessionId || '').trim();
    const cleanup = () => {
      void browserSessionRuntime?.detachStreamSubscriber?.(sessionId, ws)?.catch?.(() => {});
    };
    ws.on('close', cleanup);
    ws.on('error', cleanup);
    ws.on('message', async raw => {
      let msg;
      try {
        msg = JSON.parse(typeof raw === 'string' ? raw : raw.toString('utf8'));
      } catch {
        sendWsJson(ws, { type: 'control_error', error: 'Invalid control frame JSON.' });
        return;
      }
      if (!msg || typeof msg !== 'object') return;
      if (msg.type === 'ping') {
        sendWsJson(ws, { type: 'pong', ts: Date.now() });
        return;
      }
      const res = await browserSessionRuntime.dispatchLiveInput(sessionId, msg);
      if (res && !res.ok && res.error) {
        sendWsJson(ws, { type: 'control_error', error: res.error });
      }
    });
    await browserSessionRuntime.attachStreamSubscriber(sessionId, ws).catch(err => {
      sendWsJson(ws, { type: 'stream_unavailable', error: String(err?.message || 'Stream attach failed.') });
    });
  });

  codingWsWss.on('connection', (ws, request) => {
    const wsAuth = request?.wsAuth || {
      userId: DEFAULT_OWNER_USER_ID,
      workspaceId: DEFAULT_PERSONAL_WORKSPACE_ID,
      role: 'owner',
    };
    ws.workspaceId = sanitizeTenantId(wsAuth.workspaceId || DEFAULT_PERSONAL_WORKSPACE_ID, DEFAULT_PERSONAL_WORKSPACE_ID);
    ws.codingSessionId = String(request?.codingSessionId || '').trim();
    if (ws.codingSessionId) {
      codingManager?.subscribeSession?.(ws.codingSessionId, ws);
    }
    sendWsJson(ws, {
      type: 'coding_ready',
      workspaceId: ws.workspaceId,
      sessionId: ws.codingSessionId,
    });

    const cleanup = () => {
      codingManager?.unsubscribeSocket?.(ws);
    };
    ws.on('close', cleanup);
    ws.on('error', cleanup);
    ws.on('message', async raw => {
      let msg;
      try {
        msg = JSON.parse(typeof raw === 'string' ? raw : raw.toString('utf8'));
      } catch {
        sendWsJson(ws, { type: 'coding_error', error: 'Invalid JSON frame.' });
        return;
      }
      if (!msg || typeof msg !== 'object') return;
      if (msg.type === 'ping') {
        sendWsJson(ws, { type: 'pong', ts: Date.now() });
        return;
      }
      if (!codingManager) {
        sendWsJson(ws, { type: 'coding_error', error: 'Coding session manager is unavailable.' });
        return;
      }
      const targetSessionId = String(msg.sessionId || ws.codingSessionId || '').trim();
      if (msg.type === 'subscribe' && targetSessionId) {
        const s = codingManager.getSession({ workspaceId: ws.workspaceId, sessionId: targetSessionId });
        if (!s) {
          sendWsJson(ws, { type: 'coding_error', error: `Session "${targetSessionId}" not found in workspace.` });
          return;
        }
        codingManager.unsubscribeSocket(ws);
        ws.codingSessionId = targetSessionId;
        codingManager.subscribeSession(targetSessionId, ws);
        sendWsJson(ws, { type: 'subscribed', sessionId: targetSessionId, branch: s.branch });
        return;
      }
      if (!hasMinimumRole(wsAuth.role || 'owner', 'member')) {
        sendWsJson(ws, { type: 'coding_error', error: 'Viewer role cannot execute coding commands.' });
        return;
      }
      if (msg.type === 'exec' && targetSessionId) {
        const res = await codingManager.execInSession({
          workspaceId: ws.workspaceId,
          sessionId: targetSessionId,
          command: msg.command,
          args: msg.args,
          cwd: msg.cwd || '',
          timeoutMs: msg.timeoutMs,
        });
        if (!res.ok && res.error) {
          sendWsJson(ws, { type: 'terminal_error', sessionId: targetSessionId, error: res.error });
        }
        return;
      }
      if (msg.type === 'diagnostics' && targetSessionId) {
        await codingManager.runDiagnostics({
          workspaceId: ws.workspaceId,
          sessionId: targetSessionId,
          relPath: msg.path || '',
        });
        return;
      }
      if (msg.type === 'diff' && targetSessionId) {
        await codingManager.getDiff({
          workspaceId: ws.workspaceId,
          sessionId: targetSessionId,
        });
      }
    });
  });

  liveWss.on('connection', async (clientWs, request) => {
    const localEdge = getLocalEdge?.();
    const wsAuth = request?.wsAuth || {
      userId: DEFAULT_OWNER_USER_ID,
      workspaceId: DEFAULT_PERSONAL_WORKSPACE_ID,
      role: 'owner',
    };
    const wsId = sanitizeTenantId(wsAuth.workspaceId || DEFAULT_PERSONAL_WORKSPACE_ID, DEFAULT_PERSONAL_WORKSPACE_ID);
    const wsMcp = await getMcpRegistryForWorkspaceAsync(wsId);
    const tracker = getCooldownTrackerForWorkspace(wsId);
    const wsCtx = (await localEdge?.getWorkspaceContextAsync?.(wsId)) || localEdge?.getWorkspaceContext?.(wsId) || localEdge;
    let session = null;
    let closed = false;
    let connecting = false;
    let sampleRate = 16000;

    const cleanup = () => {
      closed = true;
      const active = session;
      session = null;
      if (active) {
        try {
          active.close();
        } catch {}
      }
    };

    clientWs.on('close', cleanup);
    clientWs.on('error', cleanup);

    clientWs.on('message', async raw => {
      if (closed) return;
      let msg;
      try {
        msg = JSON.parse(typeof raw === 'string' ? raw : raw.toString('utf8'));
      } catch {
        sendWsJson(clientWs, { type: 'error', error: 'Invalid JSON frame.' });
        return;
      }
      if (!msg || typeof msg !== 'object') return;

      if (msg.type === 'setup') {
        if (session || connecting) return;
        if (!hasMinimumRole(wsAuth.role || 'owner', 'member')) {
          sendWsJson(clientWs, { type: 'error', error: 'Viewer role cannot start Gemini Live voice sessions.' });
          clientWs.close();
          return;
        }
        connecting = true;
        const quota = await enforceTenantQuotaForRequest(wsId);
        if (!quota.allowed) {
          connecting = false;
          sendWsJson(clientWs, {
            type: 'error',
            error: quota.message || 'Workspace quota reached or no Gemini API key configured.',
          });
          clientWs.close();
          return;
        }
        const keys = quota.keys;

        const scenarioPrompt = String(msg.prompt || 'Introduce yourself briefly.').trim().slice(0, 1200);
        sampleRate = Number(msg.sampleRate) === 8000 ? 8000 : 16000;
        const initMode = Boolean(msg.initMode);
        const voiceMode = msg.mode === 'thread' ? 'thread' : 'drill';
        const ctx = msg.threadContext && typeof msg.threadContext === 'object' ? msg.threadContext : {};
        const thinkingLevel = voiceMode === 'thread' ? ThinkingLevel.HIGH : initMode ? ThinkingLevel.MINIMAL : ThinkingLevel.HIGH;
        const orderedKeys = getOrderedKeyEntries(keys, 0, tracker);
        const activePack = await resolveActiveDomainPackAsync(String(msg.domainPackId || ''), wsId);
        let lastErr = null;

        const liveSystemInstruction = buildLiveVoiceSystemInstruction({
          activePack,
          voiceMode,
          scenarioPrompt,
          threadContext: ctx,
        });

        const backlogLabel = activePack?.capabilities?.trackerLabel || 'tracker files and backlog summaries';
        const liveTools =
          voiceMode === 'thread'
            ? [
                {
                  functionDeclarations: [
                    ...getKbToolDeclarations().map(d => ({ ...d, behavior: Behavior.NON_BLOCKING })),
                    {
                      name: 'list_study_backlog',
                      description: `List workspace ${backlogLabel.toLowerCase()}, mistake/signal log counts, and summaries.`,
                      behavior: Behavior.NON_BLOCKING,
                      parameters: {
                        type: Type.OBJECT,
                        properties: {
                          subject: { type: Type.STRING, description: 'Optional category/subject filter' },
                        },
                      },
                    },
                  ],
                },
              ]
            : undefined;

        for (let pos = 0; pos < orderedKeys.length; pos++) {
          if (closed) break;
          const { idx, apiKey } = orderedKeys[pos];
          const liveAi = getLiveAiClient(apiKey);
          if (!liveAi) continue;

          let sawOpenOrMsg = false;
          try {
            const liveConfig = {
              responseModalities: [Modality.AUDIO],
              thinkingConfig: { thinkingLevel },
              inputAudioTranscription: {},
              outputAudioTranscription: {},
              realtimeInputConfig: {
                automaticActivityDetection: {
                  disabled: false,
                  endOfSpeechSensitivity: 'END_SENSITIVITY_HIGH',
                  silenceDurationMs: initMode ? 350 : 600,
                },
              },
              contextWindowCompression: { slidingWindow: {} },
              systemInstruction: liveSystemInstruction,
              ...(liveTools ? { tools: liveTools } : {}),
            };

            const liveSession = await liveAi.live.connect({
              model: 'gemini-4-live',
              config: liveConfig,
              callbacks: {
                onmessage: async message => {
                  sawOpenOrMsg = true;
                  if (Array.isArray(message?.toolCall?.functionCalls) && message.toolCall.functionCalls.length) {
                    const functionResponses = [];
                    for (const fc of message.toolCall.functionCalls) {
                      const callId = fc.id || makeThreadUid('livetc');
                      sendWsJson(clientWs, {
                        type: 'toolEvent',
                        id: callId,
                        name: fc.name,
                        status: 'running',
                      });
                      let resultObj = {};
                      let summary = fc.name;
                      try {
                        if (fc.name === 'list_study_backlog') {
                          const raw = await wsMcp.executeTool('study-actions', 'list_study_backlog', fc.args || {});
                          resultObj = { content: raw?.content?.[0]?.text || JSON.stringify(raw) };
                          summary = 'Loaded workspace backlog';
                        } else {
                          const exec = await executeServerKbTool(fc.name, fc.args || {}, {
                            rootDir: rootReal,
                            workspaceId: wsId,
                            topicScope: String(ctx.topicScope || ''),
                            defaultIntent: 'tutor',
                            filterEnabled: false,
                            citedSources: [],
                          });
                          resultObj = exec.toolResult || {};
                          summary = exec.summary || fc.name;
                        }
                        sendWsJson(clientWs, {
                          type: 'toolEvent',
                          id: callId,
                          name: fc.name,
                          status: 'done',
                          summary,
                        });
                      } catch (toolErr) {
                        resultObj = { error: String(toolErr?.message || 'Tool execution failed') };
                        sendWsJson(clientWs, {
                          type: 'toolEvent',
                          id: callId,
                          name: fc.name,
                          status: 'error',
                          summary: resultObj.error,
                        });
                      }
                      functionResponses.push({
                        id: fc.id,
                        name: fc.name,
                        response: resultObj,
                      });
                    }
                    if (session === liveSession && !closed) {
                      try {
                        liveSession.sendToolResponse({ functionResponses });
                      } catch {}
                    }
                  }

                  const sc = message?.serverContent;
                  if (!sc) return;
                  if (sc.interrupted) {
                    sendWsJson(clientWs, { type: 'interrupted' });
                  }
                  if (sc.inputTranscription?.text) {
                    sendWsJson(clientWs, { type: 'inputTranscript', text: sc.inputTranscription.text });
                  }
                  if (sc.outputTranscription?.text) {
                    sendWsJson(clientWs, { type: 'outputTranscript', text: sc.outputTranscription.text });
                  }
                  for (const part of sc.modelTurn?.parts || []) {
                    if (part.inlineData?.data) {
                      sendWsJson(clientWs, { type: 'audio', data: part.inlineData.data });
                    }
                    if (part.text && !part.thought) {
                      sendWsJson(clientWs, { type: 'text', text: part.text });
                    }
                  }
                  const istat = sc.interactionStatus;
                  if (istat || sc.turnComplete) {
                    sendWsJson(clientWs, {
                      type: 'status',
                      interactionStatus:
                        istat === InteractionStatus.IN_PROGRESS
                          ? 'IN_PROGRESS'
                          : istat === InteractionStatus.IDLE
                            ? 'IDLE'
                            : String(istat || ''),
                      turnComplete: Boolean(sc.turnComplete),
                    });
                  }
                },
                onerror: errEvent => {
                  if (closed) return;
                  const errText = formatGeminiError(errEvent?.error || errEvent, 'Gemini Live Voice error.');
                  sendWsJson(clientWs, { type: 'error', error: errText });
                },
                onclose: () => {
                  if (session === liveSession) {
                    session = null;
                    if (!closed) {
                      try {
                        clientWs.close();
                      } catch {}
                    }
                  }
                },
              },
            });

            if (closed) {
              try {
                liveSession.close();
              } catch {}
              return;
            }
            tracker.markSuccess(idx);
            try {
              wsCtx?.recordQuotaUsage?.({ kind: 'live_voice', model: 'gemini-4-live', tokensEst: 300 });
            } catch {}
            session = liveSession;
            connecting = false;
            sendWsJson(clientWs, {
              type: 'ready',
              workspaceId: wsId,
              domainPackId: activePack?.id || DEFAULT_DOMAIN_PACK_ID,
              sampleRate,
              voiceMode,
              thinkingLevel: voiceMode === 'thread' ? 'HIGH' : initMode ? 'MINIMAL' : 'HIGH',
            });
            return;
          } catch (err) {
            lastErr = err;
            if (!sawOpenOrMsg && isKeyAuthOrDisabledError(err)) {
              tracker.markKeyDisabled(idx);
            }
            if (pos + 1 < orderedKeys.length && shouldRotateGeminiKey(err)) {
              continue;
            }
            break;
          }
        }

        connecting = false;
        if (!closed) {
          sendWsJson(clientWs, {
            type: 'error',
            error: formatGeminiError(lastErr, 'Unable to connect to Gemini Live Voice.'),
          });
          try {
            clientWs.close();
          } catch {}
        }
        return;
      }

      if (!session) return;

      if (
        msg.type === 'audio' &&
        typeof msg.data === 'string' &&
        msg.data.length > 0 &&
        msg.data.length <= 2 * 1024 * 1024 &&
        /^[A-Za-z0-9+/=]+$/.test(msg.data)
      ) {
        const rate = Number(msg.sampleRate) === 8000 ? 8000 : sampleRate;
        const mimeType =
          typeof msg.mimeType === 'string' && /^audio\/pcm;rate=(8000|16000)$/.test(msg.mimeType)
            ? msg.mimeType
            : `audio/pcm;rate=${rate}`;
        try {
          session.sendRealtimeInput({
            audio: { data: msg.data, mimeType },
          });
        } catch (err) {
          sendWsJson(clientWs, { type: 'error', error: formatGeminiError(err, 'Audio send failed.') });
        }
      } else if (msg.type === 'audioStreamEnd') {
        try {
          session.sendRealtimeInput({ audioStreamEnd: true });
        } catch {}
      } else if (msg.type === 'text' && typeof msg.text === 'string' && msg.text.trim()) {
        try {
          session.sendClientContent({
            turns: [{ role: 'user', parts: [{ text: msg.text.trim().slice(0, 2000) }] }],
            turnComplete: true,
          });
        } catch {}
      }
    });
  });

  async function resolveUpgradeRoute(request) {
    let pathname = '';
    let ticket = '';
    let nodeId = '';
    let requestedWs = '';
    try {
      const u = new URL(request.url || '/', 'http://localhost');
      pathname = u.pathname;
      ticket = String(u.searchParams.get('ticket') || '').trim();
      nodeId = String(u.searchParams.get('nodeId') || '').trim();
      requestedWs = String(u.searchParams.get('workspaceId') || '').trim();
    } catch {
      return { action: 'destroy', status: 400 };
    }

    const localEdge = getLocalEdge?.();
    const authHdr = String(request.headers?.authorization || '').trim();
    const expectedSecret = String(process.env.WORKSPACE_AUTH_SECRET || '').trim();
    const bearerOk = Boolean(
      expectedSecret &&
        authHdr.toLowerCase().startsWith('bearer ') &&
        constantTimeEqual(authHdr.slice(7).trim(), expectedSecret)
    );

    if (pathname === '/api/live') {
      const ticketCtx = ticket
        ? typeof localEdge?.consumeWsTicketWithContextAsync === 'function'
          ? await localEdge.consumeWsTicketWithContextAsync(ticket)
          : localEdge?.consumeWsTicketWithContext?.(ticket)
        : null;
      let cookieCtx = null;
      if (!ticketCtx && !bearerOk) {
        const originCheck = verifyExpressSameOrigin(request);
        if (originCheck.ok) {
          cookieCtx = await localEdge?.resolveUpgradeAuthContext?.(request)?.catch?.(() => null);
        }
      }
      if (!ticketCtx && !bearerOk && !cookieCtx) {
        const needsBootstrap = await localEdge?.authService?.needsInitialBootstrap?.()?.catch?.(() => false);
        const originCheck = verifyExpressSameOrigin(request);
        if (!needsBootstrap || !originCheck.ok) {
          return { action: 'reject', status: 401, statusText: 'Unauthorized' };
        }
      }
      const wsAuth = ticketCtx ||
        cookieCtx || {
          userId: DEFAULT_OWNER_USER_ID,
          workspaceId: sanitizeTenantId(requestedWs || DEFAULT_PERSONAL_WORKSPACE_ID, DEFAULT_PERSONAL_WORKSPACE_ID),
          role: 'owner',
        };
      return { action: 'upgrade', target: 'live', wss: liveWss, wsAuth };
    }

    if (pathname === '/api/edge/ws') {
      const ticketCtx = ticket
        ? typeof localEdge?.consumeWsTicketWithContextAsync === 'function'
          ? await localEdge.consumeWsTicketWithContextAsync(ticket)
          : localEdge?.consumeWsTicketWithContext?.(ticket)
        : null;
      const targetWsForNode = sanitizeTenantId(requestedWs || DEFAULT_PERSONAL_WORKSPACE_ID, DEFAULT_PERSONAL_WORKSPACE_ID);
      const wsCtx =
        (await localEdge?.getWorkspaceContextAsync?.(targetWsForNode)) ||
        localEdge?.getWorkspaceContext?.(targetWsForNode) ||
        localEdge;
      const leaseStatus = wsCtx?.getLocalNodeStatus?.() || null;
      const nodeLeaseOk = Boolean(nodeId && leaseStatus?.node?.nodeId === nodeId && !leaseStatus?.node?.revoked);
      if (!ticketCtx && !bearerOk && !nodeLeaseOk) {
        return { action: 'reject', status: 401, statusText: 'Unauthorized' };
      }
      const wsAuth = ticketCtx || {
        userId: DEFAULT_OWNER_USER_ID,
        workspaceId: targetWsForNode,
        role: 'owner',
      };
      return {
        action: 'upgrade',
        target: 'edge',
        wss: edgeWsWss,
        wsAuth,
        isTicketAuthenticated: Boolean(ticketCtx || bearerOk),
      };
    }

    const takeoverMatch = pathname.match(/^\/api\/browser\/takeover\/([A-Za-z0-9_-]{3,64})\/stream$/);
    if (takeoverMatch) {
      const sessionId = takeoverMatch[1];
      const ticketCtx = ticket
        ? typeof localEdge?.consumeWsTicketWithContextAsync === 'function'
          ? await localEdge.consumeWsTicketWithContextAsync(ticket)
          : localEdge?.consumeWsTicketWithContext?.(ticket)
        : null;
      let cookieCtx = null;
      if (!ticketCtx && !bearerOk) {
        const originCheck = verifyExpressSameOrigin(request);
        if (originCheck.ok) {
          cookieCtx = await localEdge?.resolveUpgradeAuthContext?.(request)?.catch?.(() => null);
        }
      }
      if (!ticketCtx && !bearerOk && !cookieCtx) {
        return { action: 'reject', status: 401, statusText: 'Unauthorized' };
      }
      const existing = browserSessionRuntime?.getSessionPublicStateAsync
        ? await browserSessionRuntime.getSessionPublicStateAsync(sessionId)
        : browserSessionRuntime?.getSessionPublicState?.(sessionId);
      if (!existing) {
        return { action: 'reject', status: 404, statusText: 'Not Found' };
      }
      const authCtx = ticketCtx || cookieCtx;
      if (
        authCtx &&
        sanitizeTenantId(existing.workspaceId || DEFAULT_PERSONAL_WORKSPACE_ID) !==
          sanitizeTenantId(authCtx.workspaceId || DEFAULT_PERSONAL_WORKSPACE_ID)
      ) {
        return { action: 'reject', status: 403, statusText: 'Forbidden' };
      }
      const wsAuth = authCtx || {
        userId: DEFAULT_OWNER_USER_ID,
        workspaceId: existing.workspaceId || DEFAULT_PERSONAL_WORKSPACE_ID,
        role: 'owner',
      };
      return { action: 'upgrade', target: 'takeover', wss: takeoverWsWss, wsAuth, takeoverSessionId: sessionId };
    }

    if (pathname === '/api/coding/ws') {
      const u = new URL(request.url || '/', 'http://localhost');
      const sessionId = String(u.searchParams.get('sessionId') || '').trim();
      const ticketCtx = ticket
        ? typeof localEdge?.consumeWsTicketWithContextAsync === 'function'
          ? await localEdge.consumeWsTicketWithContextAsync(ticket)
          : localEdge?.consumeWsTicketWithContext?.(ticket)
        : null;
      let cookieCtx = null;
      if (!ticketCtx && !bearerOk) {
        const originCheck = verifyExpressSameOrigin(request);
        if (originCheck.ok) {
          cookieCtx = await localEdge?.resolveUpgradeAuthContext?.(request)?.catch?.(() => null);
        }
      }
      if (!ticketCtx && !bearerOk && !cookieCtx) {
        const needsBootstrap = await localEdge?.authService?.needsInitialBootstrap?.()?.catch?.(() => false);
        const originCheck = verifyExpressSameOrigin(request);
        if (!needsBootstrap || !originCheck.ok) {
          return { action: 'reject', status: 401, statusText: 'Unauthorized' };
        }
      }
      const wsAuth = ticketCtx ||
        cookieCtx || {
          userId: DEFAULT_OWNER_USER_ID,
          workspaceId: sanitizeTenantId(requestedWs || DEFAULT_PERSONAL_WORKSPACE_ID, DEFAULT_PERSONAL_WORKSPACE_ID),
          role: 'owner',
        };
      if (sessionId && codingManager && !codingManager.getSession({ workspaceId: wsAuth.workspaceId, sessionId })) {
        return { action: 'reject', status: 404, statusText: 'Coding session not found' };
      }
      return { action: 'upgrade', target: 'coding', wss: codingWsWss, wsAuth, codingSessionId: sessionId };
    }

    return { action: 'destroy', status: 404 };
  }

  async function handleUpgrade(request, socket, head) {
    try {
      const decision = await resolveUpgradeRoute(request);
      if (decision.action === 'reject') {
        socket.write(`HTTP/1.1 ${decision.status} ${decision.statusText || 'Error'}\r\nConnection: close\r\n\r\n`);
        socket.destroy();
        return;
      }
      if (decision.action !== 'upgrade' || !decision.wss) {
        socket.destroy();
        return;
      }
      request.wsAuth = decision.wsAuth;
      if (decision.isTicketAuthenticated) request.isTicketAuthenticated = true;
      if (decision.takeoverSessionId) request.takeoverSessionId = decision.takeoverSessionId;
      if (decision.codingSessionId) request.codingSessionId = decision.codingSessionId;
      decision.wss.handleUpgrade(request, socket, head, ws => {
        decision.wss.emit('connection', ws, request);
      });
    } catch {
      try {
        socket.destroy();
      } catch {}
    }
  }

  if (server && typeof server.on === 'function') {
    server.on('upgrade', handleUpgrade);
  }

  function close() {
    for (const wss of [liveWss, edgeWsWss, takeoverWsWss, codingWsWss]) {
      try {
        wss.close();
      } catch {}
    }
  }

  return {
    liveWss,
    edgeWsWss,
    takeoverWsWss,
    codingWsWss,
    edgeWsClients,
    deliverEdgeBroadcastLocally,
    broadcastEdgeEvent,
    resolveUpgradeRoute,
    handleUpgrade,
    close,
  };
}
