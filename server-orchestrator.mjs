/**
 * server-orchestrator.mjs
 *
 * Background Job Execution, Approval Resume (Cookie + Push Action), Crash Recovery Reaper,
 * FIFO Concurrency Queue, and Durable `/api/project/jobs*` + `/api/runs*` Express Routes.
 */

import {
  DEFAULT_COOLDOWN_BASE_MS,
  DEFAULT_COOLDOWN_MAX_MS,
  DEFAULT_MAX_CONCURRENT_RUNS,
  DEFAULT_MAX_COOLDOWN_RETRIES,
  DEFAULT_MAX_RUN_STEPS,
  DEFAULT_RUN_SLICE_ROUNDS,
  RUN_EVENT_TYPES,
  clampMaxRunSteps,
  clampSliceRounds,
  isTerminalRunState,
  planJobCooldownRetry,
  readJobCooldownMeta,
} from './web/lib/run-state-core.mjs';
import {
  buildApprovalNotificationPayload,
  buildApprovalResolvedEvent,
  computeExternalStateEpoch,
  sanitizeCheckpointTokens,
  validateAndAuthorizeToolApprovalCore,
} from './web/lib/agent-runtime-core.mjs';
import {
  DEFAULT_PERSONAL_WORKSPACE_ID,
  sanitizeTenantId,
} from './web/lib/tenancy-core.mjs';
import {
  addIfcDeclassificationToState,
  addIfcEndorsementToState,
  buildIfcDeclassificationRecord,
  buildIfcEndorsementRecord,
  normalizeRunIfcState,
} from './web/lib/fides-ifc-core.mjs';
import {
  deriveInitialProgentPolicy,
  normalizeProgentPolicy,
} from './web/lib/progent-policy-core.mjs';
import { isValidAgentRunId, isValidRunArtifactId } from './server-runs.mjs';
import { normalizeBackgroundJobId } from './server-jobs.mjs';
import {
  DEFAULT_CLOUD_JOB_TTL_MS,
  DEFAULT_CLOUD_MAX_JOBS,
  buildJobSettlementNotification,
  buildPhoneOffCatchupDigest,
  computeNextScheduledWakeMs,
  parseSinceTimestampMs,
} from './web/lib/phone-off-cloud-core.mjs';
import { resolveSchedulerConfig } from './web/lib/deploy-core.mjs';
import { logSwallowed } from './lib/error-log.mjs';

export function createOrchestrationService({
  defaultPrimaryModel = 'gemini-helium',
  getServerJobStore,
  getServerRunStore,
  getLocalEdge,
  getCoordinator,
  getMcpRegistryForWorkspaceAsync,
  getGeminiApiKeys,
  resolveEffectiveGeminiKeysForWorkspace,
  enforceTenantQuotaForRequest,
  resolveExpressTenantAuth,
  verifyExpressSameOrigin,
  extractTransientWorkspaceTokens,
  resolveActiveDomainPack,
  resolveActiveDomainPackAsync,
  resolveRequestDomainPackAsync,
  resolveMergedWorkspaceTokens,
  parseChatRequestParams,
  parseSynthesizeRequestParams,
  runServerChatCascade,
  runServerSynthesizeCascade,
  resumeServerChatAfterApproval,
  formatGeminiError,
  getCredentialBroker = () => null,
  getEgressProxy = () => null,
  getServerSandbox = () => null,
  getServerAiClient = null,
} = {}) {
  const activeExecutionJobs = new Set();
  const bootedAtMs = Date.now();
  let lastReaperStats = null;
  let reaperTimer = null;
  let cooldownWakeTimer = null;
  let cooldownWakeTargetMs = 0;

  const clearCooldownWakeTimer = () => {
    if (cooldownWakeTimer) {
      clearTimeout(cooldownWakeTimer);
      cooldownWakeTimer = null;
      cooldownWakeTargetMs = 0;
    }
  };

  const scheduleCooldownWake = targetMs => {
    const cleanTarget = Math.floor(Number(targetMs) || 0);
    if (!cleanTarget) return;
    if (cooldownWakeTimer && cooldownWakeTargetMs > 0 && cooldownWakeTargetMs <= cleanTarget) {
      return;
    }
    clearCooldownWakeTimer();
    cooldownWakeTargetMs = cleanTarget;
    const delayMs = Math.max(250, Math.min(600_000, cleanTarget - Date.now() + 75));
    cooldownWakeTimer = setTimeout(() => {
      cooldownWakeTimer = null;
      cooldownWakeTargetMs = 0;
      void drainQueuedRuns().catch(() => {});
    }, delayMs);
    cooldownWakeTimer.unref?.();
  };

  const getCooldownEnvConfig = () => ({
    maxRetries: Math.max(
      0,
      Math.min(12, Number(process.env.AIKB_BG_COOLDOWN_MAX_RETRIES ?? DEFAULT_MAX_COOLDOWN_RETRIES))
    ),
    baseMs: Math.max(
      1_000,
      Math.min(120_000, Number(process.env.AIKB_BG_COOLDOWN_BASE_MS || DEFAULT_COOLDOWN_BASE_MS) || DEFAULT_COOLDOWN_BASE_MS)
    ),
    maxMs: Math.max(
      5_000,
      Math.min(600_000, Number(process.env.AIKB_BG_COOLDOWN_MAX_MS || DEFAULT_COOLDOWN_MAX_MS) || DEFAULT_COOLDOWN_MAX_MS)
    ),
  });

  const cancelRemoteInteractionBestEffort = async (interactionId, wsId) => {
    const cleanId = String(interactionId || '').trim();
    if (!cleanId || typeof getServerAiClient !== 'function') return;
    try {
      const { keys } = await resolveEffectiveGeminiKeysForWorkspace(wsId);
      if (!Array.isArray(keys) || !keys.length) return;
      const client = await getServerAiClient({ slotIndex: 0, apiKey: keys[0] });
      if (typeof client?.interactions?.cancel === 'function') {
        await client.interactions.cancel(cleanId);
      }
    } catch (_err) {
      logSwallowed('server-orchestrator:cancelRemoteInteraction', _err);
    }
  };

  const getMaxConcurrentRuns = () =>
    Math.max(1, Math.min(16, Number(process.env.AIKB_MAX_CONCURRENT_RUNS || DEFAULT_MAX_CONCURRENT_RUNS) || DEFAULT_MAX_CONCURRENT_RUNS));

  const computeWorkspaceEpoch = (wsId, ifcState = null) => {
    const edge = getLocalEdge?.();
    const wsCtx = edge?.getWorkspaceContext?.(wsId) || edge || null;
    const sandbox = typeof getServerSandbox === 'function' ? getServerSandbox() : null;
    const taint = sandbox?.getWorkspaceTaintStatus?.(wsId) || null;
    const taintDigest = taint?.workspaceTainted
      ? String(taint?.digest || taint?.taintDigest || (taint?.reasons || []).join('|') || 'tainted')
      : 'clean';
    let scheduleUpdatedAt = '';
    try {
      scheduleUpdatedAt = wsCtx?.getMeta?.('updatedAt', '') || wsCtx?.getMeta?.('scheduleDigestUpdatedAt', '') || '';
    } catch (_err) { logSwallowed('server-orchestrator:L96', _err); }
    return computeExternalStateEpoch({
      wsRevision: wsCtx?.getRevision?.() ?? 0,
      kgSnapshotSeq: wsCtx?.kgStore?.getSnapshotSeq?.() ?? 0,
      taintDigest,
      scheduleUpdatedAt,
      ifcEventCount: Array.isArray(ifcState?.events) ? ifcState.events.length : 0,
    });
  };

  const buildJobCallbacks = ({ jobId, runId, threadId, wsId, wsMcp, actorUserId, payload }) => {
    const jobStore = getServerJobStore();
    const runStore = getServerRunStore();
    const edge = getLocalEdge();
    let heartbeatAt = 0;
    let lastChunkText = '';
    const emitEdge = evt => {
      try {
        edge?.broadcastEvent?.(evt);
      } catch (_err) { logSwallowed('server-orchestrator:L115', _err); }
    };
    const maybeTouchHeartbeat = () => {
      const now = Date.now();
      if (now - heartbeatAt >= 2000 && isValidAgentRunId(runId)) {
        heartbeatAt = now;
        runStore?.touchHeartbeat?.(runId, now);
      }
    };

    return {
      onMeta: meta => {
        jobStore?.setMeta?.(jobId, meta);
        maybeTouchHeartbeat();
        if (isValidAgentRunId(runId)) {
          runStore?.updateRunState?.(runId, 'running', {
            modelUsed: meta?.model || '',
            fallbackFrom: meta?.fallbackFrom || '',
          });
        }
      },
      onChunk: text => {
        const chunk = String(text || '');
        if (!chunk) return;
        lastChunkText += chunk;
        jobStore?.appendChunk?.(jobId, chunk);
        maybeTouchHeartbeat();
      },
      onToolEvent: evt => {
        jobStore?.upsertToolEvent?.(jobId, evt);
        maybeTouchHeartbeat();
        if (isValidAgentRunId(runId) && evt) {
          const stepRes = runStore?.appendStep?.(runId, {
            round: Number(evt.round || 0),
            kind: 'tool',
            toolName: String(evt.name || ''),
            status: String(evt.status || 'done'),
            summary: String(evt.summary || evt.name || ''),
            durationMs: Number(evt.durationMs || 0),
            args: evt.args || undefined,
            authorRole: evt.authorRole || (payload?.isAutonomous ? 'autonomous_routine' : 'worker'),
            ifcLabel: evt.ifcLabel || null,
            effectClasses: Array.isArray(evt.effectClasses) ? evt.effectClasses : [],
          });
          if (evt.provenance && typeof runStore?.recordArtifactProvenance === 'function') {
            runStore.recordArtifactProvenance(
              {
                ...evt.provenance,
                runId: evt.provenance.runId || runId,
                stepSeq: evt.provenance.stepSeq || Number(stepRes?.seq || 0),
                stepEvidenceHash: evt.provenance.stepEvidenceHash || String(stepRes?.evidenceHash || ''),
              },
              { workspaceId: wsId }
            );
          }
        }
      },
      onSourcesAppend: addedSources => {
        if (Array.isArray(addedSources) && addedSources.length) {
          jobStore?.appendSources?.(jobId, addedSources);
        }
      },
      onRoundCheckpoint: cp => {
        jobStore?.checkpointJob?.(jobId, cp);
        if (isValidAgentRunId(runId) && cp) {
          runStore?.updateRunState?.(runId, 'running', {
            currentRound: Number(cp.round || 0),
            compactionSummary: String(cp.compactionSummary || ''),
            checkpoint: cp,
            ...(cp.progentPolicy ? { progentPolicy: cp.progentPolicy } : {}),
            ...(cp.recapGraph ? { recapGraph: cp.recapGraph } : {}),
            ...(cp.focusState ? { focusState: cp.focusState } : {}),
            ...(cp.contextIndex ? { contextIndex: cp.contextIndex } : {}),
            ...(cp.checkpointElision ? { checkpointElision: cp.checkpointElision } : {}),
            text: lastChunkText,
          });
        }
      },
      onToolApproval: async ({ approval, loopState }) => {
        const approvalId = String(approval?.pendingToolAction?.approvalId || '').trim();
        const sanitizedLoop = {
          ...sanitizeCheckpointTokens(loopState || {}),
          workspaceId: wsId,
          actorUserId: actorUserId || '',
        };
        const saveFn = wsMcp?.savePendingApprovalAsync || wsMcp?.savePendingApproval;
        if (approvalId && typeof saveFn === 'function') {
          await saveFn(approvalId, sanitizedLoop).catch(() => {});
        }
        jobStore?.pauseJobForApproval?.(jobId, {
          pendingToolAction: approval?.pendingToolAction || null,
          pausedLoopState: sanitizedLoop,
          meta: {
            model: loopState?.model || '',
            thinkingLevel: loopState?.thinkingLevel || '',
          },
        });
        if (isValidAgentRunId(runId)) {
          const pausedEpoch = String(approval?.pendingToolAction?.externalStateEpoch || computeWorkspaceEpoch(wsId, loopState?.ifcState) || '');
          await runStore?.updateRunStateAsync?.(runId, 'paused_approval', {
            pendingToolAction: approval?.pendingToolAction || null,
            checkpoint: sanitizedLoop,
            ...(loopState?.progentPolicy ? { progentPolicy: loopState.progentPolicy } : {}),
            ...(loopState?.recapGraph ? { recapGraph: loopState.recapGraph } : {}),
            ...(loopState?.focusState ? { focusState: loopState.focusState } : {}),
            ...(loopState?.contextIndex ? { contextIndex: loopState.contextIndex } : {}),
            currentRound: Number(loopState?.round || 0),
          }).catch(() => {});
          if (pausedEpoch) {
            await runStore?.updateRunExternalEpochAsync?.(runId, pausedEpoch).catch(() => {});
          }
        }
        const resolveUrl = `/api/project/jobs/${encodeURIComponent(jobId)}/resolve-tool`;
        const notif = buildApprovalNotificationPayload({
          threadId,
          jobId,
          runId,
          pendingAction: approval?.pendingToolAction || {},
          approval,
          resolveUrl,
        });
        const actionToken = await edge?.issuePushActionToken?.({
          jobId,
          approvalId,
          runId,
          threadId,
          workspaceId: wsId,
        }).catch(() => '');
        if (edge?.recordNotification) {
          await edge.recordNotification({
            ...notif,
            extraPush: { ...notif.extraPush, actionToken },
          }).catch(() => {});
        }
        emitEdge({
          type: 'job_waiting_approval',
          jobId,
          runId,
          threadId,
          workspaceId: wsId,
          approvalId,
          approval,
          resolveUrl,
          ...(actionToken ? { actionToken } : {}),
        });
      },
      onBrowserTakeoverPaused: async takeover => {
        const externalStateEpoch = computeWorkspaceEpoch(wsId, takeover?.checkpoint?.ifcState || null);
        const pendingAction = {
          approvalId: `takeover_${takeover?.session?.sessionId || jobId}`,
          kind: 'browser_takeover',
          sessionId: takeover?.session?.sessionId || '',
          url: takeover?.url || '',
          title: takeover?.title || '',
          reason: takeover?.loginWall?.reason || 'login_or_2fa_wall',
          externalStateEpoch,
        };
        const cp = sanitizeCheckpointTokens(takeover?.checkpoint || {});
        jobStore?.pauseJobForBrowserTakeover?.(jobId, {
          pendingToolAction: pendingAction,
          checkpoint: cp,
          meta: {
            model: takeover?.model || '',
            thinkingLevel: takeover?.thinkingLevel || '',
          },
        });
        if (isValidAgentRunId(runId)) {
          await runStore?.updateRunStateAsync?.(runId, 'paused_browser_takeover', {
            pendingToolAction: pendingAction,
            checkpoint: cp,
            currentRound: Number(takeover?.round || 0),
          }).catch(() => {});
          if (externalStateEpoch) {
            await runStore?.updateRunExternalEpochAsync?.(runId, externalStateEpoch).catch(() => {});
          }
        }
        emitEdge({
          type: 'browser_takeover_paused',
          jobId,
          runId,
          threadId,
          workspaceId: wsId,
          session: takeover?.session || null,
        });
      },
    };
  };

  const settleBackgroundJob = async ({ jobId, runId, threadId, wsId, result, onSettled }) => {
    const jobStore = getServerJobStore();
    const runStore = getServerRunStore();
    const edge = getLocalEdge();
    const currentJob = (await jobStore?.getJobAsync?.(jobId)) || jobStore?.getJob?.(jobId);

    if (result?.pausedForApproval || result?.pausedForTakeover || result?.cancelled || currentJob?.status === 'cancelled') {
      return;
    }

    if (result?.completed) {
      const doneJob = jobStore?.finishJob?.(jobId, result.meta);
      if (isValidAgentRunId(runId)) {
        await runStore?.updateRunStateAsync?.(runId, 'completed', {
          text: doneJob?.text || '',
          modelUsed: result?.meta?.model || doneJob?.modelUsed || '',
          fallbackFrom: result?.meta?.fallbackFrom || '',
          pendingToolAction: null,
          queuedPayload: null,
        }).catch(() => {});
      }
      if (typeof onSettled === 'function') {
        try { await onSettled(doneJob); } catch (_err) { logSwallowed('server-orchestrator:L324', _err); }
      }
      if (edge?.recordNotification && doneJob) {
        try {
          await edge.recordNotification(
            buildJobSettlementNotification({
              jobId,
              runId,
              threadId,
              status: 'done',
              text: doneJob.text || '',
              modelUsed: result?.meta?.model || doneJob.modelUsed || '',
            })
          );
        } catch (err) {
          console.warn('[orchestrator] completion notification failed:', err?.message || err);
        }
      }
      edge?.broadcastEvent?.({
        type: 'job_completed',
        jobId,
        runId,
        threadId,
        workspaceId: wsId,
        job: doneJob,
      });
    } else {
      const errMsg = formatGeminiError(result?.lastErr, 'Background task failed');
      const existingRun = isValidAgentRunId(runId)
        ? await (runStore?.getRunAsync ? runStore.getRunAsync(runId) : Promise.resolve(runStore?.getRun?.(runId))).catch(() => null)
        : null;
      const existingCd = readJobCooldownMeta(currentJob?.checkpoint) || readJobCooldownMeta(existingRun?.checkpoint);
      const hasRetryablePayload = Boolean(existingRun?.queuedPayload || currentJob?.pausedLoopState || currentJob?.checkpoint?.interactionId);
      const cdCfg = getCooldownEnvConfig();
      const plan = hasRetryablePayload
        ? planJobCooldownRetry({
            err: result?.lastErr,
            errMsg,
            retryCount: existingCd?.retryCount || 0,
            maxRetries: cdCfg.maxRetries,
            baseMs: cdCfg.baseMs,
            maxMs: cdCfg.maxMs,
            cancelled: Boolean(result?.cancelled || currentJob?.status === 'cancelled'),
          })
        : { shouldRetry: false, nextRetryCount: 0, maxRetries: cdCfg.maxRetries, delayMs: 0, nextRetryAtMs: 0, nextRetryAt: '', reason: 'no_payload' };

      if (plan.shouldRetry && typeof jobStore?.scheduleJobRetry === 'function') {
        const scheduled = jobStore.scheduleJobRetry(jobId, {
          retryCount: plan.nextRetryCount,
          maxRetries: plan.maxRetries,
          nextRetryAtMs: plan.nextRetryAtMs,
          nextRetryAt: plan.nextRetryAt,
          error: errMsg,
        });
        if (scheduled && isValidAgentRunId(runId)) {
          await runStore?.updateRunStateAsync?.(runId, 'queued', {
            checkpoint: scheduled.checkpoint,
            pendingToolAction: null,
            error: errMsg,
          }).catch(() => {});
        }
        if (scheduled) {
          scheduleCooldownWake(plan.nextRetryAtMs);
          edge?.broadcastEvent?.({
            type: 'job_cooldown',
            jobId,
            runId,
            threadId,
            workspaceId: wsId,
            retryCount: plan.nextRetryCount,
            maxRetries: plan.maxRetries,
            nextRetryAtMs: plan.nextRetryAtMs,
            nextRetryAt: plan.nextRetryAt,
            error: errMsg,
            job: scheduled.job,
          });
          return;
        }
      }

      const errJob = jobStore?.failJob?.(jobId, errMsg);
      if (isValidAgentRunId(runId)) {
        await runStore?.updateRunStateAsync?.(runId, 'failed', {
          error: errMsg,
          pendingToolAction: null,
          queuedPayload: null,
        }).catch(() => {});
      }
      if (typeof onSettled === 'function') {
        try { await onSettled(errJob); } catch (_err) { logSwallowed('server-orchestrator:L360', _err); }
      }
      if (edge?.recordNotification) {
        try {
          await edge.recordNotification(
            buildJobSettlementNotification({
              jobId,
              runId,
              threadId,
              status: 'error',
              error: errMsg,
              modelUsed: errJob?.modelUsed || '',
            })
          );
        } catch (err) {
          console.warn('[orchestrator] failure notification failed:', err?.message || err);
        }
      }
      edge?.broadcastEvent?.({
        type: 'job_failed',
        jobId,
        runId,
        threadId,
        workspaceId: wsId,
        error: errMsg,
      });
    }
  };

  const executeJobAsync = async ({
    jobId,
    runId,
    wsId,
    actorUserId,
    payload,
    keys,
    workspaceTokens = {},
    isResuming = false,
    pausedState = null,
    decision = null,
    onSettled = null,
  }) => {
    const jobStore = getServerJobStore();
    const runStore = getServerRunStore();
    if (activeExecutionJobs.has(jobId)) return;
    activeExecutionJobs.add(jobId);

    const abortSignal = jobStore?.getAbortSignal?.(jobId);
    let activeAttemptController = null;
    const abortHandler = () => {
      try { activeAttemptController?.abort(new Error('Job cancelled')); } catch (_err) { logSwallowed('server-orchestrator:L410', _err); }
    };
    abortSignal?.addEventListener?.('abort', abortHandler, { once: true });

    try {
      const wsCtx = (await getLocalEdge()?.getWorkspaceContextAsync?.(wsId)) || getLocalEdge()?.getWorkspaceContext?.(wsId) || null;
      const wsMcp = await getMcpRegistryForWorkspaceAsync(wsId);
      const callbacks = buildJobCallbacks({
        jobId,
        runId,
        threadId: String(payload?.threadId || pausedState?.threadId || ''),
        wsId,
        wsMcp,
        actorUserId,
        payload,
      });

      const isAborted = () => Boolean(abortSignal?.aborted);
      const registerController = ctrl => { activeAttemptController = ctrl; };

      let result;
      if (isResuming && pausedState?.interactionId) {
        const resumeId = String(pausedState.interactionId).trim();
        const resumeModel = 'gemini-helium';
        const resumeThinking = pausedState.thinkingLevel || 'HIGH';
        if (pausedState.kind === 'synthesize') {
          result = await runServerSynthesizeCascade({
            keys,
            params: {
              workspaceId: wsId,
              promptText: 'Resume background interaction',
              requestedPrimaryModel: resumeModel,
              requestedLevel: resumeThinking,
              roleFallbackModels: [],
              enableTools: false,
              filterEnabled: true,
              initialSources: [],
              systemInstruction: '',
              isBackground: true,
              pinPrimaryModel: true,
              allowFallback: false,
              resumeInteractionId: resumeId,
            },
            callbacks,
            isAborted,
            registerController,
          });
        } else {
          result = await runServerChatCascade({
            keys,
            params: {
              workspaceId: wsId,
              actorUserId,
              jobId,
              runId,
              threadId: String(pausedState.threadId || payload?.threadId || ''),
              requestedPrimaryModel: resumeModel,
              model: resumeModel,
              requestedLevel: resumeThinking,
              thinkingLevel: resumeThinking,
              roleFallbackModels: [],
              toolsEnabled: false,
              isBackground: true,
              pinPrimaryModel: true,
              allowFallback: false,
              resumeInteractionId: resumeId,
              interactionId: resumeId,
              contents: [{ role: 'user', parts: [{ text: 'Resume background interaction' }] }],
            },
            callbacks,
            isAborted,
            registerController,
          });
        }
      } else if (isResuming && pausedState) {
        result = await resumeServerChatAfterApproval({
          keys,
          pausedState: { ...pausedState, jobId, runId, workspaceId: wsId, actorUserId },
          decision: decision || { approved: true, appendUserPrompt: payload?.appendUserPrompt || '' },
          workspaceTokens,
          callbacks,
          isAborted,
          registerController,
        });
      } else if (payload?.kind === 'synthesize') {
        const synthParams = parseSynthesizeRequestParams(
          {
            ...(payload || {}),
            primaryModel: 'gemini-helium',
            fallbackModels: [],
            pinPrimaryModel: true,
            allowFallback: false,
            workspaceId: wsId,
            actorUserId,
            isBackground: true,
          },
          { workspaceId: wsId, actorUserId, isBackground: true, pinPrimaryModel: true, allowFallback: false }
        );
        if (synthParams.error) {
          throw new Error(synthParams.error);
        }
        result = await runServerSynthesizeCascade({
          keys,
          params: synthParams,
          callbacks,
          isAborted,
          registerController,
        });
      } else {
        const activePack = await resolveActiveDomainPackAsync(payload?.domainPackId || '', wsId);
        const chatParams = parseChatRequestParams(
          {
            ...(payload || {}),
            primaryModel: 'gemini-helium',
            fallbackModels: [],
            pinPrimaryModel: true,
            allowFallback: false,
            workspaceId: wsId,
            actorUserId,
            jobId,
            runId,
            isBackground: true,
          },
          {
            workspaceId: wsId,
            actorUserId,
            workspaceTokens,
            domainPackId: activePack?.id || '',
            wsCtx,
            wsMcpRegistry: wsMcp,
            jobId,
            runId,
            isBackground: true,
            pinPrimaryModel: true,
            allowFallback: false,
            isAutonomous: Boolean(payload?.isAutonomous),
            routineId: payload?.routineId || '',
            progentPolicy: payload?.progentPolicy || null,
          }
        );
        if (chatParams.error) {
          throw new Error(chatParams.error);
        }
        result = await runServerChatCascade({
          keys,
          params: chatParams,
          callbacks,
          isAborted,
          registerController,
        });
      }

      await settleBackgroundJob({
        jobId,
        runId,
        threadId: String(payload?.threadId || pausedState?.threadId || ''),
        wsId,
        result,
        onSettled,
      });
    } catch (err) {
      await settleBackgroundJob({
        jobId,
        runId,
        threadId: String(payload?.threadId || pausedState?.threadId || ''),
        wsId,
        result: { completed: false, lastErr: err },
        onSettled,
      });
    } finally {
      abortSignal?.removeEventListener?.('abort', abortHandler);
      activeExecutionJobs.delete(jobId);
      void drainQueuedRuns().catch(() => {});
    }
  };

  const drainQueuedRuns = async () => {
    const runStore = getServerRunStore();
    const jobStore = getServerJobStore();
    if (!runStore || !jobStore) return 0;
    const maxConcurrent = getMaxConcurrentRuns();
    const next = await (runStore.selectNextRunnableAsync
      ? runStore.selectNextRunnableAsync({ maxConcurrent })
      : runStore.selectNextRunnable({ maxConcurrent }));
    const selected = Array.isArray(next?.selected) ? next.selected : [];
    if (next?.nextCooldownWakeAtMs) {
      scheduleCooldownWake(next.nextCooldownWakeAtMs);
    }
    let launched = 0;

    for (const run of selected) {
      if (!run?.runId || activeExecutionJobs.has(run.jobId)) continue;
      if (run.status !== 'queued' && run.status !== 'paused_resumable') continue;
      const runCd = readJobCooldownMeta(run.checkpoint);
      if (runCd && runCd.nextRetryAtMs > Date.now()) {
        scheduleCooldownWake(runCd.nextRetryAtMs);
        continue;
      }
      const claimed = runStore.claimRunAsync
        ? await runStore.claimRunAsync(run.runId, ['queued', 'paused_resumable'])
        : runStore.updateRunState(run.runId, 'running');
      if (!claimed) continue;

      const wsId = sanitizeTenantId(run.workspaceId || DEFAULT_PERSONAL_WORKSPACE_ID, DEFAULT_PERSONAL_WORKSPACE_ID);
      const { keys } = await resolveEffectiveGeminiKeysForWorkspace(wsId);
      if (!keys.length) {
        await runStore.updateRunStateAsync?.(run.runId, 'failed', { error: 'No Gemini API keys configured.', queuedPayload: null }).catch(() => {});
        jobStore.failJob?.(run.jobId, 'No Gemini API keys configured.');
        continue;
      }

      if (run.status === 'paused_resumable' && run.jobId) {
        await launchResumedBackgroundJob(run.jobId, { keys, workspaceTokens: {} });
        launched += 1;
      } else if (run.queuedPayload && run.jobId) {
        const resumed = jobStore.resumeJobFromPauseAsync
          ? await jobStore.resumeJobFromPauseAsync(run.jobId)
          : jobStore.resumeJobFromPause(run.jobId);
        if (resumed) {
          launched += 1;
          void executeJobAsync({
            jobId: run.jobId,
            runId: run.runId,
            wsId,
            actorUserId: run.actorUserId || '',
            payload: run.queuedPayload,
            keys,
            workspaceTokens: {},
          });
        }
      }
    }
    return launched;
  };

  const startBackgroundJob = async (payload = {}, opts = {}) => {
    const jobStore = getServerJobStore();
    const runStore = getServerRunStore();
    const wsId = sanitizeTenantId(
      opts.workspaceId || payload.workspaceId || DEFAULT_PERSONAL_WORKSPACE_ID,
      DEFAULT_PERSONAL_WORKSPACE_ID
    );
    const actorUserId = String(opts.actorUserId || payload.actorUserId || '').slice(0, 80);
    const kind = payload.kind === 'synthesize' ? 'synthesize' : 'chat';
    const jobIdReq = normalizeBackgroundJobId(opts.jobId || payload.clientJobId || '');
    const activeCount = await (runStore?.countActiveRunningRunsAsync
      ? runStore.countActiveRunningRunsAsync({ workspaceId: wsId })
      : Promise.resolve(runStore?.countActiveRunningRuns?.({ workspaceId: wsId }) || 0));
    const shouldQueue = activeCount >= getMaxConcurrentRuns();
    const initialStatus = shouldQueue ? 'queued' : 'running';

    const resolvedKeys = Array.isArray(opts.keys) && opts.keys.length
      ? opts.keys
      : (await resolveEffectiveGeminiKeysForWorkspace(wsId)).keys;

    const heliumDefaultModel = defaultPrimaryModel === 'gemini-helium' ? defaultPrimaryModel : 'gemini-helium';
    const job = jobStore.createJob({
      jobId: jobIdReq,
      workspaceId: wsId,
      actorUserId,
      kind,
      requestedThinkingLevel: payload.thinkingLevel || 'HIGH',
      primaryModel: heliumDefaultModel,
      status: initialStatus,
    });
    const runId = `run-${job.jobId}`.slice(0, 64);
    const rawUserMsgs = Array.isArray(payload.messages)
      ? payload.messages
      : Array.isArray(payload.contents)
      ? payload.contents
      : [];
    const lastPromptUser = [...rawUserMsgs].reverse().find(m => m?.role === 'user');
    const userIntentText = payload.promptText
      ? String(payload.promptText).slice(0, 1200)
      : (Array.isArray(lastPromptUser?.parts)
          ? lastPromptUser.parts.map(p => (typeof p?.text === 'string' ? p.text : '')).join(' ')
          : String(lastPromptUser?.content || '')).slice(0, 1200);
    const initialProgent = deriveInitialProgentPolicy({
      runId,
      userIntentText,
      initialPolicy: payload.progentPolicy || opts.progentPolicy || null,
      allowedConnectors: payload.allowedConnectors || [],
      onViolation: payload.progentOnViolation || '',
    });
    const payloadWithProgent = { ...payload, primaryModel: heliumDefaultModel, fallbackModels: [], progentPolicy: initialProgent };

    const run = runStore
      ? await (runStore.createRunAsync
          ? runStore.createRunAsync({
              runId,
              jobId: job.jobId,
              threadId: String(payload.threadId || ''),
              workspaceId: wsId,
              actorUserId,
              kind,
              sandboxMode: payload.sandboxMode || 'cloud_vm',
              modelUsed: heliumDefaultModel,
              status: initialStatus,
              maxSteps: clampMaxRunSteps(payload.maxRounds ?? opts.maxRounds ?? DEFAULT_MAX_RUN_STEPS),
              sliceRounds: clampSliceRounds(payload.sliceRounds ?? opts.sliceRounds ?? DEFAULT_RUN_SLICE_ROUNDS),
              progentPolicy: initialProgent,
              queuedPayload: sanitizeCheckpointTokens(payloadWithProgent),
            })
          : runStore.createRun({
              runId,
              jobId: job.jobId,
              threadId: String(payload.threadId || ''),
              workspaceId: wsId,
              actorUserId,
              kind,
              status: initialStatus,
              progentPolicy: initialProgent,
              queuedPayload: sanitizeCheckpointTokens(payloadWithProgent),
            }))
      : null;

    if (!shouldQueue) {
      if (!resolvedKeys.length) {
        const failed = jobStore.failJob(job.jobId, 'Server GEMINI_API_KEY is not configured.');
        if (run?.runId) {
          await runStore.updateRunStateAsync?.(run.runId, 'failed', { error: 'Server GEMINI_API_KEY is not configured.' }).catch(() => {});
        }
        return { ok: false, queued: false, error: 'Server GEMINI_API_KEY is not configured.', job: failed, run, runId };
      }
      void executeJobAsync({
        jobId: job.jobId,
        runId: run?.runId || runId,
        wsId,
        actorUserId,
        payload: payloadWithProgent,
        keys: resolvedKeys,
        workspaceTokens: opts.workspaceTokens || {},
        onSettled: opts.onSettled || null,
      });
    }

    return { ok: true, queued: shouldQueue, jobId: job.jobId, runId: run?.runId || runId, job, run, progentPolicy: initialProgent };
  };

  const launchResumedBackgroundJob = async (jobId, { appendUserPrompt = '', workspaceTokens = {}, keys = null } = {}) => {
    const jobStore = getServerJobStore();
    const runStore = getServerRunStore();
    const cleanJobId = normalizeBackgroundJobId(jobId);
    if (!cleanJobId) return { ok: false, status: 400, error: 'Invalid jobId' };

    const existingRunId = `run-${cleanJobId}`.slice(0, 64);
    const runSnap = runStore ? await (runStore.getRunAsync ? runStore.getRunAsync(existingRunId) : runStore.getRun(existingRunId)) : null;

    const resumed = jobStore?.resumeJobFromPauseAsync
      ? await jobStore.resumeJobFromPauseAsync(cleanJobId, null, {
          fallbackCheckpoint: runSnap?.checkpoint || null,
          allowRecoverFromRun: true,
        })
      : jobStore?.resumeJobFromPause?.(cleanJobId, null, {
          fallbackCheckpoint: runSnap?.checkpoint || null,
          allowRecoverFromRun: true,
        });

    if (!resumed || !resumed.job) {
      return { ok: false, status: 404, error: 'Job cannot be resumed or has no checkpoint state.' };
    }

    const wsId = sanitizeTenantId(resumed.job.workspaceId || DEFAULT_PERSONAL_WORKSPACE_ID, DEFAULT_PERSONAL_WORKSPACE_ID);
    const effKeys = Array.isArray(keys) && keys.length
      ? keys
      : (await resolveEffectiveGeminiKeysForWorkspace(wsId)).keys;
    if (!effKeys.length) {
      return { ok: false, status: 503, error: 'GEMINI_API_KEY is not configured.' };
    }

    if (runStore && runSnap) {
      await runStore.updateRunStateAsync?.(existingRunId, 'running', {
        pendingToolAction: null,
      }).catch(() => {});
    }

    const pausedState = { ...(resumed.pausedLoopState || {}) };
    if (appendUserPrompt && Array.isArray(pausedState.loopContents)) {
      pausedState.loopContents = [
        ...pausedState.loopContents,
        { role: 'user', parts: [{ text: String(appendUserPrompt) }] },
      ];
    }

    void executeJobAsync({
      jobId: cleanJobId,
      runId: existingRunId,
      wsId,
      actorUserId: resumed.job.actorUserId || '',
      payload: { appendUserPrompt, threadId: pausedState.threadId || '' },
      keys: effKeys,
      workspaceTokens,
      isResuming: true,
      pausedState,
      decision: {
        approved: true,
        appendUserPrompt,
      },
    });

    return { ok: true, job: resumed.job, runId: existingRunId };
  };

  const reapStaleAndRecoverOnBoot = async () => {
    const runStore = getServerRunStore();
    const jobStore = getServerJobStore();
    if (!runStore) return { reaped: [], recoveredCount: 0 };

    const reapRes = await (runStore.reapStaleRunsAsync
      ? runStore.reapStaleRunsAsync({
          isInMemoryActiveFn: row => activeExecutionJobs.has(row.job_id),
          resolveFallbackCheckpointFn: async row => {
            if (!row?.job_id || !jobStore) return null;
            const j = await (jobStore.getJobAsync ? jobStore.getJobAsync(row.job_id) : jobStore.getJob(row.job_id));
            return j?.checkpoint || j?.pausedLoopState || null;
          },
        })
      : runStore.reapStaleRuns({
          isInMemoryActiveFn: row => activeExecutionJobs.has(row.job_id),
        }));

    const launched = await drainQueuedRuns().catch(() => 0);
    const stats = {
      reapedCount: Array.isArray(reapRes?.reaped) ? reapRes.reaped.length : 0,
      resumableCount: Array.isArray(reapRes?.resumableRuns) ? reapRes.resumableRuns.length : 0,
      launchedCount: launched,
      checkedAt: new Date().toISOString(),
    };
    lastReaperStats = stats;
    if (stats.launchedCount > 0 || stats.resumableCount > 0) {
      getLocalEdge?.()?.broadcastEvent?.({
        type: 'run_recovered',
        ...stats,
      });
    }
    return stats;
  };

  const checkpointAndDrainForShutdown = async () => {
    stopReaper();
    const jobStore = getServerJobStore();
    const runStore = getServerRunStore();
    const pausedJobIds = typeof jobStore?.pauseAllRunningJobsForShutdown === 'function'
      ? jobStore.pauseAllRunningJobsForShutdown()
      : [];
    const pausedRunIds = [];
    if (runStore) {
      for (const jobId of pausedJobIds) {
        const runId = `run-${jobId}`.slice(0, 64);
        if (!isValidAgentRunId(runId)) continue;
        try {
          const j = jobStore?.getJob?.(jobId);
          await (runStore.updateRunStateAsync
            ? runStore.updateRunStateAsync(runId, 'paused_resumable', {
                ...(j?.checkpoint ? { checkpoint: j.checkpoint } : {}),
                pendingToolAction: null,
              })
            : Promise.resolve(
                runStore.updateRunState?.(runId, 'paused_resumable', {
                  ...(j?.checkpoint ? { checkpoint: j.checkpoint } : {}),
                  pendingToolAction: null,
                })
              ));
          pausedRunIds.push(runId);
        } catch (err) {
          console.warn('[orchestrator] shutdown run checkpoint failed:', err?.message || err);
        }
      }
    }
    return { pausedJobIds, pausedRunIds };
  };

  const buildWorkspacePhoneOffDigest = async (workspaceId, sinceRaw = '') => {
    const jobStore = getServerJobStore();
    const runStore = getServerRunStore();
    const jobs = await (jobStore?.listJobsAsync
      ? jobStore.listJobsAsync([], { workspaceId })
      : Promise.resolve(jobStore?.listJobs?.([], { workspaceId }) || []));
    const runs = await (runStore?.listRunsAsync
      ? runStore.listRunsAsync({ limit: 64, workspaceId })
      : Promise.resolve(runStore?.listRuns?.({ limit: 64, workspaceId }) || []));
    const retentionCfg = jobStore?.getRetentionConfig?.() || {
      maxJobs: DEFAULT_CLOUD_MAX_JOBS,
      ttlMs: DEFAULT_CLOUD_JOB_TTL_MS,
    };
    const edge = getLocalEdge?.();
    const reminders = edge?.listReminders?.({ status: 'pending', limit: 12 }) || [];
    const routines = edge?.listRoutines?.() || [];
    const pushSubscriptionCount = Number(edge?.getPushSubscriptionCount?.() || 0);
    const intervalMs = Math.max(5_000, Number(process.env.AIKB_SCHEDULER_INTERVAL_MS || 20_000) || 20_000);
    const nowMs = Date.now();
    const nextWakeAtMs = computeNextScheduledWakeMs({
      reminders,
      routines,
      fallbackIntervalMs: intervalMs,
      nowMs,
    });
    const baseKeys = typeof getGeminiApiKeys === 'function' ? getGeminiApiKeys() : [];
    const fallbackKeyCount = Array.isArray(baseKeys) ? baseKeys.length : 0;
    const sinceMs = parseSinceTimestampMs(sinceRaw, 0);
    return buildPhoneOffCatchupDigest({
      jobs,
      runs,
      sinceMs,
      nowMs,
      uptimeSec: Math.round(process.uptime()),
      schedulerActive: resolveSchedulerConfig(process.env).enabled,
      retentionMs: retentionCfg.ttlMs,
      maxJobs: retentionCfg.maxJobs,
      lastBootAtMs: bootedAtMs,
      reaperStats: lastReaperStats,
      runtime: 'express',
      nextWakeAtMs,
      pushSubscriptionCount,
      fallbackKeyCount,
      checkpointing: true,
    });
  };

  const startReaper = () => {
    if (reaperTimer) return;
    reaperTimer = setInterval(() => {
      void reapStaleAndRecoverOnBoot().catch(() => {});
    }, 30_000);
    reaperTimer.unref?.();
  };

  const stopReaper = () => {
    clearCooldownWakeTimer();
    if (reaperTimer) {
      clearInterval(reaperTimer);
      reaperTimer = null;
    }
  };

  const mountOrchestrationRoutes = app => {
    // 1. Background Jobs API (/api/project/jobs*)
    app.post('/api/project/jobs', async (req, res) => {
      const tenant = await resolveExpressTenantAuth(req, { minRole: 'member' });
      if (!tenant.ok) return res.status(tenant.status).json({ error: tenant.error });
      const originCheck = verifyExpressSameOrigin(req);
      if (!originCheck.ok) return res.status(403).json({ error: 'Cross-site job creation rejected.' });
      const quotaCheck = await enforceTenantQuotaForRequest(tenant.workspaceId, { allowQueue: true });
      if (!quotaCheck.allowed) {
        return res.status(quotaCheck.status).json({ error: quotaCheck.message, code: quotaCheck.code });
      }
      const body = req.body || {};
      const kind = body.kind === 'synthesize' ? 'synthesize' : 'chat';
      const msgs = Array.isArray(body.messages) ? body.messages : (Array.isArray(body.contents) ? body.contents : []);
      if (kind === 'chat' && !msgs.length) {
        return res.status(400).json({ error: 'messages array is required' });
      }
      if (kind === 'synthesize' && !String(body.promptText || '').trim()) {
        return res.status(400).json({ error: 'promptText is required' });
      }
      const activePack = await resolveRequestDomainPackAsync(req, body, tenant.workspaceId);
      const workspaceTokens = await resolveMergedWorkspaceTokens(req, activePack, null, tenant.workspaceId);
      const out = await startBackgroundJob(
        {
          ...body,
          messages: msgs,
          kind,
          domainPackId: activePack?.id || '',
        },
        {
          workspaceId: tenant.workspaceId,
          actorUserId: tenant.userId,
          keys: quotaCheck.keys,
          workspaceTokens,
        }
      );
      if (!out.ok) {
        return res.status(503).json({ ok: false, error: out.error || 'Unable to start background job' });
      }
      return res.status(202).json({
        ok: true,
        queued: out.queued,
        jobId: out.jobId,
        runId: out.runId,
        ...(out.job || {}),
      });
    });

    app.get('/api/project/jobs', async (req, res) => {
      const tenant = await resolveExpressTenantAuth(req, { minRole: 'viewer' });
      if (!tenant.ok) return res.status(tenant.status).json({ error: tenant.error });
      const rawIds = String(req.query.ids || '')
        .split(',')
        .map(normalizeBackgroundJobId)
        .filter(Boolean)
        .slice(0, 32);
      const jobStore = getServerJobStore();
      const jobs = await (jobStore.listJobsAsync
        ? jobStore.listJobsAsync(rawIds, { workspaceId: tenant.workspaceId })
        : jobStore.listJobs(rawIds, { workspaceId: tenant.workspaceId }));
      return res.json({ ok: true, jobs });
    });

    app.get('/api/project/jobs/:jobId', async (req, res) => {
      const tenant = await resolveExpressTenantAuth(req, { minRole: 'viewer' });
      if (!tenant.ok) return res.status(tenant.status).json({ error: tenant.error });
      const jobId = normalizeBackgroundJobId(req.params.jobId);
      if (!jobId) return res.status(400).json({ error: 'Invalid jobId' });
      const jobStore = getServerJobStore();
      const job = await (jobStore.getJobAsync
        ? jobStore.getJobAsync(jobId)
        : jobStore.getJob(jobId));
      if (!job) return res.status(404).json({ error: 'Background job not found' });
      if (sanitizeTenantId(job.workspaceId, DEFAULT_PERSONAL_WORKSPACE_ID) !== tenant.workspaceId) {
        return res.status(403).json({ error: 'Background job belongs to another workspace.' });
      }
      return res.json({ ok: true, ...job });
    });

    app.get('/api/project/jobs/:jobId/stream', async (req, res) => {
      const tenant = await resolveExpressTenantAuth(req, { minRole: 'viewer' });
      if (!tenant.ok) return res.status(tenant.status).json({ error: tenant.error });
      const jobId = normalizeBackgroundJobId(req.params.jobId);
      if (!jobId) return res.status(400).json({ error: 'Invalid jobId' });
      const jobStore = getServerJobStore();
      const initialJob = await (jobStore.getJobAsync
        ? jobStore.getJobAsync(jobId)
        : jobStore.getJob(jobId));
      if (!initialJob) return res.status(404).json({ error: 'Background job not found' });
      if (sanitizeTenantId(initialJob.workspaceId, DEFAULT_PERSONAL_WORKSPACE_ID) !== tenant.workspaceId) {
        return res.status(403).json({ error: 'Background job belongs to another workspace.' });
      }

      res.setHeader('Content-Type', 'text/event-stream; charset=utf-8');
      res.setHeader('Cache-Control', 'no-cache, no-transform');
      res.setHeader('Connection', 'keep-alive');
      res.setHeader('X-Accel-Buffering', 'no');
      res.flushHeaders?.();
      try {
        res.write(`data: ${JSON.stringify({ type: 'job', job: initialJob })}\n\n`);
      } catch (err) {
        logSwallowed('server-orchestrator:job-stream-init', err);
        return;
      }

      let closed = false;
      let prevSig = `${initialJob.status}:${initialJob.retryCount || 0}:${initialJob.nextRetryAtMs || 0}:${initialJob.text.length}:${initialJob.toolCalls.length}:${initialJob.updatedAt}`;
      const isTerminalJob = st => st === 'done' || st === 'error' || st === 'cancelled';
      if (isTerminalJob(initialJob.status)) {
        res.end();
        return;
      }

      let pollInFlight = false;
      const pollTimer = setInterval(async () => {
        if (closed || res.writableEnded || res.destroyed || pollInFlight) return;
        pollInFlight = true;
        try {
          const latest = await (jobStore.getJobAsync
            ? jobStore.getJobAsync(req.params.jobId)
            : Promise.resolve(jobStore.getJob(req.params.jobId))).catch(() => null);
          if (closed || res.writableEnded || res.destroyed) return;
          if (!latest) {
            clearInterval(pollTimer);
            if (!res.writableEnded) res.end();
            return;
          }
          const sig = `${latest.status}:${latest.retryCount || 0}:${latest.nextRetryAtMs || 0}:${latest.text.length}:${latest.toolCalls.length}:${latest.updatedAt}`;
          try {
            if (sig !== prevSig) {
              prevSig = sig;
              res.write(`data: ${JSON.stringify({ type: 'job', job: latest })}\n\n`);
            } else {
              res.write(': keepalive\n\n');
            }
          } catch (writeErr) {
            logSwallowed('server-orchestrator:job-stream-write', writeErr);
            closed = true;
            clearInterval(pollTimer);
            return;
          }
          if (isTerminalJob(latest.status)) {
            clearInterval(pollTimer);
            if (!res.writableEnded) res.end();
          }
        } finally {
          pollInFlight = false;
        }
      }, 650);

      res.on('close', () => {
        closed = true;
        clearInterval(pollTimer);
      });
    });

    app.post('/api/project/jobs/:jobId/resolve-tool', async (req, res) => {
      const jobId = normalizeBackgroundJobId(req.params.jobId);
      if (!jobId) return res.status(400).json({ error: 'Invalid jobId' });
      const body = req.body || {};
      const pushToken = String(req.get('X-Push-Action-Token') || body.actionToken || '').trim();
      const pushAuthMode = String(req.get('X-Internal-Auth-Mode') || '').trim();
      const edge = getLocalEdge();

      // Push action notifications may authorize via single-use X-Push-Action-Token or normal tenant session
      let wsId = DEFAULT_PERSONAL_WORKSPACE_ID;
      let actorUserId = '';
      if (!pushToken) {
        const tenant = await resolveExpressTenantAuth(req, { minRole: 'member' });
        if (!tenant.ok) return res.status(tenant.status).json({ error: tenant.error });
        wsId = tenant.workspaceId;
        actorUserId = tenant.userId;
      }

      const jobStore = getServerJobStore();
      const job = await (jobStore.getJobAsync ? jobStore.getJobAsync(jobId) : jobStore.getJob(jobId));
      if (!job) return res.status(404).json({ error: 'Background job not found' });
      if (!pushToken && sanitizeTenantId(job.workspaceId, DEFAULT_PERSONAL_WORKSPACE_ID) !== wsId) {
        return res.status(403).json({ error: 'Background job belongs to another workspace.' });
      }
      wsId = sanitizeTenantId(job.workspaceId || wsId, DEFAULT_PERSONAL_WORKSPACE_ID);
      if (!actorUserId) actorUserId = String(job.actorUserId || '');

      const pendingAct = job.pendingToolAction || {};
      const expectedApprovalId = String(pendingAct.approvalId || '').trim();
      if (job.status !== 'waiting_approval') {
        const incomingId = String(body.approvalId || '').trim();
        if (incomingId && expectedApprovalId && incomingId !== expectedApprovalId) {
          return res.status(409).json({ error: 'Approval ID mismatch or stale notification' });
        }
        return res.status(400).json({ error: 'Background job is not waiting for tool approval' });
      }

      const wsMcp = await getMcpRegistryForWorkspaceAsync(wsId);
      const peekApprovalFn = wsMcp?.peekPendingApprovalAsync || wsMcp?.peekPendingApproval;
      const consumeApprovalFn = wsMcp?.consumePendingApprovalAsync || wsMcp?.consumePendingApproval;
      const saveApprovalFn = wsMcp?.savePendingApprovalAsync || wsMcp?.savePendingApproval;
      const peekedState = expectedApprovalId && peekApprovalFn ? await peekApprovalFn(expectedApprovalId) : null;
      const pausedState =
        peekedState ||
        (expectedApprovalId && !peekApprovalFn && consumeApprovalFn ? await consumeApprovalFn(expectedApprovalId) : null);

      const isCredentialPause = Boolean(
        pendingAct?.kind === 'credential_injection' ||
        pendingAct?.category === 'credential_injection' ||
        pausedState?.pendingCall?.fc?.name === 'browser_request_credential_fill'
      );
      const requiresEndorsement = Boolean(pendingAct?.requiresEndorsement);
      const requiresDeclassification = Boolean(pendingAct?.requiresDeclassification);
      const requiresProgentReauth = Boolean(pendingAct?.progentReauth);
      const requiresPasskey = Boolean(
        pendingAct?.requiresPasskey ||
        pendingAct?.hardBlocked ||
        pendingAct?.tainted ||
        requiresEndorsement ||
        requiresDeclassification ||
        requiresProgentReauth ||
        Boolean(pendingAct?.racReanchor) ||
        pendingAct?.paymentIntent ||
        isCredentialPause
      );
      const passkeyCount = actorUserId
        ? ((await (edge?.getPasskeyCountAsync?.(actorUserId) ?? edge?.getPasskeyCount?.(actorUserId))) || 0)
        : 0;

      const runIdForGate = `run-${jobId}`.slice(0, 64);
      const currentExternalStateEpoch = computeWorkspaceEpoch(wsId, pausedState?.ifcState || null);
      const isReadOnlyAction = Boolean(
        pendingAct?.kind === 'browser_http_fallback' ||
        (pendingAct?.kind === 'mcp_reverse_checkpoint' && pendingAct?.checkpointKind !== 'sampling/createMessage') ||
        (Array.isArray(pendingAct?.effectClasses) &&
          pendingAct.effectClasses.length > 0 &&
          pendingAct.effectClasses.every(ec => ec === 'read_only'))
      );
      const authGate = await validateAndAuthorizeToolApprovalCore({
        jobId,
        runId: runIdForGate,
        expectedApprovalId,
        body,
        pendingAction: pendingAct,
        pendingArgs: pausedState?.pendingCall?.fc?.args || pendingAct?.args || {},
        pendingToolName: pausedState?.pendingCall?.fc?.name || pendingAct?.toolName || pendingAct?.rawToolName || '',
        pendingArgDigestSha256: String(pendingAct?.argDigestSha256 || ''),
        pendingPreviewReceipt: pendingAct?.previewReceipt || null,
        pendingExternalStateEpoch: String(pendingAct?.externalStateEpoch || ''),
        currentExternalStateEpoch,
        isReadOnlyAction,
        requiresPasskey,
        passkeyCount,
        verifyPasskey: (assertion, meta) => edge?.verifyActionApprovalPasskey?.(req, assertion, meta),
        pushToken,
        pushAuthMode,
        verifyAndConsumePushActionToken: (tok, opts) =>
          edge?.verifyAndConsumePushActionToken
            ? edge.verifyAndConsumePushActionToken(tok, opts)
            : { ok: false, reason: 'unavailable' },
        verifySameOrigin: () => verifyExpressSameOrigin(req),
        hasOriginOrReferer: Boolean(req.headers.origin || req.headers.referer),
      });

      if (!authGate.ok) {
        if (!peekedState && pausedState && expectedApprovalId && saveApprovalFn) {
          await saveApprovalFn(expectedApprovalId, pausedState).catch(() => {});
        }
        return res.status(authGate.status).json(authGate.body);
      }

      const { keys } = await resolveEffectiveGeminiKeysForWorkspace(wsId);
      if (!keys.length) {
        if (!peekedState && pausedState && expectedApprovalId && saveApprovalFn) {
          await saveApprovalFn(expectedApprovalId, pausedState).catch(() => {});
        }
        return res.status(503).json({
          ok: false,
          error: 'Server GEMINI_API_KEY is not configured to resume background job.',
        });
      }

      if (peekedState && expectedApprovalId && consumeApprovalFn) {
        const consumed = await consumeApprovalFn(expectedApprovalId);
        if (!consumed) {
          return res.status(409).json({ error: 'Pending tool approval was already resolved.' });
        }
      }

      const effectiveResolvedArgs = authGate.choiceApplied ? authGate.resolvedArgs : (body.args || authGate.resolvedArgs);
      if (effectiveResolvedArgs && typeof effectiveResolvedArgs === 'object') {
        body.args = effectiveResolvedArgs;
      }

      const resumed = await (jobStore.resumeJobFromPauseAsync
        ? jobStore.resumeJobFromPauseAsync(jobId)
        : jobStore.resumeJobFromPause(jobId));
      const finalPaused = pausedState || (resumed?.pausedLoopState ? { ...resumed.pausedLoopState, workspaceId: wsId } : null);
      if (!finalPaused) {
        return res.status(409).json({
          ok: false,
          error: 'Paused job state expired or could not be restored.',
        });
      }
      const runId = `run-${jobId}`.slice(0, 64);
      const runStore = getServerRunStore();
      if (runStore) {
        await runStore.updateRunStateAsync?.(runId, 'running', { pendingToolAction: null }).catch(() => {});
      }

      const approved = Boolean(body.approved);
      edge?.broadcastEvent?.(buildApprovalResolvedEvent({
        jobId,
        approvalId: expectedApprovalId,
        threadId: String(pausedState?.threadId || ''),
        approved,
        status: 'running',
      }));

      const resolvedEvt = {
        type: 'approval_resolved',
        jobId,
        approvalId: expectedApprovalId,
        approved,
        status: 'running',
      };
      if (getCoordinator()?.publish) {
        void getCoordinator().publish('edge:broadcast', resolvedEvt).catch(() => {});
      }

      const resumePack = await resolveActiveDomainPackAsync(finalPaused?.domainPackId || '', wsId);
      const workspaceTokens = await resolveMergedWorkspaceTokens(req, resumePack, null, wsId);
      let ifcEndorsement = null;
      let ifcDeclassification = null;
      if (approved && (requiresEndorsement || requiresDeclassification)) {
        const broker = typeof getCredentialBroker === 'function' ? getCredentialBroker() : null;
        const targetTool = String(
          finalPaused?.pendingCall?.fc?.name || pendingAct?.toolName || pendingAct?.rawToolName || ''
        );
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
            authorizedBy: pushToken ? 'push_hitl' : 'passkey_hitl',
            approvalId: expectedApprovalId,
            jobId,
            runId,
            reason: pendingAct?.endorsementReason || `Endorsed flow for ${targetTool}`,
          };
          if (broker?.isReady?.() && typeof broker.endorseIfcFlow === 'function') {
            const brokerRes = await broker.endorseIfcFlow(basePayload).catch(() => null);
            ifcEndorsement = brokerRes?.endorsement || buildIfcEndorsementRecord(basePayload);
          } else {
            ifcEndorsement = buildIfcEndorsementRecord(basePayload);
          }
          if (refArtifacts[0] && runStore?.updateArtifactIfcLabelAsync) {
            await runStore.updateArtifactIfcLabelAsync(refArtifacts[0], {
              integrity: ifcEndorsement.toIntegrity,
              ifcMetaPatch: { endorsementId: ifcEndorsement.endorsementId },
            }).catch(() => {});
          }
        }
        if (requiresDeclassification) {
          const argSummaryText = JSON.stringify(finalPaused?.pendingCall?.fc?.args || pendingAct?.args || {}).slice(0, 2400);
          const baseDecl = {
            sourceArtifactId: refArtifacts[0] || '',
            sourceDigestSha256: refDigests[0] || '',
            fromConfidentiality: inputLbl.confidentiality || 'private_workspace',
            toConfidentiality: sinkPol.maxConfidentiality || 'external_connector',
            preservedIntegrity: inputLbl.integrity || 'trusted_internal',
            toolName: targetTool,
            argDigestSha256: argDigest,
            scope: 'flow_or_summary',
            authorizedBy: pushToken ? 'push_hitl' : 'passkey_hitl',
            approvalId: expectedApprovalId,
            jobId,
            runId,
            reason: pendingAct?.declassificationReason || `Declassified flow for ${targetTool}`,
          };
          if (broker?.isReady?.() && typeof broker.declassifyIfcSummary === 'function') {
            const declRes = await broker.declassifyIfcSummary({ ...baseDecl, text: argSummaryText }).catch(() => null);
            if (declRes?.ok && declRes.declassification) {
              ifcDeclassification = declRes.declassification;
            }
          }
          if (!ifcDeclassification) {
            ifcDeclassification = buildIfcDeclassificationRecord(baseDecl);
          }
        }
        if (finalPaused) {
          let nextIfc = normalizeRunIfcState(finalPaused.ifcState);
          if (ifcEndorsement) nextIfc = addIfcEndorsementToState(nextIfc, ifcEndorsement);
          if (ifcDeclassification) nextIfc = addIfcDeclassificationToState(nextIfc, ifcDeclassification);
          finalPaused.ifcState = nextIfc;
        }
      }
      const libosArtKey = String(
        pendingAct?.libosArtifactKey ||
        pendingAct?.libosAdmission?.provenance?.artifactKey ||
        ''
      ).trim();
      if (approved && libosArtKey) {
        const endBy = actorUserId || (pushToken ? 'push_hitl' : 'passkey_hitl');
        const endId = ifcEndorsement?.endorsementId || expectedApprovalId;
        try {
          getServerSandbox?.()?.endorseWorkspaceArtifact?.(wsId, libosArtKey, {
            endorsementId: endId,
            endorsedBy: endBy,
          });
        } catch (_err) { logSwallowed('server-orchestrator:L1260', _err); }
        try {
          runStore?.endorseArtifactProvenance?.(wsId, libosArtKey, {
            endorsementId: endId,
            endorsedBy: endBy,
          });
        } catch (_err) { logSwallowed('server-orchestrator:L1266', _err); }
      }
      let widenedProgentPolicy = null;
      if (approved && requiresProgentReauth) {
        const targetTool = String(
          finalPaused?.pendingCall?.fc?.name || pendingAct?.toolName || pendingAct?.rawToolName || ''
        );
        const targetArgs =
          body.args && typeof body.args === 'object' && !Array.isArray(body.args)
            ? body.args
            : (finalPaused?.pendingCall?.fc?.args || pendingAct?.args || {});
        const widenPayload = {
          toolName: targetTool,
          args: targetArgs,
          violationKind: String(pendingAct?.progentViolation || ''),
          authorization: {
            approvalId: expectedApprovalId,
            authorizedBy: pushToken ? 'push_hitl' : 'passkey_hitl',
          },
          reason: `Passkey re-authorization for ${targetTool}`,
          argDigestSha256: String(pendingAct?.argDigestSha256 || ''),
          round: Number(finalPaused?.round || 0),
        };
        const widenRes = runStore?.widenRunProgentPolicyWithAuthAsync
          ? await runStore.widenRunProgentPolicyWithAuthAsync(runId, widenPayload).catch(() => null)
          : (runStore?.widenRunProgentPolicyWithAuth
              ? runStore.widenRunProgentPolicyWithAuth(runId, widenPayload)
              : null);
        if (widenRes?.ok && widenRes.policy) {
          widenedProgentPolicy = widenRes.policy;
          if (finalPaused) {
            finalPaused.progentPolicy = widenRes.policy;
          }
          const proxy = typeof getEgressProxy === 'function' ? getEgressProxy() : null;
          if (Array.isArray(widenRes.policy.allowedDomains)) {
            proxy?.widenRunAllowedDomains?.(runId, widenRes.policy.allowedDomains);
          }
        }
      }

      if (finalPaused && keys.length) {
        void executeJobAsync({
          jobId,
          runId,
          wsId,
          actorUserId,
          payload: { threadId: finalPaused.threadId || '', progentPolicy: widenedProgentPolicy || finalPaused.progentPolicy || null },
          keys,
          workspaceTokens,
          isResuming: true,
          pausedState: finalPaused,
          decision: {
            approved,
            approvalId: expectedApprovalId,
            ifcEndorsement,
            ifcDeclassification,
            progentAuthorized: Boolean(approved && requiresProgentReauth),
            progentPolicy: widenedProgentPolicy || finalPaused.progentPolicy || null,
            racReanchor: Boolean(approved && (body.racReanchor === true || pendingAct?.racReanchor === true)),
            credentialAuthorized: Boolean(isCredentialPause && approved),
            entryId: String(body.entryId || body.args?.entryId || finalPaused?.pendingCall?.fc?.args?.entryId || ''),
            args: effectiveResolvedArgs,
            sandboxResult: body.sandboxResult,
            choiceApplied: Boolean(authGate.choiceApplied),
            selectedChoice: authGate.selectedChoice || null,
            reverseCheckpointResolved: Boolean(authGate.isReverseCheckpoint || pendingAct?.kind === 'mcp_reverse_checkpoint'),
            formAction: authGate.formAction || (approved ? 'accept' : 'decline'),
            formContent: authGate.formContent ?? (body.formContent && typeof body.formContent === 'object' ? body.formContent : null),
            previewReceipt: authGate.committedPreviewReceipt || pendingAct?.previewReceipt || null,
            commitDigestSha256: authGate.committedDigestSha256 || String(body.commitDigestSha256 || pendingAct?.previewReceipt?.commitDigestSha256 || ''),
            confirmEditedArgs: Boolean(body.confirmEditedArgs === true),
          },
        });
      }

      return res.json({
        ok: true,
        jobId,
        runId,
        approvalId: expectedApprovalId,
        approved,
        status: 'running',
        ...(authGate.choiceApplied ? { choiceApplied: true, selectedChoice: authGate.selectedChoice } : {}),
        ...(widenedProgentPolicy ? { progentPolicy: widenedProgentPolicy } : {}),
      });
    });

    app.post('/api/project/jobs/:jobId/resume', async (req, res) => {
      const tenant = await resolveExpressTenantAuth(req, { minRole: 'member' });
      if (!tenant.ok) return res.status(tenant.status).json({ error: tenant.error });
      const originCheck = verifyExpressSameOrigin(req);
      if (!originCheck.ok) return res.status(403).json({ error: 'Cross-site resume rejected.' });
      const jobId = normalizeBackgroundJobId(req.params.jobId);
      if (!jobId) return res.status(400).json({ error: 'Invalid jobId' });
      const jobStore = getServerJobStore();
      const job = await (jobStore.getJobAsync ? jobStore.getJobAsync(jobId) : jobStore.getJob(jobId));
      if (!job) return res.status(404).json({ error: 'Background job not found' });
      if (sanitizeTenantId(job.workspaceId, DEFAULT_PERSONAL_WORKSPACE_ID) !== tenant.workspaceId) {
        return res.status(403).json({ error: 'Background job belongs to another workspace.' });
      }
      const { keys } = await resolveEffectiveGeminiKeysForWorkspace(tenant.workspaceId);
      const pack = await resolveRequestDomainPackAsync(req, req.body || {}, tenant.workspaceId);
      const workspaceTokens = await resolveMergedWorkspaceTokens(req, pack, null, tenant.workspaceId);
      const out = await launchResumedBackgroundJob(jobId, {
        appendUserPrompt: String(req.body?.appendUserPrompt || req.body?.prompt || ''),
        workspaceTokens,
        keys,
      });
      if (!out.ok) return res.status(out.status || 400).json({ error: out.error || 'Unable to resume job' });
      return res.json({ ok: true, ...out.job });
    });

    app.post('/api/project/jobs/:jobId/cancel', async (req, res) => {
      const tenant = await resolveExpressTenantAuth(req, { minRole: 'member' });
      if (!tenant.ok) return res.status(tenant.status).json({ error: tenant.error });
      const originCheck = verifyExpressSameOrigin(req);
      if (!originCheck.ok) return res.status(403).json({ error: 'Cross-site cancel rejected.' });
      const jobId = normalizeBackgroundJobId(req.params.jobId);
      if (!jobId) return res.status(400).json({ error: 'Invalid jobId' });
      const jobStore = getServerJobStore();
      const existing = await (jobStore.getJobAsync ? jobStore.getJobAsync(jobId) : jobStore.getJob(jobId));
      if (!existing) return res.status(404).json({ error: 'Background job not found' });
      if (sanitizeTenantId(existing.workspaceId, DEFAULT_PERSONAL_WORKSPACE_ID) !== tenant.workspaceId) {
        return res.status(403).json({ error: 'Background job belongs to another workspace.' });
      }
      const cancelled = await (jobStore.cancelJobAsync
        ? jobStore.cancelJobAsync(jobId)
        : jobStore.cancelJob(jobId));
      const remoteInteractionId = existing.interactionId || existing.checkpoint?.interactionId || '';
      if (remoteInteractionId) {
        void cancelRemoteInteractionBestEffort(remoteInteractionId, tenant.workspaceId);
      }
      const runStore = getServerRunStore();
      const runId = `run-${jobId}`.slice(0, 64);
      if (runStore && isValidAgentRunId(runId)) {
        await (runStore.cancelRunAsync ? runStore.cancelRunAsync(runId) : runStore.cancelRun(runId)).catch(() => {});
      }
      getLocalEdge()?.broadcastEvent?.({ type: 'job_cancelled', jobId, workspaceId: tenant.workspaceId });
      void drainQueuedRuns().catch(() => {});
      return res.json({ ok: true, ...(cancelled || {}) });
    });

    // 2. Durable Agent Runs API (/api/runs*)
    app.get('/api/runs', async (req, res) => {
      const tenant = await resolveExpressTenantAuth(req, { minRole: 'viewer' });
      if (!tenant.ok) return res.status(tenant.status).json({ error: tenant.error });
      const runStore = getServerRunStore();
      const limit = Number(req.query.limit || 24) || 24;
      const status = String(req.query.status || '').trim();
      const runs = await (runStore.listRunsAsync
        ? runStore.listRunsAsync({ limit, status, workspaceId: tenant.workspaceId })
        : runStore.listRuns({ limit, status, workspaceId: tenant.workspaceId }));
      return res.json({ ok: true, workspaceId: tenant.workspaceId, runs });
    });

    app.get('/api/runs/phone-off-digest', async (req, res) => {
      const tenant = await resolveExpressTenantAuth(req, { minRole: 'viewer' });
      if (!tenant.ok) return res.status(tenant.status).json({ error: tenant.error });
      const digest = await buildWorkspacePhoneOffDigest(tenant.workspaceId, req.query.since);
      return res.json({ workspaceId: tenant.workspaceId, ...digest });
    });

    app.post('/api/runs/wake-recovery', async (req, res) => {
      const tenant = await resolveExpressTenantAuth(req, { minRole: 'member' });
      if (!tenant.ok) return res.status(tenant.status).json({ error: tenant.error });
      const originCheck = verifyExpressSameOrigin(req);
      if (!originCheck.ok) return res.status(403).json({ error: 'Cross-site wake recovery rejected.' });
      const recovery = await reapStaleAndRecoverOnBoot();
      const digest = await buildWorkspacePhoneOffDigest(tenant.workspaceId, req.body?.since || req.query.since);
      return res.json({ workspaceId: tenant.workspaceId, recovery, ...digest });
    });

    app.get('/api/runs/:runId', async (req, res) => {
      const tenant = await resolveExpressTenantAuth(req, { minRole: 'viewer' });
      if (!tenant.ok) return res.status(tenant.status).json({ error: tenant.error });
      const runId = String(req.params.runId || '').trim();
      if (!isValidAgentRunId(runId)) return res.status(400).json({ error: 'Invalid runId' });
      const runStore = getServerRunStore();
      const run = await (runStore.getRunAsync ? runStore.getRunAsync(runId) : runStore.getRun(runId));
      if (!run) return res.status(404).json({ error: 'Run not found' });
      if (sanitizeTenantId(run.workspaceId, DEFAULT_PERSONAL_WORKSPACE_ID) !== tenant.workspaceId) {
        return res.status(403).json({ error: 'Run belongs to another workspace.' });
      }
      return res.json({ ok: true, run });
    });

    app.get('/api/runs/:runId/events', async (req, res) => {
      const tenant = await resolveExpressTenantAuth(req, { minRole: 'viewer' });
      if (!tenant.ok) return res.status(tenant.status).json({ error: tenant.error });
      const runId = String(req.params.runId || '').trim();
      if (!isValidAgentRunId(runId)) return res.status(400).json({ error: 'Invalid runId' });
      const runStore = getServerRunStore();
      const run = await (runStore.getRunAsync ? runStore.getRunAsync(runId) : runStore.getRun(runId));
      if (!run) return res.status(404).json({ error: 'Run not found' });
      if (sanitizeTenantId(run.workspaceId, DEFAULT_PERSONAL_WORKSPACE_ID) !== tenant.workspaceId) {
        return res.status(403).json({ error: 'Run belongs to another workspace.' });
      }
      const afterSeq = Number(req.query.afterSeq || 0) || 0;
      const limit = Number(req.query.limit || 200) || 200;
      const evts = await (runStore.getRunEventsAsync
        ? runStore.getRunEventsAsync(runId, { afterSeq, limit })
        : runStore.getRunEvents(runId, { afterSeq, limit }));
      return res.json({ ok: true, runId, ...evts });
    });

    app.get('/api/runs/:runId/stream', async (req, res) => {
      const tenant = await resolveExpressTenantAuth(req, { minRole: 'viewer' });
      if (!tenant.ok) return res.status(tenant.status).json({ error: tenant.error });
      const runId = String(req.params.runId || '').trim();
      if (!isValidAgentRunId(runId)) return res.status(400).json({ error: 'Invalid runId' });
      const runStore = getServerRunStore();
      const run = await (runStore.getRunAsync ? runStore.getRunAsync(runId) : runStore.getRun(runId));
      if (!run) return res.status(404).json({ error: 'Run not found' });
      if (sanitizeTenantId(run.workspaceId, DEFAULT_PERSONAL_WORKSPACE_ID) !== tenant.workspaceId) {
        return res.status(403).json({ error: 'Run belongs to another workspace.' });
      }

      res.setHeader('Content-Type', 'text/event-stream; charset=utf-8');
      res.setHeader('Cache-Control', 'no-cache, no-transform');
      res.setHeader('Connection', 'keep-alive');
      res.flushHeaders?.();

      const afterSeq = Number(req.query.afterSeq ?? req.get('Last-Event-ID') ?? 0) || 0;
      const replay = await (runStore.getRunEventsAsync
        ? runStore.getRunEventsAsync(runId, { afterSeq, limit: 500 })
        : runStore.getRunEvents(runId, { afterSeq, limit: 500 }));
      let lastSentSeq = afterSeq;
      for (const evt of replay.events || []) {
        res.write(`id: ${evt.seq}\ndata: ${JSON.stringify(evt)}\n\n`);
        lastSentSeq = Math.max(lastSentSeq, Number(evt.seq || 0));
      }

      if (isTerminalRunState(run.status)) {
        res.write(`data: ${JSON.stringify({ type: RUN_EVENT_TYPES.SETTLED, status: run.status, run })}\n\n`);
        res.end();
        return;
      }

      const unsub = runStore.subscribe(runId, evt => {
        if (!evt || res.writableEnded) return;
        const seq = Number(evt.eventSeq ?? evt.seq ?? 0);
        if (seq > 0 && seq <= lastSentSeq) return;
        if (seq > 0) lastSentSeq = seq;
        res.write(`${seq ? `id: ${seq}\n` : ''}data: ${JSON.stringify(evt)}\n\n`);
        if (evt.type === RUN_EVENT_TYPES.SETTLED || isTerminalRunState(evt.status)) {
          unsub();
          if (!res.writableEnded) res.end();
        }
      });

      const keepalive = setInterval(() => {
        if (!res.writableEnded) {
          try { res.write(': keepalive\n\n'); } catch (_err) { logSwallowed('server-orchestrator:L1510', _err); }
        }
      }, 4000);
      res.on('close', () => {
        clearInterval(keepalive);
        unsub();
      });
    });

    app.post('/api/runs/:runId/cancel', async (req, res) => {
      const tenant = await resolveExpressTenantAuth(req, { minRole: 'member' });
      if (!tenant.ok) return res.status(tenant.status).json({ error: tenant.error });
      const runId = String(req.params.runId || '').trim();
      if (!isValidAgentRunId(runId)) return res.status(400).json({ error: 'Invalid runId' });
      const runStore = getServerRunStore();
      const existing = await (runStore.getRunAsync ? runStore.getRunAsync(runId) : runStore.getRun(runId));
      if (!existing) return res.status(404).json({ error: 'Run not found' });
      if (sanitizeTenantId(existing.workspaceId, DEFAULT_PERSONAL_WORKSPACE_ID) !== tenant.workspaceId) {
        return res.status(403).json({ error: 'Run belongs to another workspace.' });
      }
      const cancelled = await (runStore.cancelRunAsync ? runStore.cancelRunAsync(runId) : runStore.cancelRun(runId));
      const jobStore = getServerJobStore();
      const linkedJob = existing.jobId
        ? await (jobStore?.getJobAsync ? jobStore.getJobAsync(existing.jobId) : Promise.resolve(jobStore?.getJob?.(existing.jobId))).catch(() => null)
        : null;
      const remoteInteractionId = existing.checkpoint?.interactionId || linkedJob?.interactionId || linkedJob?.checkpoint?.interactionId || '';
      if (remoteInteractionId) {
        void cancelRemoteInteractionBestEffort(remoteInteractionId, tenant.workspaceId);
      }
      if (existing.jobId) {
        await (jobStore?.cancelJobAsync ? jobStore.cancelJobAsync(existing.jobId) : Promise.resolve(jobStore?.cancelJob?.(existing.jobId))).catch(() => {});
      }
      void drainQueuedRuns().catch(() => {});
      return res.json({ ok: true, run: cancelled });
    });

    app.get('/api/runs/:runId/artifacts', async (req, res) => {
      const tenant = await resolveExpressTenantAuth(req, { minRole: 'viewer' });
      if (!tenant.ok) return res.status(tenant.status).json({ error: tenant.error });
      const runId = String(req.params.runId || '').trim();
      if (!isValidAgentRunId(runId)) return res.status(400).json({ error: 'Invalid runId' });
      const runStore = getServerRunStore();
      const run = await (runStore.getRunAsync ? runStore.getRunAsync(runId) : runStore.getRun(runId));
      if (!run) return res.status(404).json({ error: 'Run not found' });
      if (sanitizeTenantId(run.workspaceId, DEFAULT_PERSONAL_WORKSPACE_ID) !== tenant.workspaceId) {
        return res.status(403).json({ error: 'Run belongs to another workspace.' });
      }
      const artifacts = await (runStore.listArtifactsAsync ? runStore.listArtifactsAsync(runId) : runStore.listArtifacts(runId));
      return res.json({ ok: true, runId, artifacts });
    });

    app.get('/api/runs/:runId/artifacts/:artifactId', async (req, res) => {
      const tenant = await resolveExpressTenantAuth(req, { minRole: 'viewer' });
      if (!tenant.ok) return res.status(tenant.status).json({ error: tenant.error });
      const runId = String(req.params.runId || '').trim();
      const artifactId = String(req.params.artifactId || '').trim();
      if (!isValidAgentRunId(runId) || !isValidRunArtifactId(artifactId)) {
        return res.status(400).json({ error: 'Invalid runId or artifactId' });
      }
      const runStore = getServerRunStore();
      const run = await (runStore.getRunAsync ? runStore.getRunAsync(runId) : runStore.getRun(runId));
      if (!run) return res.status(404).json({ error: 'Run not found' });
      if (sanitizeTenantId(run.workspaceId, DEFAULT_PERSONAL_WORKSPACE_ID) !== tenant.workspaceId) {
        return res.status(403).json({ error: 'Run belongs to another workspace.' });
      }
      const art = await (runStore.getArtifactAsync
        ? runStore.getArtifactAsync(artifactId, {
            runId,
            offsetChars: Number(req.query.offsetChars || 0) || 0,
            maxChars: Number(req.query.maxChars || 12_000) || 12_000,
          })
        : runStore.getArtifact(artifactId, {
            runId,
            offsetChars: Number(req.query.offsetChars || 0) || 0,
            maxChars: Number(req.query.maxChars || 12_000) || 12_000,
          }));
      return res.status(art?.ok ? 200 : 404).json(art);
    });

    app.get('/api/runs/:runId/policy', async (req, res) => {
      const tenant = await resolveExpressTenantAuth(req, { minRole: 'viewer' });
      if (!tenant.ok) return res.status(tenant.status).json({ error: tenant.error });
      const runId = String(req.params.runId || '').trim();
      if (!isValidAgentRunId(runId)) return res.status(400).json({ error: 'Invalid runId' });
      const runStore = getServerRunStore();
      const run = await (runStore.getRunAsync ? runStore.getRunAsync(runId) : runStore.getRun(runId));
      if (!run) return res.status(404).json({ error: 'Run not found' });
      if (sanitizeTenantId(run.workspaceId, DEFAULT_PERSONAL_WORKSPACE_ID) !== tenant.workspaceId) {
        return res.status(403).json({ error: 'Run belongs to another workspace.' });
      }
      return res.json({
        ok: true,
        runId,
        policy: run.progentPolicy || normalizeProgentPolicy({ runId }, runId),
      });
    });

    app.post('/api/runs/:runId/policy/narrow', async (req, res) => {
      const tenant = await resolveExpressTenantAuth(req, { minRole: 'member' });
      if (!tenant.ok) return res.status(tenant.status).json({ error: tenant.error });
      const originCheck = verifyExpressSameOrigin(req);
      if (!originCheck.ok) return res.status(403).json({ error: 'Cross-site policy mutation rejected.' });
      const runId = String(req.params.runId || '').trim();
      if (!isValidAgentRunId(runId)) return res.status(400).json({ error: 'Invalid runId' });
      const runStore = getServerRunStore();
      const existing = await (runStore.getRunAsync ? runStore.getRunAsync(runId) : runStore.getRun(runId));
      if (!existing) return res.status(404).json({ error: 'Run not found' });
      if (sanitizeTenantId(existing.workspaceId, DEFAULT_PERSONAL_WORKSPACE_ID) !== tenant.workspaceId) {
        return res.status(403).json({ error: 'Run belongs to another workspace.' });
      }
      const body = req.body && typeof req.body === 'object' ? req.body : {};
      if (body.widen === true || body.approveWiden === true || body.allowWiden === true) {
        return res.status(409).json({
          ok: false,
          widenedAttempted: true,
          error: 'Progent policies can only be monotonically narrowed via /policy/narrow. Widening requires Passkey re-authorization.',
        });
      }
      const delta = body.delta && typeof body.delta === 'object' ? body.delta : body;
      const reason = String(body.reason || 'HTTP API monotonic confinement').slice(0, 220);
      const out = await (runStore.narrowRunProgentPolicyAsync
        ? runStore.narrowRunProgentPolicyAsync(runId, delta, {
            actor: tenant.userId || 'user_api',
            reason,
            round: existing.currentRound || 0,
          })
        : runStore.narrowRunProgentPolicy(runId, delta, {
            actor: tenant.userId || 'user_api',
            reason,
            round: existing.currentRound || 0,
          }));
      if (!out?.ok) {
        return res.status(out?.widenedAttempted ? 409 : 400).json({
          ok: false,
          widenedAttempted: Boolean(out?.widenedAttempted),
          rejectedWidenings: out?.rejectedWidenings || [],
          error: out?.error || 'Unable to narrow Progent policy.',
          policy: out?.policy || existing.progentPolicy || null,
        });
      }
      const proxy = typeof getEgressProxy === 'function' ? getEgressProxy() : null;
      if (Array.isArray(out.policy?.allowedDomains)) {
        proxy?.narrowRunAllowedDomains?.(runId, out.policy.allowedDomains);
      }
      return res.json({
        ok: true,
        runId,
        policy: out.policy,
        run: out.run,
      });
    });

    app.get('/api/runs/:runId/evidence', async (req, res) => {
      const tenant = await resolveExpressTenantAuth(req, { minRole: 'viewer' });
      if (!tenant.ok) return res.status(tenant.status).json({ error: tenant.error });
      const runId = String(req.params.runId || '').trim();
      if (!isValidAgentRunId(runId)) return res.status(400).json({ error: 'Invalid runId' });
      const runStore = getServerRunStore();
      const evidence = await (runStore.getRunEvidenceChainAsync
        ? runStore.getRunEvidenceChainAsync(runId)
        : runStore.getRunEvidenceChain(runId));
      if (!evidence) return res.status(404).json({ error: 'Run not found' });
      if (sanitizeTenantId(evidence.workspaceId, DEFAULT_PERSONAL_WORKSPACE_ID) !== tenant.workspaceId) {
        return res.status(403).json({ error: 'Run belongs to another workspace.' });
      }
      return res.json(evidence);
    });

    app.get('/api/runs/:runId/context-graph', async (req, res) => {
      const tenant = await resolveExpressTenantAuth(req, { minRole: 'viewer' });
      if (!tenant.ok) return res.status(tenant.status).json({ error: tenant.error });
      const runId = String(req.params.runId || '').trim();
      if (!isValidAgentRunId(runId)) return res.status(400).json({ error: 'Invalid runId' });
      const runStore = getServerRunStore();
      const ctxGraph = await (runStore.getRunContextGraphAsync
        ? runStore.getRunContextGraphAsync(runId)
        : runStore.getRunContextGraph?.(runId));
      if (!ctxGraph) return res.status(404).json({ error: 'Run not found' });
      if (sanitizeTenantId(ctxGraph.workspaceId, DEFAULT_PERSONAL_WORKSPACE_ID) !== tenant.workspaceId) {
        return res.status(403).json({ error: 'Run belongs to another workspace.' });
      }
      return res.json(ctxGraph);
    });

    app.get('/api/runs/:runId/focus-memory', async (req, res) => {
      const tenant = await resolveExpressTenantAuth(req, { minRole: 'viewer' });
      if (!tenant.ok) return res.status(tenant.status).json({ error: tenant.error });
      const runId = String(req.params.runId || '').trim();
      if (!isValidAgentRunId(runId)) return res.status(400).json({ error: 'Invalid runId' });
      const runStore = getServerRunStore();
      const focusMem = await (runStore.getRunFocusMemoryAsync
        ? runStore.getRunFocusMemoryAsync(runId)
        : runStore.getRunFocusMemory?.(runId));
      if (!focusMem) return res.status(404).json({ error: 'Run not found' });
      if (sanitizeTenantId(focusMem.workspaceId, DEFAULT_PERSONAL_WORKSPACE_ID) !== tenant.workspaceId) {
        return res.status(403).json({ error: 'Run belongs to another workspace.' });
      }
      return res.json(focusMem);
    });

    app.get('/api/runs/:runId/dtoc-placeholders', async (req, res) => {
      const tenant = await resolveExpressTenantAuth(req, { minRole: 'viewer' });
      if (!tenant.ok) return res.status(tenant.status).json({ error: tenant.error });
      const runId = String(req.params.runId || '').trim();
      if (!isValidAgentRunId(runId)) return res.status(400).json({ error: 'Invalid runId' });
      const runStore = getServerRunStore();
      const dtocData = await (runStore.getRunDtocPlaceholdersAsync
        ? runStore.getRunDtocPlaceholdersAsync(runId)
        : runStore.getRunDtocPlaceholders?.(runId));
      if (!dtocData) return res.status(404).json({ error: 'Run not found' });
      if (sanitizeTenantId(dtocData.workspaceId, DEFAULT_PERSONAL_WORKSPACE_ID) !== tenant.workspaceId) {
        return res.status(403).json({ error: 'Run belongs to another workspace.' });
      }
      return res.json(dtocData);
    });

    app.get('/api/runs/:runId/context-pilot', async (req, res) => {
      const tenant = await resolveExpressTenantAuth(req, { minRole: 'viewer' });
      if (!tenant.ok) return res.status(tenant.status).json({ error: tenant.error });
      const runId = String(req.params.runId || '').trim();
      if (!isValidAgentRunId(runId)) return res.status(400).json({ error: 'Invalid runId' });
      const runStore = getServerRunStore();
      const cpData = await (runStore.getRunContextPilotAsync
        ? runStore.getRunContextPilotAsync(runId)
        : runStore.getRunContextPilot?.(runId));
      if (!cpData) return res.status(404).json({ error: 'Run not found' });
      if (sanitizeTenantId(cpData.workspaceId, DEFAULT_PERSONAL_WORKSPACE_ID) !== tenant.workspaceId) {
        return res.status(403).json({ error: 'Run belongs to another workspace.' });
      }
      return res.json(cpData);
    });

    app.get('/api/runs/:runId/rac-lineage', async (req, res) => {
      const tenant = await resolveExpressTenantAuth(req, { minRole: 'viewer' });
      if (!tenant.ok) return res.status(tenant.status).json({ error: tenant.error });
      const runId = String(req.params.runId || '').trim();
      if (!isValidAgentRunId(runId)) return res.status(400).json({ error: 'Invalid runId' });
      const runStore = getServerRunStore();
      const racData = await (runStore.getRunRacLineageAsync
        ? runStore.getRunRacLineageAsync(runId)
        : runStore.getRunRacLineage?.(runId));
      if (!racData) return res.status(404).json({ error: 'Run not found' });
      if (sanitizeTenantId(racData.workspaceId, DEFAULT_PERSONAL_WORKSPACE_ID) !== tenant.workspaceId) {
        return res.status(403).json({ error: 'Run belongs to another workspace.' });
      }
      return res.json(racData);
    });
  };

  return {
    mountOrchestrationRoutes,
    startBackgroundJob,
    launchResumedBackgroundJob,
    reapStaleAndRecoverOnBoot,
    checkpointAndDrainForShutdown,
    startReaper,
    stopReaper,
  };
}
