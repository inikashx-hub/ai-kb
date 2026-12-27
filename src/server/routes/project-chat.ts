import type { Express, Request, Response } from 'express';
import { Type } from '@google/genai';
import {
  DEFAULT_PRIMARY_TEXT_MODEL,
  findNextCascadeIndex,
  formatGeminiError,
  isKeyAuthOrDisabledError,
  isModelUnavailableError,
  isModelWideOverloadError,
  isVertexExpressKey,
  planProactiveModelCascade,
  resolveThinkingLevelForModel,
  shouldRotateGeminiKey,
  unwrapGeminiError,
} from '../../../server-keys.mjs';
import { executeServerKbTool } from '../../../server-kb-tools.mjs';
import { isValidAgentRunId } from '../../../server-runs.mjs';
import { extractGraphUpdatesFromChatTurn } from '../../../web/lib/knowledge-graph-core.mjs';
import {
  computeExternalStateEpoch,
  validateAndAuthorizeToolApprovalCore,
} from '../../../web/lib/agent-runtime-core.mjs';
import {
  addIfcDeclassificationToState,
  addIfcEndorsementToState,
  buildIfcDeclassificationRecord,
  buildIfcEndorsementRecord,
  normalizeRunIfcState,
} from '../../../web/lib/fides-ifc-core.mjs';
import { widenProgentPolicyWithAuthorization } from '../../../web/lib/progent-policy-core.mjs';
import {
  buildCoordinatorRetrievalGrounding,
  buildRoleFallbackModels,
  normalizeRoleThinkingLevel,
  normalizeRoutableModelId,
} from '../../../web/lib/project-core.mjs';
import { sanitizeTenantId } from '../../../web/lib/tenancy-core.mjs';
import { selectFollowupChipsForTurn } from '../../../web/lib/sleep-time-compute-core.mjs';
import {
  buildDeterministicCompactionSummary,
  buildFocusedCompactionPrompt,
  computeContextBreakdown,
  estimateTextTokens,
  filterToolsForPlanMode,
  getCodingToolDeclarations,
  isCodeDomainPack,
} from '../../../web/lib/coding-session-core.mjs';
import {
  buildPyqCurrentAffairsPlan,
  formatPyqCurrentAffairsDocument,
  shouldAutoDeliverDailyCaDocument,
} from '../../../web/lib/web-search-mcp-core.mjs';
import { ROOT_REAL } from '../config/env.js';
import { THINKING_LEVEL_MAP, raceWithAbort, sleepWithAbort } from '../services/ai-runtime.js';
import {
  buildCodingSystemPrompt,
  loadCodingRepoInstructions,
} from '../services/coding-agent-loop.js';
import type { ServerRuntimeContext } from '../types.js';
import { logSwallowed } from '../services/error-log.js';

export function registerProjectChatRoutes(app: Express, ctx: ServerRuntimeContext): void {
  app.post('/api/project/chat', async (req: Request, res: Response) => {
    const tenant = await ctx.resolveExpressTenantAuth(req, { minRole: 'member' });
    if (!tenant.ok) return res.status(tenant.status || 401).json({ error: tenant.error });
    const quotaCheck = await ctx.enforceTenantQuotaForRequest(tenant.workspaceId);
    if (!quotaCheck.allowed) {
      return res.status(quotaCheck.status).json({
        error: quotaCheck.message,
        code: quotaCheck.code,
      });
    }
    const keys = quotaCheck.keys;
    const wsId = tenant.workspaceId;
    const wsCtx =
      (await ctx.localEdge?.getWorkspaceContextAsync?.(wsId)) ||
      ctx.localEdge?.getWorkspaceContext?.(wsId) ||
      ctx.localEdge;
    const wsMcp = await ctx.getMcpRegistryForWorkspaceAsync(wsId);

    const activePack = await ctx.resolveRequestDomainPackAsync(req, req.body || {}, wsId);
    const workspaceTokens = await ctx.resolveMergedWorkspaceTokens(req, activePack, null, wsId);
    const params = ctx.parseChatRequestParams(
      { ...(req.body || {}), workspaceId: wsId, actorUserId: tenant.userId },
      {
        workspaceId: wsId,
        actorUserId: tenant.userId,
        workspaceTokens,
        domainPackId: activePack.id,
        wsCtx,
        wsMcpRegistry: wsMcp,
      }
    );
    if (params.error) {
      return res.status(400).json({ error: params.error });
    }

    res.setHeader('Content-Type', 'text/event-stream; charset=utf-8');
    res.setHeader('Cache-Control', 'no-cache, no-transform');
    res.setHeader('Connection', 'keep-alive');
    res.flushHeaders?.();
    res.write(': connected\n\n');
    if (params.contextBudget || params.contextBreakdown || params.repoRules) {
      res.write(`data: ${JSON.stringify({
        ...(params.contextBudget ? { contextBudget: params.contextBudget } : {}),
        ...(params.contextBreakdown ? { contextBreakdown: params.contextBreakdown } : {}),
        ...(params.repoRules ? { repoRules: params.repoRules } : {}),
        planMode: Boolean(params.planMode),
      })}\n\n`);
    }

    let aborted = false;
    let activeAttemptController: AbortController | null = null;
    res.on('close', () => {
      if (!res.writableEnded) {
        aborted = true;
        activeAttemptController?.abort(new Error('Client disconnected'));
      }
    });

    const keepaliveTimer = setInterval(() => {
      if (!aborted && !res.writableEnded) {
        try {
          res.write(': keepalive\n\n');
        } catch (_err) { logSwallowed('project-chat:L124', _err); }
      }
    }, 4000);

    let gatheredText = '';
    let result: any = { completed: false, pausedForApproval: false, approval: null, lastErr: null, meta: {} };
    const latestUserPrompt =
      [...(params.contents || [])].reverse().find((m: any) => m.role === 'user')?.parts?.[0]?.text || '';
    if (shouldAutoDeliverDailyCaDocument(latestUserPrompt) && wsMcp?.executeTool) {
      try {
        const hdrTavily = String(req.headers['x-tavily-api-key'] || '').replace(/[\r\n]/g, '').trim().slice(0, 256);
        const hdrExa = String(req.headers['x-exa-api-key'] || '').replace(/[\r\n]/g, '').trim().slice(0, 256);
        const caCtrl = new AbortController();
        activeAttemptController = caCtrl;
        const rawCaRes: any = await wsMcp.executeTool(
          'realtime-web-search',
          'web_search_realtime',
          { query: latestUserPrompt, mode: 'deep', scope: 'hybrid' },
          {
            signal: caCtrl.signal,
            ...(hdrTavily ? { tavilyApiKey: hdrTavily } : {}),
            ...(hdrExa ? { exaApiKey: hdrExa } : {}),
          }
        );
        const sc = rawCaRes?.structuredContent || {};
        const caHits = Array.isArray(sc.hits) ? sc.hits : [];
        if (!rawCaRes?.isError && caHits.length > 0) {
          const plan = buildPyqCurrentAffairsPlan(latestUserPrompt);
          const doc = formatPyqCurrentAffairsDocument(
            plan,
            caHits,
            sc.pyqCurrentAffairs?.coverage || null,
            sc.costMeter || sc.pyqCurrentAffairs?.optimization?.costMeter || null
          );
          clearInterval(keepaliveTimer);
          if (!aborted && !res.writableEnded) {
            const webSources = caHits.map((h: any) => ({
              id: h.citeKey || h.url,
              citeKey: h.citeKey || '',
              title: h.title || h.url,
              url: h.url,
              snippet: h.snippet || '',
              domain: h.domain || '',
              sourceKind: 'web',
            }));
            res.write(`data: ${JSON.stringify({ sourcesAppend: webSources })}\n\n`);
            res.write(`data: ${JSON.stringify({ chunk: doc.wrappedArtifact })}\n\n`);
            res.write(
              `data: ${JSON.stringify({
                meta: {
                  model: 'pyq-ca-document',
                  pyqDocumentDelivered: true,
                  documentTitle: doc.title,
                  costMeter: sc.costMeter || null,
                },
              })}\n\n`
            );
            res.write(`data: ${JSON.stringify({ done: true, paused: false, followupDrafts: [], inferences: [] })}\n\n`);
            res.end();
          }
          return undefined;
        }
      } catch (caErr) {
        console.warn('[project-chat] daily CA document fast-path fell back to cascade:', caErr);
      }
    }
    try {
      result = await ctx.runServerChatCascade({
        keys,
        params,
        isAborted: () => aborted,
        registerController: (ctrl: AbortController | null) => {
          activeAttemptController = ctrl;
        },
        callbacks: {
          onMeta: (meta: any) => {
            if (!aborted && !res.writableEnded) {
              res.write(`data: ${JSON.stringify({ meta })}\n\n`);
            }
          },
          onChunk: (text: string) => {
            gatheredText += String(text || '');
            if (!aborted && !res.writableEnded) {
              res.write(`data: ${JSON.stringify({ chunk: text })}\n\n`);
            }
          },
          onToolEvent: (evt: any) => {
            if (!aborted && !res.writableEnded) {
              res.write(`data: ${JSON.stringify({ toolEvent: evt })}\n\n`);
            }
          },
          onSourcesAppend: (addedSources: any) => {
            if (!aborted && !res.writableEnded) {
              res.write(`data: ${JSON.stringify({ sourcesAppend: addedSources })}\n\n`);
            }
          },
          onToolApproval: async ({ approval, loopState }: any) => {
            if (!aborted && !res.writableEnded && approval?.pendingToolAction?.approvalId) {
              const saveFn = wsMcp.savePendingApprovalAsync || wsMcp.savePendingApproval;
              await saveFn(approval.pendingToolAction.approvalId, {
                ...loopState,
                workspaceId: wsId,
                actorUserId: tenant.userId,
              });
              const payload =
                approval.kind === 'client_tool_request'
                  ? { client_tool_request: approval, toolApproval: approval }
                  : { toolApproval: approval };
              res.write(`data: ${JSON.stringify(payload)}\n\n`);
            }
          },
        },
      });
    } finally {
      clearInterval(keepaliveTimer);
    }

    if (!aborted) {
      if (result.completed) {
        if (!params.isTemporary && gatheredText.trim() && wsCtx?.kgStore) {
          try {
            const userMsg =
              [...(params.contents || [])].reverse().find((m: any) => m.role === 'user')?.parts?.[0]?.text || '';
            const kgUp = extractGraphUpdatesFromChatTurn({
              thread: {
                id: params.threadId || 'interactive-chat',
                title: String(req.body?.threadTitle || params.topicScope || 'Study Chat'),
                topicScope: params.topicScope || '',
              },
              userText: userMsg,
              assistantText: gatheredText,
              authorRole: 'worker',
              nowMs: Date.now(),
            });
            wsCtx.kgStore.upsertGraphUpdates({
              ...kgUp,
              authorRole: 'worker',
              existingMemoryText: wsCtx.getMeta?.('projectMemory', '') || '',
              nowMs: Date.now(),
            });
          } catch (_err) { logSwallowed('project-chat:L264', _err); }
        }
        const shouldScheduleSleep =
          !params.isTemporary &&
          (params.enableSleepTimeCompute === true || process.env.AIKB_ENABLE_SLEEP_TIME_COMPUTE === '1');
        if (shouldScheduleSleep && !result.pausedForApproval && !result.pausedForTakeover && gatheredText.trim() && result.meta?.sleepComputeDirectServe !== true) {
          try {
            const sleepMgr = ctx.getSleepComputeForWorkspace?.(wsId);
            if (sleepMgr && ctx.triggerWorkspaceSleepComputeAsync) {
              const turnsForSleep = [
                ...(Array.isArray(params.contents) ? params.contents.slice(-5) : []),
                { role: 'model', text: gatheredText },
              ];
              sleepMgr.scheduleDebouncedPass({
                triggerKind: 'idle_gap',
                runner: () =>
                  ctx.triggerWorkspaceSleepComputeAsync?.(wsId, {
                    triggerKind: 'idle_gap',
                    ignoreIdleGapCheck: true,
                    threadId: params.threadId || '',
                    topicScope: params.topicScope || '',
                    recentMessages: turnsForSleep,
                  }),
              });
            }
          } catch (_err) { logSwallowed('project-chat:L289', _err); }
        }
        let followupDrafts: any[] = [];
        let sleepInferences: any[] = [];
        if (!result.pausedForApproval && !result.pausedForTakeover) {
          try {
            const sleepMgr = ctx.getSleepComputeForWorkspace?.(wsId);
            const snap = sleepMgr?.getSnapshot?.();
            if (Array.isArray(snap?.followupDrafts) && snap.followupDrafts.length) {
              const lastUserText =
                [...(params.contents || [])].reverse().find((m: any) => m.role === 'user')?.parts?.[0]?.text || '';
              followupDrafts = selectFollowupChipsForTurn({
                drafts: snap.followupDrafts,
                workspaceId: wsId,
                threadId: params.threadId || '',
                topicScope: params.topicScope || '',
                lastUserText,
                lastAssistantText: gatheredText,
                maxChips: 3,
              });
            }
            if (Array.isArray(snap?.inferences) && snap.inferences.length) {
              const nowMs = Date.now();
              sleepInferences = snap.inferences
                .filter((inf: any) => inf && !inf.tainted && (!inf.expiresAtMs || Number(inf.expiresAtMs) > nowMs))
                .slice(0, 8);
            }
          } catch (_err) { logSwallowed('project-chat:L316', _err); }
        }
        res.write(`data: ${JSON.stringify({ meta: result.meta })}\n\n`);
        res.write(
          `data: ${JSON.stringify({ done: true, paused: Boolean(result.pausedForApproval), followupDrafts, inferences: sleepInferences })}\n\n`
        );
      } else {
        const msg = formatGeminiError(result.lastErr, 'Gemini generation failed');
        console.error('[project-chat] all cascade attempts failed:', msg);
        res.write(`data: ${JSON.stringify({ error: msg })}\n\n`);
      }
      res.end();
    }
    return undefined;
  });

  app.post('/api/project/chat/resume-tool', async (req: Request, res: Response) => {
    const tenant = await ctx.resolveExpressTenantAuth(req, { minRole: 'member' });
    if (!tenant.ok) return res.status(tenant.status || 401).json({ error: tenant.error });
    const wsId = tenant.workspaceId;
    const { keys } = await ctx.resolveEffectiveGeminiKeysForWorkspace(wsId);
    if (!keys.length) {
      return res.status(503).json({
        error: 'Server GEMINI_API_KEY is not configured.',
        code: 'MISSING_API_KEY',
      });
    }
    const wsMcp = await ctx.getMcpRegistryForWorkspaceAsync(wsId);
    const body = req.body || {};
    const approvalId = String(body.approvalId || '').trim();
    const peekApprovalFn = wsMcp.peekPendingApprovalAsync || wsMcp.peekPendingApproval;
    const consumeApprovalFn = wsMcp.consumePendingApprovalAsync || wsMcp.consumePendingApproval;
    const saveApprovalFn = wsMcp.savePendingApprovalAsync || wsMcp.savePendingApproval;
    const peekedState = peekApprovalFn ? await peekApprovalFn(approvalId) : null;
    if (!peekedState && peekApprovalFn) {
      return res.status(404).json({ error: 'Pending tool approval session expired or was already resolved.' });
    }
    if (peekedState?.workspaceId && sanitizeTenantId(peekedState.workspaceId, wsId) !== wsId) {
      return res.status(403).json({ error: 'Pending approval belongs to another workspace.' });
    }
    const pausedState = peekedState || (await consumeApprovalFn(approvalId));
    if (!pausedState) {
      return res.status(404).json({ error: 'Pending tool approval session expired or was already resolved.' });
    }
    if (pausedState.workspaceId && sanitizeTenantId(pausedState.workspaceId, wsId) !== wsId) {
      if (!peekedState) await saveApprovalFn(approvalId, pausedState);
      return res.status(403).json({ error: 'Pending approval belongs to another workspace.' });
    }

    const pendingAct = pausedState?.pendingToolAction || {};
    const pendingFc = pausedState?.pendingCall?.fc || {};
    const isCredentialPause = Boolean(
      pausedState?.pendingCall?.category === 'credential_injection' ||
        pendingFc?.name === 'browser_request_credential_fill' ||
        pendingAct?.kind === 'credential_injection'
    );
    const requiresEndorsement = Boolean(pendingAct?.requiresEndorsement);
    const requiresDeclassification = Boolean(pendingAct?.requiresDeclassification);
    const requiresProgentReauth = Boolean(pendingAct?.progentReauth);
    const requiresPasskey = Boolean(
      isCredentialPause ||
        pendingAct?.requiresPasskey ||
        pendingAct?.hardBlocked ||
        pendingAct?.tainted ||
        requiresEndorsement ||
        requiresDeclassification ||
        requiresProgentReauth ||
        Boolean(pendingAct?.racReanchor) ||
        pendingAct?.paymentIntent
    );
    const passkeyCount =
      (await (ctx.localEdge?.getPasskeyCountAsync?.(tenant.userId) ??
        ctx.localEdge?.getPasskeyCount?.(tenant.userId))) || 0;
    const chatWsCtx = ctx.localEdge?.getWorkspaceContext?.(wsId) || ctx.localEdge || null;
    const chatTaint = ctx.serverSandbox?.getWorkspaceTaintStatus?.(wsId) || null;
    const chatTaintDigest = chatTaint?.workspaceTainted
      ? String(chatTaint?.digest || chatTaint?.taintDigest || (chatTaint?.reasons || []).join('|') || 'tainted')
      : 'clean';
    let chatScheduleUpdatedAt = '';
    try {
      chatScheduleUpdatedAt =
        chatWsCtx?.getMeta?.('updatedAt', '') || chatWsCtx?.getMeta?.('scheduleDigestUpdatedAt', '') || '';
    } catch (_err) { logSwallowed('project-chat:L398', _err); }
    const currentExternalStateEpoch = computeExternalStateEpoch({
      wsRevision: chatWsCtx?.getRevision?.() ?? 0,
      kgSnapshotSeq: chatWsCtx?.kgStore?.getSnapshotSeq?.() ?? 0,
      taintDigest: chatTaintDigest,
      scheduleUpdatedAt: chatScheduleUpdatedAt,
      ifcEventCount: Array.isArray(pausedState?.ifcState?.events) ? pausedState.ifcState.events.length : 0,
    });
    const isReadOnlyAction = Boolean(
      pendingAct?.kind === 'browser_http_fallback' ||
        (pendingAct?.kind === 'mcp_reverse_checkpoint' && pendingAct?.checkpointKind !== 'sampling/createMessage') ||
        (Array.isArray(pendingAct?.effectClasses) &&
          pendingAct.effectClasses.length > 0 &&
          pendingAct.effectClasses.every((ec: string) => ec === 'read_only'))
    );
    const authVal = await validateAndAuthorizeToolApprovalCore({
      jobId: String(pausedState?.jobId || body.jobId || ''),
      runId: String(pausedState?.runId || body.runId || ''),
      expectedApprovalId: approvalId,
      body,
      pendingAction: pendingAct,
      pendingArgs: pendingFc?.args || pendingAct?.args || {},
      pendingToolName: pendingFc?.name || pendingAct?.toolName || pendingAct?.rawToolName || '',
      pendingArgDigestSha256: String(pendingAct?.argDigestSha256 || ''),
      pendingPreviewReceipt: pendingAct?.previewReceipt || null,
      pendingExternalStateEpoch: String(pendingAct?.externalStateEpoch || ''),
      currentExternalStateEpoch,
      isReadOnlyAction,
      requiresPasskey,
      passkeyCount,
      verifyPasskey: (assertion: any, meta: any) => ctx.localEdge.verifyActionApprovalPasskey(req, assertion, meta),
      verifySameOrigin: () => ctx.verifyExpressSameOrigin(req),
      hasOriginOrReferer: Boolean(req.headers.origin || req.headers.referer),
    });
    if (!authVal.ok) {
      if (!peekedState) await saveApprovalFn(approvalId, pausedState);
      return res.status(authVal.status).json(authVal.body);
    }
    if (peekedState) {
      const consumed = await consumeApprovalFn(approvalId);
      if (!consumed) {
        return res.status(409).json({ error: 'Pending tool approval session expired or was already resolved.' });
      }
    }
    const effectiveResolvedArgs = authVal.choiceApplied
      ? authVal.resolvedArgs
      : (body.confirmEditedArgs === true && body.args && typeof body.args === 'object' ? body.args : authVal.resolvedArgs);

    res.setHeader('Content-Type', 'text/event-stream; charset=utf-8');
    res.setHeader('Cache-Control', 'no-cache, no-transform');
    res.setHeader('Connection', 'keep-alive');
    res.flushHeaders?.();
    res.write(': connected\n\n');

    let aborted = false;
    let activeAttemptController: AbortController | null = null;
    res.on('close', () => {
      if (!res.writableEnded) {
        aborted = true;
        activeAttemptController?.abort(new Error('Client disconnected'));
      }
    });

    const keepaliveTimer = setInterval(() => {
      if (!aborted && !res.writableEnded) {
        try {
          res.write(': keepalive\n\n');
        } catch (_err) { logSwallowed('project-chat:L465', _err); }
      }
    }, 4000);

    const serverCredentialBroker = ctx.getCredentialBroker();
    let result: any = { completed: false, pausedForApproval: false, lastErr: null, meta: {} };
    try {
      const resumePack = await ctx.resolveActiveDomainPackAsync(pausedState?.domainPackId || '', wsId);
      const workspaceTokens = await ctx.resolveMergedWorkspaceTokens(req, resumePack, null, wsId);
      const approved = Boolean(body.approved);
      let ifcEndorsement: any = null;
      let ifcDeclassification: any = null;
      const patchedPausedState = { ...pausedState, workspaceId: wsId, actorUserId: tenant.userId };
      if (approved && (requiresEndorsement || requiresDeclassification)) {
        const targetTool = String(pendingFc?.name || pendingAct?.toolName || pendingAct?.rawToolName || '');
        const refArtifacts = Array.isArray(pendingAct?.referencedArtifactIds) ? pendingAct.referencedArtifactIds : [];
        const refVars = Array.isArray(pendingAct?.varHandles) ? pendingAct.varHandles : [];
        const refDigests = Array.isArray(pendingAct?.varDigests) ? pendingAct.varDigests : [];
        const argDigest = String(pendingAct?.argDigestSha256 || '').toLowerCase();
        const inputLbl = pendingAct?.ifcInputLabel || pendingAct?.ifcLabel || {};
        const sinkPol = pendingAct?.ifcSinkPolicy || {};
        if (requiresEndorsement) {
          const basePayload = {
            targetKind: refArtifacts.length ? 'artifact' : refVars.length ? 'capability_var' : 'tool_scope',
            artifactId: refArtifacts[0] || '',
            varId: refVars[0] || '',
            sourceDigestSha256: refDigests[0] || '',
            fromIntegrity: inputLbl.integrity || 'untrusted_raw',
            toIntegrity: sinkPol.requiredIntegrity || 'endorsed_verified',
            toolName: targetTool,
            argDigestSha256: argDigest,
            authorizedBy: 'passkey_hitl',
            approvalId,
            jobId: String(pausedState?.jobId || ''),
            runId: String(pausedState?.runId || ''),
            reason: pendingAct?.endorsementReason || `Endorsed flow for ${targetTool}`,
          };
          if (serverCredentialBroker?.isReady?.() && typeof serverCredentialBroker.endorseIfcFlow === 'function') {
            const bRes = await serverCredentialBroker.endorseIfcFlow(basePayload).catch(() => null);
            ifcEndorsement = bRes?.endorsement || buildIfcEndorsementRecord(basePayload);
          } else {
            ifcEndorsement = buildIfcEndorsementRecord(basePayload);
          }
          if (refArtifacts[0] && ctx.serverRunStore?.updateArtifactIfcLabelAsync) {
            await ctx.serverRunStore
              .updateArtifactIfcLabelAsync(refArtifacts[0], {
                integrity: ifcEndorsement.toIntegrity,
                ifcMetaPatch: { endorsementId: ifcEndorsement.endorsementId },
              })
              .catch(() => {});
          }
        }
        if (requiresDeclassification) {
          const argSummaryText = JSON.stringify(pendingFc?.args || pendingAct?.args || {}).slice(0, 2400);
          const baseDecl = {
            sourceArtifactId: refArtifacts[0] || '',
            sourceDigestSha256: refDigests[0] || '',
            fromConfidentiality: inputLbl.confidentiality || 'private_workspace',
            toConfidentiality: sinkPol.maxConfidentiality || 'external_connector',
            preservedIntegrity: inputLbl.integrity || 'trusted_internal',
            toolName: targetTool,
            argDigestSha256: argDigest,
            scope: 'flow_or_summary',
            authorizedBy: 'passkey_hitl',
            approvalId,
            jobId: String(pausedState?.jobId || ''),
            runId: String(pausedState?.runId || ''),
            reason: pendingAct?.declassificationReason || `Declassified flow for ${targetTool}`,
          };
          if (serverCredentialBroker?.isReady?.() && typeof serverCredentialBroker.declassifyIfcSummary === 'function') {
            const dRes = await serverCredentialBroker
              .declassifyIfcSummary({ ...baseDecl, text: argSummaryText })
              .catch(() => null);
            if (dRes?.ok && dRes.declassification) ifcDeclassification = dRes.declassification;
          }
          if (!ifcDeclassification) {
            ifcDeclassification = buildIfcDeclassificationRecord(baseDecl);
          }
        }
        let nextIfc = normalizeRunIfcState(patchedPausedState.ifcState);
        if (ifcEndorsement) nextIfc = addIfcEndorsementToState(nextIfc, ifcEndorsement);
        if (ifcDeclassification) nextIfc = addIfcDeclassificationToState(nextIfc, ifcDeclassification);
        patchedPausedState.ifcState = nextIfc;
      }
      let widenedProgentPolicy: any = null;
      if (approved && requiresProgentReauth) {
        const targetTool = String(pendingFc?.name || pendingAct?.toolName || pendingAct?.rawToolName || '');
        const targetArgs =
          body.args && typeof body.args === 'object' && !Array.isArray(body.args)
            ? body.args
            : pendingFc?.args || pendingAct?.args || {};
        const chatRunId = String(pausedState?.runId || '');
        if (isValidAgentRunId(chatRunId) && ctx.serverRunStore?.widenRunProgentPolicyWithAuthAsync) {
          const wRes = await ctx.serverRunStore
            .widenRunProgentPolicyWithAuthAsync(chatRunId, {
              toolName: targetTool,
              args: targetArgs,
              violationKind: String(pendingAct?.progentViolation || ''),
              authorization: { approvalId, authorizedBy: 'passkey_hitl' },
              reason: `Passkey re-authorization for ${targetTool}`,
              argDigestSha256: String(pendingAct?.argDigestSha256 || ''),
              round: Number(pausedState?.round || 0),
            })
            .catch(() => null);
          if (wRes?.ok && wRes.policy) widenedProgentPolicy = wRes.policy;
        } else if (patchedPausedState.progentPolicy) {
          const wRes = widenProgentPolicyWithAuthorization(patchedPausedState.progentPolicy, {
            toolName: targetTool,
            args: targetArgs,
            violationKind: String(pendingAct?.progentViolation || ''),
            authorization: { approvalId, authorizedBy: 'passkey_hitl' },
            reason: `Passkey re-authorization for ${targetTool}`,
            argDigestSha256: String(pendingAct?.argDigestSha256 || ''),
          });
          if (wRes?.ok && wRes.policy) widenedProgentPolicy = wRes.policy;
        }
        if (widenedProgentPolicy) {
          patchedPausedState.progentPolicy = widenedProgentPolicy;
          if (chatRunId && Array.isArray(widenedProgentPolicy.allowedDomains)) {
            ctx.serverEgressProxy?.widenRunAllowedDomains?.(chatRunId, widenedProgentPolicy.allowedDomains);
          }
        }
      }
      const chatLibosArtKey = String(
        pendingAct?.libosArtifactKey || pendingAct?.libosAdmission?.provenance?.artifactKey || ''
      ).trim();
      if (approved && chatLibosArtKey) {
        const endBy = tenant.userId || 'passkey_hitl';
        const endId = ifcEndorsement?.endorsementId || approvalId;
        try {
          ctx.serverSandbox?.endorseWorkspaceArtifact?.(wsId, chatLibosArtKey, {
            endorsementId: endId,
            endorsedBy: endBy,
          });
        } catch (_err) { logSwallowed('project-chat:L599', _err); }
        try {
          ctx.serverRunStore?.endorseArtifactProvenance?.(wsId, chatLibosArtKey, {
            endorsementId: endId,
            endorsedBy: endBy,
          });
        } catch (_err) { logSwallowed('project-chat:L605', _err); }
      }
      result = await ctx.resumeServerChatAfterApproval({
        keys,
        pausedState: patchedPausedState,
        decision: {
          approved,
          approvalId,
          ifcEndorsement,
          ifcDeclassification,
          progentAuthorized: Boolean(approved && requiresProgentReauth),
          progentPolicy: widenedProgentPolicy || patchedPausedState.progentPolicy || null,
          racReanchor: Boolean(approved && (body.racReanchor === true || pendingAct?.racReanchor === true)),
          credentialAuthorized: Boolean(isCredentialPause && approved),
          entryId: String(
            body.entryId || effectiveResolvedArgs?.entryId || pausedState?.pendingCall?.fc?.args?.entryId || ''
          ),
          args: effectiveResolvedArgs,
          choiceApplied: Boolean(authVal.choiceApplied),
          selectedChoice: authVal.selectedChoice || null,
          reverseCheckpointResolved: Boolean(authVal.isReverseCheckpoint || pendingAct?.kind === 'mcp_reverse_checkpoint'),
          formAction: authVal.formAction || (approved ? 'accept' : 'decline'),
          formContent: authVal.formContent ?? (body.formContent && typeof body.formContent === 'object' ? body.formContent : null),
          previewReceipt: authVal.committedPreviewReceipt || pendingAct?.previewReceipt || null,
          commitDigestSha256: authVal.committedDigestSha256 || String(body.commitDigestSha256 || ''),
          confirmEditedArgs: Boolean(body.confirmEditedArgs === true),
          sandboxResult: body.sandboxResult,
        },
        workspaceTokens,
        isAborted: () => aborted,
        registerController: (ctrl: AbortController | null) => {
          activeAttemptController = ctrl;
        },
        callbacks: {
          onMeta: (meta: any) => {
            if (!aborted && !res.writableEnded) res.write(`data: ${JSON.stringify({ meta })}\n\n`);
          },
          onChunk: (text: string) => {
            if (!aborted && !res.writableEnded) res.write(`data: ${JSON.stringify({ chunk: text })}\n\n`);
          },
          onToolEvent: (evt: any) => {
            if (!aborted && !res.writableEnded) res.write(`data: ${JSON.stringify({ toolEvent: evt })}\n\n`);
          },
          onSourcesAppend: (addedSources: any) => {
            if (!aborted && !res.writableEnded) res.write(`data: ${JSON.stringify({ sourcesAppend: addedSources })}\n\n`);
          },
          onToolApproval: async ({ approval, loopState }: any) => {
            if (!aborted && !res.writableEnded && approval?.pendingToolAction?.approvalId) {
              await saveApprovalFn(approval.pendingToolAction.approvalId, {
                ...loopState,
                workspaceId: wsId,
                actorUserId: tenant.userId,
              });
              const payload =
                approval.kind === 'client_tool_request'
                  ? { client_tool_request: approval, toolApproval: approval }
                  : { toolApproval: approval };
              res.write(`data: ${JSON.stringify(payload)}\n\n`);
            }
          },
        },
      });
    } finally {
      clearInterval(keepaliveTimer);
    }

    if (!aborted) {
      if (result.completed) {
        res.write(`data: ${JSON.stringify({ meta: result.meta })}\n\n`);
        res.write(`data: ${JSON.stringify({ done: true, paused: Boolean(result.pausedForApproval) })}\n\n`);
      } else {
        res.write(`data: ${JSON.stringify({ error: formatGeminiError(result.lastErr, 'Tool approval resume failed') })}\n\n`);
      }
      res.end();
    }
    return undefined;
  });

  app.post('/api/project/dispatch', async (req: Request, res: Response) => {
    const tenant = await ctx.resolveExpressTenantAuth(req, { minRole: 'member' });
    if (!tenant.ok) return res.status(tenant.status || 401).json({ error: tenant.error });
    const quotaCheck = await ctx.enforceTenantQuotaForRequest(tenant.workspaceId);
    if (!quotaCheck.allowed) {
      return res.status(quotaCheck.status).json({
        error: quotaCheck.message,
        code: quotaCheck.code,
      });
    }
    const keys = quotaCheck.keys;
    const workspaceId = tenant.workspaceId;
    const wsCooldownTracker = ctx.getCooldownTrackerForWorkspace(workspaceId);
    const wsCtx = ctx.localEdge?.getWorkspaceContext?.(workspaceId) || ctx.localEdge;

    const body = req.body || {};
    const goal = String(body.goal || '').trim().slice(0, 4000);
    if (!goal) {
      return res.status(400).json({ error: 'goal string is required' });
    }
    try {
      wsCtx?.recordQuotaUsage?.({
        kind: 'interactive',
        model: normalizeRoutableModelId(body.primaryModel || body.model, DEFAULT_PRIMARY_TEXT_MODEL),
        role: 'coordinator',
      });
    } catch (_err) { logSwallowed('project-chat:L709', _err); }

    const availableTopics = (Array.isArray(body.availableTopics) ? body.availableTopics : [])
      .slice(0, 40)
      .map((t: any) => ({
        topic_key: String(t?.topic_key || '').slice(0, 80),
        title: String(t?.title || '').slice(0, 80),
        subject: String(t?.subject || '').slice(0, 40),
      }))
      .filter((t: any) => t.topic_key);
    const validTopicKeys = new Set(availableTopics.map((t: any) => t.topic_key));

    const topicCatalogText = availableTopics.length
      ? availableTopics.map((t: any) => `- ${t.topic_key} (${t.subject}: ${t.title})`).join('\n')
      : '(General study topics)';

    const cleanInst = String(body.instructions || '').trim().slice(0, 4000);
    const cleanMem = String(body.projectMemory || '').trim().slice(0, 3000);

    let groundingBlock = '';
    let groundingMeta: any = {
      hitCount: 0,
      cduCount: 0,
      weakCount: 0,
      clusterCount: 0,
      conflictCount: 0,
      suggestedTopicKeys: [],
    };
    try {
      const [searchOut, radarOut] = await Promise.all([
        executeServerKbTool(
          'search_kb_hybrid',
          { query: goal.slice(0, 360), topicKey: String(body.topicScope || '').trim(), intent: 'tutor', topK: 6 },
          { rootDir: ROOT_REAL, workspaceId, citedSources: [], filterEnabled: false }
        ),
        executeServerKbTool('get_weak_radar_and_clusters', {}, { rootDir: ROOT_REAL, workspaceId, citedSources: [] }),
      ]);
      const sRes: any = searchOut?.toolResult || {};
      const rRes: any = radarOut?.toolResult || {};
      groundingBlock = buildCoordinatorRetrievalGrounding({
        goal,
        searchResults: sRes.results || [],
        coherentUnits: sRes.coherentUnits || [],
        weakTopics: rRes.recurringWeakTopics || [],
        topFocus: rRes.topFocus || [],
        semanticClusters: rRes.semanticClusters || [],
        conflicts: sRes.conflicts || [],
      });
      const suggestedTopicKeys = Array.from(
        new Set((sRes.results || []).map((r: any) => r.topicKey).filter((k: any) => k && validTopicKeys.has(k)))
      ).slice(0, 4);
      groundingMeta = {
        hitCount: Array.isArray(sRes.results) ? sRes.results.length : 0,
        cduCount: Array.isArray(sRes.coherentUnits) ? sRes.coherentUnits.filter((u: any) => u.isCoherentUnit).length : 0,
        weakCount: Array.isArray(rRes.recurringWeakTopics) ? rRes.recurringWeakTopics.length : 0,
        clusterCount: Array.isArray(rRes.semanticClusters) ? rRes.semanticClusters.length : 0,
        conflictCount: Array.isArray(sRes.conflicts) ? sRes.conflicts.length : 0,
        suggestedTopicKeys,
      };
    } catch {
      groundingBlock = '';
    }

    const visualArtifacts = Boolean(body.visualArtifacts);
    const activePack = ctx.resolveRequestDomainPack(req, body, workspaceId);
    const systemInstruction = [
      `You are the ${activePack.persona?.coordinatorRoleLabel || 'Project Coordinator'} for a ${
        activePack.name || 'curated knowledge'
      } workspace.`,
      "Decompose the user's objective into 2 to 4 focused, non-overlapping parallel worker tasks that can execute independently at the same time.",
      'Match each task to the closest topic_key from Available Topics when clear, using any Matching KB Evidence topic_key hints below.',
      visualArtifacts
        ? 'Visually Interactive Artifacts mode is ON: set preferArtifact true for tasks that benefit from interactive diagrams, timelines, concept maps, or HTML/SVG explainers.'
        : 'Set preferArtifact true when a task should produce a cheat-sheet, comparison table, quiz, or interactive HTML reference.',
      cleanInst ? `\n### Project Instructions\n${cleanInst}` : '',
      cleanMem ? `\n### Shared Project Memory\n${cleanMem}` : '',
      `\n### Available Topics\n${topicCatalogText}`,
      groundingBlock,
    ]
      .filter(Boolean)
      .join('\n');

    const requestedPrimaryModel = normalizeRoutableModelId(body.primaryModel || body.model, DEFAULT_PRIMARY_TEXT_MODEL);
    const requestedLevel = normalizeRoleThinkingLevel(body.thinkingLevel, 'HIGH', true);
    const roleFallbackModels = Array.isArray(body.fallbackModels)
      ? body.fallbackModels.map((m: any) => normalizeRoutableModelId(m, '')).filter(Boolean)
      : buildRoleFallbackModels(requestedPrimaryModel, 'coordinator');

    const dispatchPilotRouter = ctx.getPilotRouterForWorkspace(workspaceId);
    const dispatchCscrRouter = ctx.getCscrRouterForWorkspace(workspaceId);
    const dispatchPlan = planProactiveModelCascade({
      keys,
      workerOffset: 0,
      preferredKeyIndex: wsCooldownTracker.getPreferredKeyIndex(),
      primaryModel: requestedPrimaryModel,
      fallbackModels: roleFallbackModels,
      skippedModels: wsCooldownTracker.getSkippedModels(),
      cooldownPairs: wsCooldownTracker.getCooldownPairs(),
      disabledKeys: wsCooldownTracker.getDisabledKeySet(keys),
      banditRouter: dispatchPilotRouter,
      cscrRouter: dispatchCscrRouter,
      enableStepRoleRouting: true,
      taskQuery: goal,
      isFinalSynthesis: true,
      threadRole: 'coordinator',
      quotaSummary: ctx.localEdge?.getWorkspaceContext?.(workspaceId)?.getQuotaSummary?.() || ctx.localEdge?.getQuotaSummary?.() || null,
      quotaToday: ctx.readQuotaTodaySnapshot(),
    } as any);
    const attempts = dispatchPlan.attempts;
    const requestDisabledKeys = new Set<number>();
    let primaryTimeoutCount = 0;
    let lastErr: any = null;
    let aborted = false;
    let activeAttemptController: AbortController | null = null;
    res.on('close', () => {
      if (!res.writableEnded) {
        aborted = true;
        activeAttemptController?.abort(new Error('Client disconnected'));
      }
    });

    for (let pos = 0; pos < attempts.length; pos++) {
      if (aborted) break;
      const step = attempts[pos];
      if (requestDisabledKeys.has(step.idx)) continue;
      if (step.delayMs > 0) {
        await sleepWithAbort(step.delayMs, () => aborted);
        if (aborted) break;
      }
      const ai = await ctx.getServerAiClient({ slotIndex: step.idx, apiKey: step.apiKey });
      if (!ai) continue;

      const effectiveLevelKey = resolveThinkingLevelForModel(requestedLevel, step.model) as keyof typeof THINKING_LEVEL_MAP;
      const effectiveThinkingLevel = THINKING_LEVEL_MAP[effectiveLevelKey] || THINKING_LEVEL_MAP.HIGH;
      const hasMoreModels = attempts
        .slice(pos + 1)
        .some((a: any) => a.model !== step.model && !requestDisabledKeys.has(a.idx));
      const timeoutMs = !hasMoreModels
        ? 45000
        : !step.isFallbackModel
          ? primaryTimeoutCount > 0
            ? 24000
            : 38000
          : 28000;
      const attemptController = new AbortController();
      activeAttemptController = attemptController;
      let timedOut = false;
      const attemptTimer = setTimeout(() => {
        timedOut = true;
        attemptController.abort(new Error(`Gemini request timed out after ${Math.round(timeoutMs / 1000)}s`));
      }, timeoutMs);

      const runDispatchWithClient = (client: any) =>
        raceWithAbort(
          client.models.generateContent({
            model: step.model,
            contents: `Decompose this study objective into parallel worker threads:\n\n${goal}`,
            config: {
              systemInstruction,
              responseMimeType: 'application/json',
              thinkingConfig: { thinkingLevel: effectiveThinkingLevel },
              abortSignal: attemptController.signal,
              responseSchema: {
                type: Type.OBJECT,
                properties: {
                  coordinatorNote: {
                    type: Type.STRING,
                    description: 'Concise 1-2 sentence Coordinator summary explaining how work was split.',
                  },
                  tasks: {
                    type: Type.ARRAY,
                    items: {
                      type: Type.OBJECT,
                      properties: {
                        title: { type: Type.STRING, description: 'Short 3-6 word worker thread title.' },
                        prompt: { type: Type.STRING, description: 'Self-contained study prompt for this worker thread.' },
                        topicScope: { type: Type.STRING, description: 'Matching topic_key from Available Topics, or empty string.' },
                        preferArtifact: { type: Type.BOOLEAN, description: 'True if deliverable suits an interactive Artifact.' },
                      },
                      required: ['title', 'prompt', 'topicScope', 'preferArtifact'],
                    },
                  },
                },
                required: ['coordinatorNote', 'tasks'],
              },
            },
          }),
          attemptController.signal,
          'Gemini dispatch request aborted or timed out'
        );

      const dispatchStartedMs = Date.now();
      try {
        let resp: any;
        try {
          resp = await runDispatchWithClient(ai);
        } catch (primaryErr) {
          const { code: primaryCode } = unwrapGeminiError(primaryErr);
          const canFallbackVertex =
            !aborted &&
            !timedOut &&
            isVertexExpressKey(step.apiKey) &&
            [400, 401, 403, 404].includes(primaryCode);
          if (!canFallbackVertex) throw primaryErr;
          const vertexAi = await ctx.getServerAiClient({ slotIndex: step.idx, apiKey: step.apiKey, useVertex: true });
          if (!vertexAi) throw primaryErr;
          try {
            resp = await runDispatchWithClient(vertexAi);
          } catch (vertexErr) {
            throw isKeyAuthOrDisabledError(vertexErr) ? primaryErr : vertexErr;
          }
        }
        clearTimeout(attemptTimer);
        wsCooldownTracker.markSuccess(step.idx);
        const dispatchLatencyMs = Date.now() - dispatchStartedMs;
        dispatchPilotRouter.recordOutcome({
          model: step.model,
          keyIdx: step.idx,
          ok: true,
          latencyMs: dispatchLatencyMs,
          isFinalSynthesis: true,
          taskQuery: goal,
          quotaToday: ctx.readQuotaTodaySnapshot(),
        });
        dispatchCscrRouter.recordContrastiveOutcome({
          model: step.model,
          zPrompt: dispatchPlan?.cscrDecision?.zPrompt || null,
          stepRole: dispatchPlan?.stepRole || 'planning',
          ok: true,
          latencyMs: dispatchLatencyMs,
        });
        const parsed = JSON.parse((resp.text || '{}').trim());
        const rawTasks = Array.isArray(parsed.tasks) ? parsed.tasks : [];
        const tasks = rawTasks
          .slice(0, 4)
          .map((t: any, i: number) => ({
            title: String(t?.title || `Study Worker ${i + 1}`).trim().slice(0, 60),
            prompt: String(t?.prompt || '').trim().slice(0, 1500),
            topicScope: validTopicKeys.has(String(t?.topicScope || '')) ? String(t.topicScope) : '',
            preferArtifact: Boolean(t?.preferArtifact),
          }))
          .filter((t: any) => t.prompt.length > 0);
        return res.json({
          coordinatorNote: String(parsed.coordinatorNote || 'Split goal into parallel study workers.').slice(0, 500),
          modelUsed: step.model,
          thinkingLevel: resolveThinkingLevelForModel(requestedLevel, step.model),
          grounding: groundingMeta,
          tasks,
        });
      } catch (err: any) {
        clearTimeout(attemptTimer);
        const finalErr = timedOut
          ? Object.assign(new Error(`Gemini (${step.model}) timed out under high demand`), {
              name: 'TimeoutError',
              status: 504,
            })
          : err;
        lastErr = finalErr;
        dispatchPilotRouter.recordOutcome({
          model: step.model,
          keyIdx: step.idx,
          ok: false,
          err: finalErr,
          status: finalErr?.status,
          isFinalSynthesis: true,
          taskQuery: goal,
          quotaToday: ctx.readQuotaTodaySnapshot(),
        });
        dispatchCscrRouter.recordContrastiveOutcome({
          model: step.model,
          zPrompt: dispatchPlan?.cscrDecision?.zPrompt || null,
          stepRole: dispatchPlan?.stepRole || 'planning',
          ok: false,
          latencyMs: Date.now() - dispatchStartedMs,
        });
        if (aborted) break;

        if (!step.isFallbackModel && timedOut) {
          primaryTimeoutCount += 1;
        }

        if (isModelUnavailableError(finalErr)) {
          const hasNonVertexSameModel = attempts
            .slice(pos + 1)
            .some(
              (a: any) =>
                a.model === step.model && !isVertexExpressKey(a.apiKey) && !requestDisabledKeys.has(a.idx)
            );
          if (!isVertexExpressKey(step.apiKey) || !hasNonVertexSameModel) {
            wsCooldownTracker.markModelUnavailable(step.model);
          }
        } else if (isKeyAuthOrDisabledError(finalErr)) {
          wsCooldownTracker.markKeyDisabled(step.idx);
          requestDisabledKeys.add(step.idx);
        } else if (step.isFallbackModel && isModelWideOverloadError(finalErr)) {
          wsCooldownTracker.markFallbackOverloaded(step.model);
        } else if (!isModelWideOverloadError(finalErr) && shouldRotateGeminiKey(finalErr)) {
          wsCooldownTracker.markPairCooldown(step.model, step.idx);
        }

        let nextPos = -1;
        if (!step.isFallbackModel && timedOut && primaryTimeoutCount >= 2 && hasMoreModels) {
          nextPos = attempts.findIndex(
            (a: any, idx: number) => idx > pos && a.model !== step.model && !requestDisabledKeys.has(a.idx)
          );
        }
        if (nextPos === -1) {
          nextPos = findNextCascadeIndex(attempts, pos, finalErr, requestDisabledKeys);
        }
        if (nextPos === -1) break;

        wsCooldownTracker.setPreferredKeyIndex(attempts[nextPos].idx);
        pos = nextPos - 1;
      } finally {
        clearTimeout(attemptTimer);
        if (activeAttemptController === attemptController) {
          activeAttemptController = null;
        }
      }
    }

    const dispatchErrMsg = formatGeminiError(lastErr, 'Coordinator dispatch failed');
    console.error('[project-dispatch] all cascade attempts failed:', dispatchErrMsg);
    const { code: dispatchCode } = unwrapGeminiError(lastErr);
    const dispatchStatus =
      lastErr?.status || (dispatchCode >= 400 && dispatchCode < 600 ? dispatchCode : 502);
    return res.status(dispatchStatus).json({
      error: dispatchErrMsg,
    });
  });

  app.post('/api/project/synthesize', async (req: Request, res: Response) => {
    const tenant = await ctx.resolveExpressTenantAuth(req, { minRole: 'member' });
    if (!tenant.ok) return res.status(tenant.status || 401).json({ error: tenant.error });
    const quotaCheck = await ctx.enforceTenantQuotaForRequest(tenant.workspaceId);
    if (!quotaCheck.allowed) {
      return res.status(quotaCheck.status).json({
        error: quotaCheck.message,
        code: quotaCheck.code,
      });
    }
    const keys = quotaCheck.keys;

    const activePack = ctx.resolveRequestDomainPack(req, req.body || {}, tenant.workspaceId);
    const params = ctx.parseSynthesizeRequestParams(
      { ...(req.body || {}), workspaceId: tenant.workspaceId, domainPackId: activePack.id },
      { workspaceId: tenant.workspaceId, domainPackId: activePack.id }
    );
    if (params.error) {
      return res.status(400).json({ error: params.error });
    }

    res.setHeader('Content-Type', 'text/event-stream; charset=utf-8');
    res.setHeader('Cache-Control', 'no-cache, no-transform');
    res.setHeader('Connection', 'keep-alive');
    res.flushHeaders?.();
    res.write(': connected\n\n');

    let aborted = false;
    let activeAttemptController: AbortController | null = null;
    res.on('close', () => {
      if (!res.writableEnded) {
        aborted = true;
        activeAttemptController?.abort(new Error('Client disconnected'));
      }
    });

    const keepaliveTimer = setInterval(() => {
      if (!aborted && !res.writableEnded) {
        try {
          res.write(': keepalive\n\n');
        } catch (_err) { logSwallowed('project-chat:L1080', _err); }
      }
    }, 4000);

    let result: any = { completed: false, lastErr: null, meta: {} };
    try {
      result = await ctx.runServerSynthesizeCascade({
        keys,
        params,
        isAborted: () => aborted,
        registerController: (ctrl: AbortController | null) => {
          activeAttemptController = ctrl;
        },
        callbacks: {
          onMeta: (meta: any) => {
            if (!aborted && !res.writableEnded) {
              res.write(`data: ${JSON.stringify({ meta })}\n\n`);
            }
          },
          onToolEvent: (evt: any) => {
            if (!aborted && !res.writableEnded) {
              res.write(`data: ${JSON.stringify({ toolEvent: evt })}\n\n`);
            }
          },
          onSourcesAppend: (sources: any) => {
            if (!aborted && !res.writableEnded) {
              res.write(`data: ${JSON.stringify({ sourcesAppend: sources })}\n\n`);
            }
          },
          onChunk: (text: string) => {
            if (!aborted && !res.writableEnded) {
              res.write(`data: ${JSON.stringify({ chunk: text })}\n\n`);
            }
          },
        },
      });
    } finally {
      clearInterval(keepaliveTimer);
    }

    if (!aborted) {
      if (result.completed) {
        res.write(`data: ${JSON.stringify({ meta: result.meta })}\n\n`);
        res.write(`data: ${JSON.stringify({ done: true })}\n\n`);
      } else {
        const msg = formatGeminiError(result.lastErr, 'Coordinator synthesis failed');
        console.error('[project-synthesize] all cascade attempts failed:', msg);
        res.write(`data: ${JSON.stringify({ error: msg })}\n\n`);
      }
      res.end();
    }
    return undefined;
  });

  app.post('/api/project/context', async (req: Request, res: Response) => {
    const tenant = await ctx.resolveExpressTenantAuth(req, { minRole: 'viewer' });
    if (!tenant.ok) return res.status(tenant.status || 401).json({ ok: false, error: tenant.error });
    const wsId = tenant.workspaceId;
    const body = req.body || {};
    const messages = Array.isArray(body.messages) ? body.messages : [];
    const sources = Array.isArray(body.sources) ? body.sources : [];
    const activePack = await ctx.resolveRequestDomainPackAsync(req, body, wsId);
    const isCodePack = isCodeDomainPack(activePack);
    const codingSessionId = isCodePack ? String(body.codingSessionId || '').trim().slice(0, 64) : '';
    const activePath = isCodePack ? String(body.activePath || '').trim().slice(0, 240) : '';
    const planMode = isCodePack && Boolean(body.planMode);
    const toolsEnabled = body.enableTools !== false;

    const repoRules = isCodePack
      ? loadCodingRepoInstructions({
          workspaceId: wsId,
          sessionId: codingSessionId,
          activePath,
          codingManager: ctx.codingManager,
          includeRepoRules: body.includeRepoRules !== false,
        })
      : { ok: true, files: [], totalChars: 0, totalTokensEst: 0, promptBlock: '', byScope: { user: 0, root: 0, subdir: 0 } };

    let stratumMeta: { l0Files: number; coChangeEdges: number; l1Count: number; staleL1Count: number; l2Count: number; promptContext: string } = {
      l0Files: 0,
      coChangeEdges: 0,
      l1Count: 0,
      staleL1Count: 0,
      l2Count: 0,
      promptContext: '',
    };
    if (isCodePack && ctx.codingManager?.getStratumMemory) {
      try {
        const sm = ctx.codingManager.getStratumMemory({
          workspaceId: wsId,
          sessionId: codingSessionId,
          activeFiles: activePath ? [activePath] : [],
          maxChars: 2400,
        });
        if (sm?.ok) {
          stratumMeta = {
            l0Files: Number(sm.l0?.symbolSummary?.files || 0),
            coChangeEdges: Array.isArray(sm.l0?.coChangeEdges) ? sm.l0.coChangeEdges.length : 0,
            l1Count: Array.isArray(sm.l1Notes) ? sm.l1Notes.length : 0,
            staleL1Count: Number(sm.staleCount || 0),
            l2Count: Array.isArray(sm.l2Ledger) ? sm.l2Ledger.length : 0,
            promptContext: String(sm.promptContext || ''),
          };
        }
      } catch (err) {
        console.warn('[project-chat] stratum memory lookup failed:', err instanceof Error ? err.message : String(err));
      }
    }

    const combinedProjectMemory = [String(body.projectMemory || ''), stratumMeta.promptContext]
      .filter(Boolean)
      .join('\n\n');

    const systemPrompt = isCodePack
      ? buildCodingSystemPrompt({
          instructions: String(body.instructions || ''),
          projectMemory: combinedProjectMemory,
          repoRulesContext: repoRules.promptBlock || '',
          repoRuleFiles: repoRules.files,
          planMode,
          toolsEnabled,
          sources,
          packPersonaPrompt: String(activePack?.persona?.coordinatorPrompt || ''),
        })
      : ctx.buildTutorSystemPrompt({
          instructions: body.instructions || '',
          sources,
          preferArtifact: Boolean(body.preferArtifact),
          visualArtifacts: Boolean(body.visualArtifacts),
          projectMemory: combinedProjectMemory,
          repoRulesContext: '',
          planMode: false,
          threadRole: body.role || 'worker',
          toolsEnabled,
          activePack,
        });
    const toolDecls = toolsEnabled && isCodePack
      ? (planMode ? filterToolsForPlanMode(getCodingToolDeclarations()) : getCodingToolDeclarations())
      : [];

    const breakdown = computeContextBreakdown({
      maxTokens: Number(body.maxContextTokens) || 48_000,
      systemPrompt,
      instructions: String(body.instructions || ''),
      repoRulesText: repoRules.promptBlock || '',
      repoRuleCount: Array.isArray(repoRules.files) ? repoRules.files.length : 0,
      projectMemory: combinedProjectMemory,
      messages,
      compactionSummary: String(body.compactionSummary || ''),
      sources,
      toolDeclarations: toolDecls,
    });

    return res.json({
      ok: true,
      workspaceId: wsId,
      planMode,
      breakdown,
      stratum: {
        l0Files: stratumMeta.l0Files,
        coChangeEdges: stratumMeta.coChangeEdges,
        l1Count: stratumMeta.l1Count,
        staleL1Count: stratumMeta.staleL1Count,
        l2Count: stratumMeta.l2Count,
      },
      repoRules: {
        files: (Array.isArray(repoRules.files) ? repoRules.files : []).map((f: any) => ({
          path: f.path,
          name: f.name,
          scope: f.scope,
          depth: f.depth,
          isLocal: Boolean(f.isLocal),
          chars: f.chars,
          tokensEst: f.tokensEst,
          truncated: Boolean(f.truncated),
          preview: String(f.content || '').slice(0, 320),
        })),
        totalChars: Number(repoRules.totalChars || 0),
        totalTokensEst: Number(repoRules.totalTokensEst || 0),
        byScope: repoRules.byScope || { user: 0, root: 0, subdir: 0 },
      },
    });
  });

  app.post('/api/project/compact', async (req: Request, res: Response) => {
    const tenant = await ctx.resolveExpressTenantAuth(req, { minRole: 'member' });
    if (!tenant.ok) return res.status(tenant.status || 401).json({ ok: false, error: tenant.error });
    const wsId = tenant.workspaceId;
    const body = req.body || {};
    const messages = Array.isArray(body.messages) ? body.messages : [];
    const focus = String(body.focus || '').trim().slice(0, 500);
    const keepRecent = Math.max(0, Math.min(6, Number(body.keepRecent ?? 2)));

    if (!messages.length) {
      return res.status(400).json({ ok: false, error: 'No conversation messages to compact.' });
    }

    const beforeTokens = messages.reduce((sum: number, m: any) => {
      const txt =
        typeof m?.text === 'string'
          ? m.text
          : Array.isArray(m?.parts)
            ? m.parts.map((p: any) => p?.text || '').join(' ')
            : '';
      return sum + estimateTextTokens(txt);
    }, 0);

    const foldCount = Math.max(1, messages.length > keepRecent ? messages.length - keepRecent : messages.length);
    const toCompact = messages.slice(0, foldCount);
    const keptTail = messages.slice(foldCount);

    let summary = '';
    let mode: 'gemini' | 'deterministic' = 'deterministic';

    try {
      const { keys } = await ctx.resolveEffectiveGeminiKeysForWorkspace(wsId);
      if (keys.length > 0 && body.deterministicOnly !== true) {
        const prompt = buildFocusedCompactionPrompt(toCompact, focus);
        const ai = await ctx.getServerAiClient({ slotIndex: 0, apiKey: keys[0] });
        if (ai) {
          const ctrl = new AbortController();
          const timer = setTimeout(() => ctrl.abort(new Error('Compaction timeout')), 18_000);
          try {
            const resp: any = await raceWithAbort(
              ai.models.generateContent({
                model: 'gemini-3.5-flash-lite',
                contents: prompt,
                config: { abortSignal: ctrl.signal },
              }),
              ctrl.signal,
              'Compaction timed out'
            );
            const candidate = String(resp?.text || '').trim();
            if (candidate.length >= 20) {
              summary = candidate.includes('<session-summary>')
                ? candidate
                : `<session-summary>\n${candidate}\n</session-summary>`;
              mode = 'gemini';
            }
          } finally {
            clearTimeout(timer);
          }
        }
      }
    } catch (_err) {
  // Fall back to deterministic compaction cleanly
  logSwallowed('project-chat:L1324', _err);
}

    if (!summary) {
      summary = buildDeterministicCompactionSummary(toCompact, focus);
      mode = 'deterministic';
    }

    const tailTokens = keptTail.reduce((sum: number, m: any) => {
      const txt =
        typeof m?.text === 'string'
          ? m.text
          : Array.isArray(m?.parts)
            ? m.parts.map((p: any) => String(p?.text || '')).join('\n')
            : '';
      return sum + estimateTextTokens(txt);
    }, 0);
    const afterTokens = estimateTextTokens(summary) + tailTokens;
    const savedTokens = Math.max(0, beforeTokens - afterTokens);
    const savedPct = beforeTokens > 0 ? Math.round((savedTokens / beforeTokens) * 100) : 0;

    return res.json({
      ok: true,
      mode,
      focus,
      summary,
      compactedCount: toCompact.length,
      keptTailCount: keptTail.length,
      beforeTokens,
      afterTokens,
      savedTokens,
      savedPct,
    });
  });
}
