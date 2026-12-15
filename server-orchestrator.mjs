/**
 * server-orchestrator.mjs
 *
 * Decoupled background run/job orchestration engine with a single unified
 * lifecycle adapter synchronizing authoritative `serverRunStore` transitions
 * onto `serverJobStore`, reactive queue draining, and REST/SSE run routes.
 */

import { isValidBackgroundJobId } from './server-jobs.mjs';
import { isValidAgentRunId, isValidRunArtifactId } from './server-runs.mjs';
import { sanitizeTenantId, DEFAULT_PERSONAL_WORKSPACE_ID, DEFAULT_OWNER_USER_ID } from './web/lib/tenancy-core.mjs';
import {
  DEFAULT_MAX_CONCURRENT_RUNS,
  DEFAULT_MAX_RUN_STEPS,
  DEFAULT_RUN_SLICE_ROUNDS,
  isTerminalRunState,
} from './web/lib/run-state-core.mjs';
import { validateAndAuthorizeToolApprovalCore } from './web/lib/agent-runtime-core.mjs';
import { hydrateCheckpointLoopContents } from './web/lib/agent-loop-core.mjs';
import { appendRopeItem, computeRopeStats, exportRopeDelta } from './web/lib/hashrope-core.mjs';
import { createTransientSequence } from './web/lib/transient-seq-core.mjs';
import { extractGraphUpdatesFromChatTurn } from './web/lib/knowledge-graph-core.mjs';

export function pendingActionLabel(job) {
  const toolName = String(job?.pendingToolAction?.name || job?.pendingToolAction?.rawToolName || '').trim();
  return toolName ? toolName.replace(/^ws_|^mcp__[^_]+__/i, '').replace(/_/g, ' ') : '';
}

/**
 * Single authoritative lifecycle adapter bridging `serverRunStore` (durable source
 * of truth) and `serverJobStore` (HTTP polling projection) so start, resume, and
 * approval resolution never duplicate dual-store synchronization code.
 */
export function createUnifiedRunLifecycle({
  jobId,
  runId,
  hasDurableRun = true,
  workspaceId = DEFAULT_PERSONAL_WORKSPACE_ID,
  actorUserId = DEFAULT_OWNER_USER_ID,
  threadId = '',
  threadTitle = 'Background Worker',
  kind = 'chat',
  routineId = '',
  topicScope = '',
  requestedPrimaryModel = '',
  promptText = '',
  contents = [],
  initialText = '',
  initialTools = [],
  initialRound = 0,
  initialCompactionSummary = '',
  serverJobStore = null,
  serverRunStore = null,
  wsCtx = null,
  onSettled = null,
} = {}) {
  const cleanWs = sanitizeTenantId(workspaceId, DEFAULT_PERSONAL_WORKSPACE_ID);
  const cleanActor = String(actorUserId || DEFAULT_OWNER_USER_ID);
  let paused = false;
  let gatheredText = String(initialText || '');
  const toolsSeq = createTransientSequence(Array.isArray(initialTools) ? initialTools : []);
  let currentRound = Number(initialRound || 0);
  let latestCompactionSummary = String(initialCompactionSummary || '');

  const runSync = fn => {
    if (!hasDurableRun || !serverRunStore) return;
    fn(serverRunStore);
  };

  const fail = (errorMsg, { appendErrorStep = false } = {}) => {
    const msg = String(errorMsg || 'Background execution failed');
    const frozenTools = toolsSeq.freeze().toArray();
    serverJobStore?.failJob?.(jobId, msg);
    runSync(runs => {
      if (appendErrorStep) {
        runs.appendStep(runId, {
          round: currentRound,
          kind: 'error',
          toolName: 'run',
          status: 'failed',
          summary: msg.slice(0, 240),
        });
      }
      runs.updateRunState(runId, 'failed', {
        error: msg,
        text: gatheredText,
        toolCalls: frozenTools,
      });
    });
    if (onSettled) {
      onSettled({ fullText: gatheredText, toolCalls: frozenTools, error: msg });
    } else {
      wsCtx?.addNotification?.({
        kind: 'worker_error',
        threadId,
        title: `Failed · ${threadTitle}`,
        body: msg.slice(0, 140),
      });
    }
  };

  const cancel = () => {
    serverJobStore?.cancelJob?.(jobId);
    runSync(runs => runs.cancelRun(runId));
  };

  const complete = (meta = null, { finalCompactionSummary = '', finalStepSummary = '', isApprovalResume = false } = {}) => {
    const resolvedCompaction = String(finalCompactionSummary || latestCompactionSummary || '');
    const frozenTools = toolsSeq.freeze().toArray();
    serverJobStore?.finishJob?.(jobId, meta);
    runSync(runs => {
      runs.appendStep(runId, {
        round: currentRound,
        kind: 'final',
        toolName: 'synthesize',
        status: 'completed',
        summary:
          finalStepSummary ||
          (isApprovalResume
            ? 'Completed after tool approval'
            : `Completed in ${frozenTools.length} tool call${frozenTools.length === 1 ? '' : 's'}`),
      });
      runs.updateRunState(runId, 'completed', {
        modelUsed: meta?.model || requestedPrimaryModel || '',
        fallbackFrom: meta?.fallbackFrom || '',
        text: gatheredText,
        toolCalls: frozenTools,
        pendingToolAction: null,
        compactionSummary: resolvedCompaction,
      });
    });

    try {
      wsCtx?.recordQuotaUsage?.({
        kind: kind === 'synthesize' ? 'synthesize' : routineId ? 'routine' : 'chat',
        model: meta?.model || requestedPrimaryModel || '',
        tokensEst: Math.max(150, Math.round(gatheredText.length / 4)),
      });
    } catch {}

    if (gatheredText && gatheredText.trim()) {
      const deliverableTitle = isApprovalResume
        ? `${pendingActionLabel(serverJobStore?.getJob?.(jobId)) || 'Approved Task'} Deliverable`
        : threadTitle
          ? `${threadTitle} Deliverable`
          : 'Workspace Deliverable';
      wsCtx?.addOutboxItem?.({
        kind: isApprovalResume ? 'approval' : routineId ? 'routine' : kind === 'synthesize' ? 'synthesize' : 'workspace',
        title: deliverableTitle,
        summary: gatheredText.slice(0, 240).replace(/\s+/g, ' ') || 'Background task finished.',
        threadId,
        jobId,
        routineId: routineId || '',
        contentPreview: gatheredText.slice(0, 360),
        status: 'unread',
        priority: 'normal',
      });
    }

    if (!isApprovalResume && !routineId && gatheredText && gatheredText.trim() && wsCtx?.kgStore) {
      try {
        const userMsg =
          [...(Array.isArray(contents) ? contents : [])].reverse().find(m => m.role === 'user')?.parts?.[0]?.text ||
          String(promptText || '');
        const kgUp = extractGraphUpdatesFromChatTurn({
          thread: { id: threadId || jobId, title: threadTitle, topicScope: topicScope || '' },
          userText: userMsg,
          assistantText: gatheredText,
          nowMs: Date.now(),
        });
        wsCtx.kgStore.upsertGraphUpdates({ ...kgUp, nowMs: Date.now() });
      } catch {}
    }

    if (onSettled) {
      onSettled({ fullText: gatheredText, toolCalls: frozenTools, meta, error: '' });
    } else {
      wsCtx?.addNotification?.({
        kind: 'worker_ready',
        threadId,
        title: isApprovalResume ? 'Approved Action Completed' : `Ready · ${threadTitle}`,
        body: gatheredText.slice(0, 140).replace(/\s+/g, ' ') || 'Background task finished.',
      });
    }
  };

  const callbacks = {
    onMeta: meta => {
      serverJobStore?.setMeta?.(jobId, meta);
      runSync(runs => {
        runs.touchHeartbeat(runId);
        if (meta?.model) {
          runs.updateRunState(runId, 'running', {
            modelUsed: meta.model,
            fallbackFrom: meta.fallbackFrom || '',
          });
        }
      });
    },
    onChunk: chunk => {
      gatheredText += String(chunk || '');
      serverJobStore?.appendChunk?.(jobId, chunk);
      runSync(runs => runs.touchHeartbeat(runId));
    },
    onToolEvent: evt => {
      if (evt) {
        if (toolsSeq.isFrozen) toolsSeq.thaw();
        toolsSeq.push(evt);
      }
      serverJobStore?.upsertToolEvent?.(jobId, evt);
      runSync(runs => {
        if (evt && evt.status && evt.status !== 'running') {
          runs.appendStep(runId, {
            round: currentRound,
            kind: 'tool',
            toolName: evt.name,
            status: evt.status,
            summary: evt.summary || evt.name,
            durationMs: evt.durationMs || 0,
          });
        }
      });
    },
    onContextCompacted: info => {
      latestCompactionSummary = String(info?.compactionSummary || '');
    },
    onRoundCheckpoint: cp => {
      currentRound = Number(cp?.round || currentRound + 1);
      if (typeof cp?.compactionSummary === 'string') latestCompactionSummary = cp.compactionSummary;
      const toolsSnap = toolsSeq.checkpoint();
      const snapTools = toolsSnap.toArray();
      const enrichedCp = {
        ...cp,
        partialText: gatheredText,
        toolCalls: snapTools,
        compactionSummary: latestCompactionSummary,
        workspaceId: cleanWs,
        actorUserId: cleanActor,
      };
      serverJobStore?.checkpointJob?.(jobId, enrichedCp);
      runSync(runs => {
        runs.updateRunState(runId, 'running', {
          currentRound,
          text: gatheredText,
          toolCalls: snapTools,
          compactionSummary: latestCompactionSummary,
          checkpoint: enrichedCp,
        });
      });
    },
    onSourcesAppend: sources => serverJobStore?.appendSources?.(jobId, sources),
    onBrowserTakeoverPaused: takeover => {
      paused = true;
      const sessId = takeover?.session?.sessionId || '';
      const pendingAction = {
        kind: 'browser_takeover',
        sessionId: sessId,
        runId,
        jobId,
        workspaceId: cleanWs,
        url: takeover?.url || '',
        title: takeover?.title || '',
        reason: takeover?.loginWall?.reason || 'login_or_2fa_wall',
        summary: `Paused at login/2FA wall (${takeover?.url || 'portal'}). Take Control to authenticate.`,
        runtime: 'express',
      };
      const snapTools = toolsSeq.checkpoint().toArray();
      const pausedCp = takeover?.checkpoint
        ? {
            ...takeover.checkpoint,
            partialText: gatheredText,
            toolCalls: snapTools,
            workspaceId: cleanWs,
            actorUserId: cleanActor,
          }
        : null;
      serverJobStore?.pauseJobForBrowserTakeover?.(jobId, {
        pendingToolAction: pendingAction,
        checkpoint: pausedCp,
        meta: takeover?.model ? { model: takeover.model, thinkingLevel: takeover.thinkingLevel } : undefined,
      });
      runSync(runs => {
        runs.appendStep(runId, {
          round: Number(takeover?.round || currentRound),
          kind: 'browser_takeover',
          toolName: 'takeover',
          status: 'paused_browser_takeover',
          summary: pendingAction.summary,
        });
        runs.updateRunState(runId, 'paused_browser_takeover', {
          pendingToolAction: pendingAction,
          text: gatheredText,
          toolCalls: snapTools,
          compactionSummary: latestCompactionSummary,
          checkpoint: pausedCp,
        });
      });
      wsCtx?.triggerBrowserTakeoverAlert?.({
        sessionId: sessId,
        runId,
        jobId,
        threadId,
        title: threadTitle ? `Take Control · ${threadTitle}` : 'Take Control Required',
        reason: pendingAction.reason,
        summary: pendingAction.summary,
        url: takeover?.url || '',
      });
    },
    onToolApproval: ({ approval, loopState }) => {
      paused = true;
      const snapTools = toolsSeq.checkpoint().toArray();
      const pendingAction = {
        ...approval.pendingToolAction,
        jobId,
        runId,
        workspaceId: cleanWs,
        runtime: 'express',
      };
      const enrichedLoopState = {
        ...(loopState || {}),
        workspaceId: cleanWs,
        actorUserId: cleanActor,
        partialText: gatheredText,
        toolCalls: snapTools,
        compactionSummary: loopState?.compactionSummary || latestCompactionSummary,
      };
      serverJobStore?.pauseJobForApproval?.(jobId, {
        pendingToolAction: pendingAction,
        pausedLoopState: enrichedLoopState,
      });
      runSync(runs => {
        runs.appendStep(runId, {
          round: loopState?.round || currentRound,
          kind: 'approval',
          toolName: pendingAction.rawToolName || pendingAction.toolName || 'approval',
          status: 'paused_approval',
          summary: pendingAction.summary || approval?.question || 'Paused for human approval',
        });
        runs.updateRunState(runId, 'paused_approval', {
          pendingToolAction: pendingAction,
          text: gatheredText,
          toolCalls: snapTools,
          compactionSummary: enrichedLoopState.compactionSummary || '',
          checkpoint: enrichedLoopState,
        });
      });
      wsCtx?.addNotification?.({
        kind: 'worker_waiting',
        threadId,
        title: threadTitle ? `Approval Needed · ${threadTitle}` : 'Approval Needed',
        body: approval?.question || pendingAction.summary || 'Review pending write action.',
        extraPush: {
          jobId,
          approvalId: pendingAction.approvalId || '',
          runId,
          workspaceId: cleanWs,
          toolName: pendingAction.rawToolName || pendingAction.toolName || '',
          summary: pendingAction.summary || approval?.question || '',
          pendingToolAction: pendingAction,
          approval,
          resolveUrl: `/api/project/jobs/${encodeURIComponent(jobId)}/resolve-tool`,
        },
      });
    },
  };

  return {
    callbacks,
    fail,
    cancel,
    complete,
    isPaused: () => paused,
    getGatheredText: () => gatheredText,
    getGatheredTools: () => toolsSeq.snapshot().toArray(),
    getCurrentRound: () => currentRound,
  };
}

export function createOrchestrationService(deps = {}) {
  const {
    defaultPrimaryModel = 'gemini-4-hydrogen',
    maxConcurrentRuns: providedMaxConcurrent = null,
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
  } = deps;

  const MAX_CONCURRENT_RUNS = Math.max(
    1,
    Math.min(
      32,
      Number(providedMaxConcurrent || process.env.MAX_CONCURRENT_RUNS || DEFAULT_MAX_CONCURRENT_RUNS) ||
        DEFAULT_MAX_CONCURRENT_RUNS
    )
  );
  const activeJobControllers = new Map();
  let queueDrainScheduled = false;
  let queueDrainInFlight = false;
  let reapIntervalTimer = null;

  const scheduleQueueDrain = () => {
    if (queueDrainScheduled) return;
    queueDrainScheduled = true;
    queueMicrotask(() => {
      queueDrainScheduled = false;
      void drainRunQueue();
    });
  };

  function executeBackgroundJob({
    job,
    durableRun,
    body = {},
    params,
    keys,
    routineId = '',
    onSettled = null,
    workspaceTokens = {},
    jobController = null,
    workspaceId = DEFAULT_PERSONAL_WORKSPACE_ID,
    actorUserId = DEFAULT_OWNER_USER_ID,
  } = {}) {
    const serverJobStore = getServerJobStore?.();
    const serverRunStore = getServerRunStore?.();
    const localEdge = getLocalEdge?.();
    const cleanWs = sanitizeTenantId(
      workspaceId || params?.workspaceId || body?.workspaceId || durableRun?.workspaceId || job?.workspaceId || DEFAULT_PERSONAL_WORKSPACE_ID,
      DEFAULT_PERSONAL_WORKSPACE_ID
    );
    const cleanActor = String(actorUserId || params?.actorUserId || durableRun?.actorUserId || DEFAULT_OWNER_USER_ID);
    const wsCtx = localEdge?.getWorkspaceContext?.(cleanWs) || localEdge;
    const ctrl = jobController || new AbortController();
    const jobSignal = serverJobStore?.getAbortSignal?.(job.jobId) || ctrl.signal;
    activeJobControllers.set(job.jobId, ctrl);
    let activeAttemptController = null;
    jobSignal?.addEventListener(
      'abort',
      () => {
        activeAttemptController?.abort(new Error('Background job cancelled'));
      },
      { once: true }
    );

    const threadId = String(body.threadId || durableRun.threadId || (routineId ? `routine-${routineId}` : '')).slice(0, 80);
    const threadTitle = String(body.threadTitle || 'Background Worker').slice(0, 80);
    const kind = job.kind === 'synthesize' ? 'synthesize' : 'chat';
    job.runId = durableRun.runId;
    job.workspaceId = cleanWs;
    params.jobId = job.jobId;
    params.runId = durableRun.runId;
    params.threadId = threadId;
    params.workspaceId = cleanWs;
    params.actorUserId = cleanActor;

    const lifecycle = createUnifiedRunLifecycle({
      jobId: job.jobId,
      runId: durableRun.runId,
      hasDurableRun: true,
      workspaceId: cleanWs,
      actorUserId: cleanActor,
      threadId,
      threadTitle,
      kind,
      routineId,
      topicScope: params?.topicScope || '',
      requestedPrimaryModel: params.requestedPrimaryModel,
      promptText: params?.promptText || '',
      contents: params?.contents || [],
      serverJobStore,
      serverRunStore,
      wsCtx,
      onSettled,
    });

    void (async () => {
      try {
        const effectiveKeys =
          Array.isArray(keys) && keys.length
            ? keys
            : (await resolveEffectiveGeminiKeysForWorkspace(cleanWs)).keys;
        if (!effectiveKeys.length) {
          lifecycle.fail('Server GEMINI_API_KEY is not configured and workspace has no BYOK key.');
          return;
        }
        const bgPack = resolveActiveDomainPack(body.domainPackId || params.domainPackId || '', cleanWs);
        params.workspaceTokens = await resolveMergedWorkspaceTokens(null, bgPack, params.workspaceTokens || workspaceTokens, cleanWs);
        const runner = kind === 'synthesize' ? runServerSynthesizeCascade : runServerChatCascade;
        const result = await runner({
          keys: effectiveKeys,
          params,
          isAborted: () => Boolean(jobSignal?.aborted),
          registerController: c => {
            activeAttemptController = c;
          },
          callbacks: lifecycle.callbacks,
        });

        if (jobSignal?.aborted) {
          serverRunStore?.cancelRun?.(durableRun.runId);
          return;
        }
        if (lifecycle.isPaused() || result.pausedForApproval || result.pausedForTakeover) return;
        if (result.completed) {
          lifecycle.complete(result.meta, { finalCompactionSummary: result.compactionSummary || '' });
        } else {
          const msg = formatGeminiError(result.lastErr, 'Background job failed');
          console.error(`[project-jobs:${job.jobId}] all cascade attempts failed:`, msg);
          lifecycle.fail(msg, { appendErrorStep: true });
        }
      } catch (err) {
        if (!jobSignal?.aborted && !lifecycle.isPaused()) {
          lifecycle.fail(formatGeminiError(err, 'Background job failed'));
        }
      } finally {
        activeJobControllers.delete(job.jobId);
        scheduleQueueDrain();
      }
    })();
  }

  function runResumedLifecycleLoop({
    jobId,
    runId,
    hasDurableRun,
    resumedJob,
    pausedState,
    decision,
    workspaceId,
    actorUserId,
    ctrl,
    keys = null,
    req = null,
    workspaceTokens = {},
    threadTitle = '',
    isApprovalResume = false,
  }) {
    const serverJobStore = getServerJobStore?.();
    const serverRunStore = getServerRunStore?.();
    const localEdge = getLocalEdge?.();
    const wsCtx = localEdge?.getWorkspaceContext?.(workspaceId) || localEdge;
    activeJobControllers.set(jobId, ctrl);
    let activeAttemptController = null;
    ctrl.signal.addEventListener(
      'abort',
      () => {
        activeAttemptController?.abort(new Error('Background job cancelled'));
      },
      { once: true }
    );

    const lifecycle = createUnifiedRunLifecycle({
      jobId,
      runId,
      hasDurableRun,
      workspaceId,
      actorUserId,
      threadId: pausedState?.threadId || '',
      threadTitle,
      kind: 'chat',
      requestedPrimaryModel: pausedState?.model || defaultPrimaryModel,
      initialText: String(pausedState?.partialText || resumedJob?.text || ''),
      initialTools: Array.isArray(pausedState?.toolCalls)
        ? pausedState.toolCalls
        : Array.isArray(resumedJob?.toolCalls)
          ? resumedJob.toolCalls
          : [],
      initialRound: Number(pausedState?.round || 0),
      initialCompactionSummary: String(pausedState?.compactionSummary || ''),
      serverJobStore,
      serverRunStore,
      wsCtx,
    });

    void (async () => {
      try {
        const effectiveKeys =
          Array.isArray(keys) && keys.length
            ? keys
            : (await resolveEffectiveGeminiKeysForWorkspace(workspaceId)).keys;
        if (!effectiveKeys.length) {
          lifecycle.fail('Server GEMINI_API_KEY is not configured and workspace has no BYOK key.');
          return;
        }
        const pausedPack = resolveActiveDomainPack(pausedState?.domainPackId || '', workspaceId);
        const mergedWorkspaceTokens = await resolveMergedWorkspaceTokens(req, pausedPack, workspaceTokens, workspaceId);
        const result = await resumeServerChatAfterApproval({
          keys: effectiveKeys,
          pausedState: { ...pausedState, workspaceId, actorUserId },
          decision,
          workspaceTokens: mergedWorkspaceTokens,
          isAborted: () => ctrl.signal.aborted,
          registerController: c => {
            activeAttemptController = c;
          },
          callbacks: lifecycle.callbacks,
        });
        if (ctrl.signal.aborted) {
          if (hasDurableRun) serverRunStore?.cancelRun?.(runId);
          return;
        }
        if (lifecycle.isPaused() || result.pausedForApproval || result.pausedForTakeover) return;
        if (result.completed) {
          lifecycle.complete(result.meta, {
            finalCompactionSummary: result.compactionSummary || '',
            isApprovalResume,
          });
        } else {
          const errMsg = formatGeminiError(result.lastErr, isApprovalResume ? 'Background tool resume failed' : 'Resumed job failed');
          lifecycle.fail(errMsg, { appendErrorStep: true });
        }
      } catch (err) {
        if (!ctrl.signal.aborted && !lifecycle.isPaused()) {
          lifecycle.fail(formatGeminiError(err, isApprovalResume ? 'Background tool resume failed' : 'Resumed job failed'));
        }
      } finally {
        activeJobControllers.delete(jobId);
        scheduleQueueDrain();
      }
    })();
  }

  async function launchResumedBackgroundJob(
    jobId,
    {
      appendUserPrompt = '',
      workspaceTokens = {},
      workspaceId = '',
      actorUserId = DEFAULT_OWNER_USER_ID,
      keys: providedKeys = null,
      fallbackCheckpoint = null,
      allowRecoverFromRun = false,
    } = {}
  ) {
    const serverJobStore = getServerJobStore?.();
    const serverRunStore = getServerRunStore?.();
    const cleanJobId = String(jobId || '').trim();
    const ctrl = new AbortController();
    const resumeOpts = { fallbackCheckpoint, allowRecoverFromRun };
    const resumed = serverJobStore?.resumeJobFromPauseAsync
      ? await serverJobStore.resumeJobFromPauseAsync(cleanJobId, ctrl, resumeOpts)
      : serverJobStore?.resumeJobFromPause?.(cleanJobId, ctrl, resumeOpts);
    if (!resumed || !resumed.pausedLoopState) {
      return { errorStatus: 404, error: 'Background job is not paused in a resumable state.' };
    }
    const cp = resumed.pausedLoopState;
    const cleanWs = sanitizeTenantId(
      workspaceId || cp.workspaceId || resumed.job?.workspaceId || DEFAULT_PERSONAL_WORKSPACE_ID,
      DEFAULT_PERSONAL_WORKSPACE_ID
    );
    const cleanActor = String(actorUserId || cp.actorUserId || DEFAULT_OWNER_USER_ID);
    const localEdge = getLocalEdge?.();
    await localEdge?.getWorkspaceContextAsync?.(cleanWs)?.catch?.(() => {});
    await getMcpRegistryForWorkspaceAsync?.(cleanWs);
    const runId = cp.runId || `run-${cleanJobId}`;
    const existingRun = serverRunStore?.getRunAsync ? await serverRunStore.getRunAsync(runId) : serverRunStore?.getRun?.(runId);
    const hasDurableRun = Boolean(existingRun);
    const hydratedCp = hydrateCheckpointLoopContents(cp);
    const resumedState = {
      ...cp,
      workspaceId: cleanWs,
      actorUserId: cleanActor,
      pendingCall: null,
      remainingCalls: [],
      completedResponseParts: [],
      compactionSummary: String(cp.compactionSummary || ''),
      loopContents: [...hydratedCp.messages],
      ropeRootHash: hydratedCp.ropeRootHash,
      hashropeStats: hydratedCp.hashropeStats,
    };
    if (appendUserPrompt) {
      const promptTurn = { role: 'user', parts: [{ text: String(appendUserPrompt).slice(0, 2000) }] };
      resumedState.loopContents.push(promptTurn);
      if (hydratedCp.ropeStore) {
        const nextRoot = appendRopeItem(hydratedCp.ropeStore, hydratedCp.ropeRootHash, promptTurn);
        const exported = exportRopeDelta(hydratedCp.ropeStore, nextRoot);
        resumedState.ropeRootHash = exported.rootHash;
        resumedState.ropeNodesDelta = exported.nodes;
        resumedState.hashropeStats = computeRopeStats(hydratedCp.ropeStore, nextRoot, {
          parentRootHash: hydratedCp.ropeRootHash,
          mode: 'dual_write',
        });
      }
    }
    if (hasDurableRun) {
      serverRunStore.appendStep(runId, {
        round: Number(cp.round || 0),
        kind: 'resume',
        toolName: 'checkpoint_resume',
        status: 'done',
        summary: `Resumed from checkpoint round ${Number(cp.round || 0)}`,
      });
      serverRunStore.updateRunState(runId, 'running', { pendingToolAction: null });
    }

    runResumedLifecycleLoop({
      jobId: cleanJobId,
      runId,
      hasDurableRun,
      resumedJob: resumed.job,
      pausedState: resumedState,
      decision: { approved: true },
      workspaceId: cleanWs,
      actorUserId: cleanActor,
      ctrl,
      keys: providedKeys,
      workspaceTokens,
      threadTitle: 'Resumed Run',
      isApprovalResume: false,
    });

    return { ok: true, job: resumed.job };
  }

  async function launchQueuedBackgroundJob(queuedRun) {
    if (!queuedRun) return null;
    const serverJobStore = getServerJobStore?.();
    const serverRunStore = getServerRunStore?.();
    const localEdge = getLocalEdge?.();
    const payload = queuedRun.queuedPayload || {};
    const body = payload.body || {};
    const opts = payload.opts || {};
    const cleanWs = sanitizeTenantId(
      queuedRun.workspaceId || body.workspaceId || opts.workspaceId || DEFAULT_PERSONAL_WORKSPACE_ID,
      DEFAULT_PERSONAL_WORKSPACE_ID
    );
    const actorUserId = String(opts.actorUserId || body.actorUserId || DEFAULT_OWNER_USER_ID);
    const kind = body.kind === 'synthesize' ? 'synthesize' : 'chat';
    const wsCtx = (await localEdge?.getWorkspaceContextAsync?.(cleanWs)) || localEdge?.getWorkspaceContext?.(cleanWs) || null;
    const wsMcpRegistry = await getMcpRegistryForWorkspaceAsync(cleanWs);
    const params =
      kind === 'synthesize'
        ? parseSynthesizeRequestParams({ ...body, workspaceId: cleanWs })
        : parseChatRequestParams(
            { ...body, workspaceId: cleanWs },
            {
              workspaceTokens: opts.workspaceTokens || {},
              routineId: opts.routineId || '',
              isAutonomous: Boolean(opts.isAutonomous),
              isBackground: true,
              workspaceId: cleanWs,
              actorUserId,
              wsCtx,
              wsMcpRegistry,
            }
          );
    if (params.error) {
      serverRunStore?.updateRunState?.(queuedRun.runId, 'failed', { error: params.error, queuedPayload: null });
      if (queuedRun.jobId) serverJobStore?.failJob?.(queuedRun.jobId, params.error);
      return null;
    }

    const ctrl = new AbortController();
    let job = null;
    const existingQueuedJob = queuedRun.jobId
      ? serverJobStore?.getJobAsync
        ? await serverJobStore.getJobAsync(queuedRun.jobId)
        : serverJobStore?.getJob?.(queuedRun.jobId)
      : null;
    if (existingQueuedJob) {
      const activated = serverJobStore?.resumeJobFromPauseAsync
        ? await serverJobStore.resumeJobFromPauseAsync(queuedRun.jobId, ctrl)
        : serverJobStore?.resumeJobFromPause?.(queuedRun.jobId, ctrl);
      job = activated?.job || existingQueuedJob;
    } else {
      job = serverJobStore.createJob({
        jobId: queuedRun.jobId || undefined,
        workspaceId: cleanWs,
        kind,
        requestedThinkingLevel: params.requestedLevel,
        primaryModel: params.requestedPrimaryModel,
        abortController: ctrl,
      });
    }
    const updatedRun = serverRunStore.updateRunState(queuedRun.runId, 'running', { queuedPayload: null });
    executeBackgroundJob({
      job,
      durableRun: updatedRun,
      body,
      params,
      keys: getGeminiApiKeys(),
      routineId: opts.routineId || '',
      workspaceTokens: opts.workspaceTokens || {},
      jobController: ctrl,
      workspaceId: cleanWs,
      actorUserId,
    });
    return job;
  }

  async function drainRunQueue() {
    if (queueDrainInFlight) {
      scheduleQueueDrain();
      return;
    }
    queueDrainInFlight = true;
    try {
      const serverRunStore = getServerRunStore?.();
      const serverJobStore = getServerJobStore?.();
      if (!serverRunStore) return;
      const candidateResult = serverRunStore.selectNextRunnableAsync
        ? await serverRunStore.selectNextRunnableAsync({ maxConcurrent: MAX_CONCURRENT_RUNS })
        : serverRunStore.selectNextRunnable({ maxConcurrent: MAX_CONCURRENT_RUNS });
      const candidates = Array.isArray(candidateResult)
        ? candidateResult
        : Array.isArray(candidateResult?.selected)
          ? candidateResult.selected
          : [];
      for (const run of candidates) {
        if (serverRunStore.claimRunAsync) {
          const claimed = await serverRunStore.claimRunAsync(run.runId, ['queued', 'paused_resumable', 'waiting_approval']);
          if (!claimed) continue;
        }
        const cleanWs = sanitizeTenantId(run.workspaceId || DEFAULT_PERSONAL_WORKSPACE_ID, DEFAULT_PERSONAL_WORKSPACE_ID);
        if (run.status === 'paused_resumable' && run.jobId) {
          const existingJob = serverJobStore?.getJobAsync
            ? await serverJobStore.getJobAsync(run.jobId)
            : serverJobStore?.getJob?.(run.jobId);
          let resumeOut = null;
          if (existingJob) {
            resumeOut = await launchResumedBackgroundJob(run.jobId, {
              workspaceId: cleanWs,
              fallbackCheckpoint: run.checkpoint || null,
              allowRecoverFromRun: true,
            });
          } else if (run.checkpoint) {
            const created = serverJobStore.createJob({
              jobId: run.jobId,
              workspaceId: cleanWs,
              kind: run.kind,
              requestedThinkingLevel: run.checkpoint?.requestedLevel || 'HIGH',
              primaryModel: run.modelUsed || run.checkpoint?.model || defaultPrimaryModel,
              status: 'queued',
            });
            serverJobStore.checkpointJob(created.jobId, run.checkpoint);
            resumeOut = await launchResumedBackgroundJob(created.jobId, {
              workspaceId: cleanWs,
              fallbackCheckpoint: run.checkpoint,
              allowRecoverFromRun: true,
            });
          }
          if (!resumeOut?.ok && run.checkpoint) {
            serverRunStore.updateRunState(run.runId, 'paused_resumable', {
              error: resumeOut?.error || 'Failed to launch resumed job; kept resumable.',
            });
          }
        } else if (run.status === 'queued') {
          await launchQueuedBackgroundJob(run);
        }
      }
    } catch {} finally {
      queueDrainInFlight = false;
    }
  }

  async function startBackgroundJob(
    body = {},
    {
      routineId = '',
      isAutonomous = false,
      onSettled = null,
      workspaceTokens = {},
      workspaceId = DEFAULT_PERSONAL_WORKSPACE_ID,
      actorUserId = DEFAULT_OWNER_USER_ID,
      keys: providedKeys = null,
    } = {}
  ) {
    const serverJobStore = getServerJobStore?.();
    const serverRunStore = getServerRunStore?.();
    const localEdge = getLocalEdge?.();
    const cleanWs = sanitizeTenantId(workspaceId || body.workspaceId || DEFAULT_PERSONAL_WORKSPACE_ID, DEFAULT_PERSONAL_WORKSPACE_ID);
    const cleanActor = String(actorUserId || body.actorUserId || DEFAULT_OWNER_USER_ID);
    const keys = Array.isArray(providedKeys) && providedKeys.length ? providedKeys : getGeminiApiKeys();
    const hasPotentialByok = Boolean(body.allowByokResolve || (cleanWs && localEdge?.authService));
    if (!keys.length && !hasPotentialByok) {
      return {
        errorStatus: 503,
        error: 'Server GEMINI_API_KEY is not configured for background jobs. Configure an Edge Job Relay URL or turn off Background mode.',
        code: 'MISSING_API_KEY',
      };
    }

    const wsCtx = (await localEdge?.getWorkspaceContextAsync?.(cleanWs)) || localEdge?.getWorkspaceContext?.(cleanWs) || null;
    const wsMcpRegistry = await getMcpRegistryForWorkspaceAsync(cleanWs);
    const kind = body.kind === 'synthesize' ? 'synthesize' : 'chat';
    const params =
      kind === 'synthesize'
        ? parseSynthesizeRequestParams({ ...body, workspaceId: cleanWs })
        : parseChatRequestParams(
            { ...body, workspaceId: cleanWs },
            {
              workspaceTokens,
              routineId,
              isAutonomous,
              isBackground: true,
              workspaceId: cleanWs,
              actorUserId: cleanActor,
              wsCtx,
              wsMcpRegistry,
            }
          );

    if (params.error) {
      return { errorStatus: 400, error: params.error };
    }

    if (serverRunStore.reapStaleRunsAsync) {
      await serverRunStore.reapStaleRunsAsync({
        isInMemoryActiveFn: row => activeJobControllers.has(row.job_id),
      });
    } else {
      serverRunStore.reapStaleRuns({
        isInMemoryActiveFn: row => activeJobControllers.has(row.job_id),
      });
    }
    const activeCount = serverRunStore.countActiveRunningRunsAsync
      ? await serverRunStore.countActiveRunningRunsAsync()
      : serverRunStore.countActiveRunningRuns();
    const shouldQueue = activeCount >= MAX_CONCURRENT_RUNS && !onSettled;

    const jobController = new AbortController();
    const job = serverJobStore.createJob({
      jobId: body.clientJobId,
      workspaceId: cleanWs,
      kind,
      requestedThinkingLevel: params.requestedLevel,
      primaryModel: params.requestedPrimaryModel,
      status: shouldQueue ? 'queued' : 'running',
      abortController: jobController,
    });

    const threadId = String(body.threadId || (routineId ? `routine-${routineId}` : '')).slice(0, 80);
    const durableRun = serverRunStore.createRun({
      runId: isValidAgentRunId(body.runId) ? body.runId : `run-${job.jobId}`,
      jobId: job.jobId,
      threadId,
      workspaceId: cleanWs,
      kind,
      sandboxMode: params.sandboxMode || 'cloud_vm',
      modelUsed: params.requestedPrimaryModel,
      status: shouldQueue ? 'queued' : 'running',
      maxSteps: params.maxRounds || DEFAULT_MAX_RUN_STEPS,
      sliceRounds: params.sliceRounds || DEFAULT_RUN_SLICE_ROUNDS,
      queuedPayload: shouldQueue
        ? { body, opts: { routineId, isAutonomous, workspaceTokens, workspaceId: cleanWs, actorUserId: cleanActor } }
        : null,
    });
    job.runId = durableRun.runId;

    if (shouldQueue) {
      return { ok: true, queued: true, job };
    }

    executeBackgroundJob({
      job,
      durableRun,
      body,
      params,
      keys,
      routineId,
      onSettled,
      workspaceTokens,
      jobController,
      workspaceId: cleanWs,
      actorUserId: cleanActor,
    });

    return { ok: true, queued: false, job };
  }

  async function resolveJobToolApproval(req, res) {
    const serverJobStore = getServerJobStore?.();
    const serverRunStore = getServerRunStore?.();
    const localEdge = getLocalEdge?.();
    const body = req.body && typeof req.body === 'object' ? req.body : {};
    const pushToken = String(req.get('x-push-action-token') || body.actionToken || '').trim();
    const tenant = await resolveExpressTenantAuth(req, { minRole: 'member' });
    if (!tenant.ok && !pushToken) {
      return res.status(tenant.status || 401).json({ error: tenant.error });
    }
    const jobId = String(req.params.jobId || '').trim();
    if (!isValidBackgroundJobId(jobId)) {
      return res.status(400).json({ error: 'Invalid jobId format' });
    }
    const existingJob = serverJobStore?.getJobAsync
      ? await serverJobStore.getJobAsync(jobId)
      : serverJobStore?.getJob?.(jobId);
    if (!existingJob || existingJob.status !== 'waiting_approval') {
      return res.status(404).json({ error: 'Background job not waiting for tool approval' });
    }
    const jobWsId = sanitizeTenantId(existingJob.workspaceId || DEFAULT_PERSONAL_WORKSPACE_ID, DEFAULT_PERSONAL_WORKSPACE_ID);
    if (tenant.ok && jobWsId !== tenant.workspaceId) {
      return res.status(403).json({ error: 'Background job belongs to another workspace.' });
    }
    const effectiveKeys = (await resolveEffectiveGeminiKeysForWorkspace(jobWsId)).keys;
    if (!effectiveKeys.length) {
      return res.status(503).json({ error: 'Server GEMINI_API_KEY is not configured and workspace has no BYOK key.', code: 'MISSING_API_KEY' });
    }
    const wsCtx = (await localEdge?.getWorkspaceContextAsync?.(jobWsId)) || localEdge?.getWorkspaceContext?.(jobWsId) || localEdge;
    const actorUserId = tenant.ok ? tenant.userId : String(existingJob.pausedLoopState?.actorUserId || DEFAULT_OWNER_USER_ID);
    const pendingAct = existingJob.pendingToolAction || {};
    const expectedApprovalId = String(pendingAct.approvalId || '').trim();
    if (body.approvalId && expectedApprovalId && String(body.approvalId).trim() !== expectedApprovalId) {
      return res.status(409).json({ error: 'Approval ID mismatch or stale notification' });
    }
    const isCredentialPause = Boolean(
      pendingAct.kind === 'credential_injection' ||
        pendingAct.category === 'credential_injection' ||
        pendingAct.toolName === 'browser_request_credential_fill' ||
        pendingAct.rawToolName === 'browser_request_credential_fill'
    );
    const requiresPasskey = Boolean(
      isCredentialPause ||
        pendingAct.requiresPasskey ||
        pendingAct.hardBlocked ||
        pendingAct.tainted ||
        pendingAct.paymentIntent
    );
    const passkeyCount = (await (localEdge?.getPasskeyCountAsync?.(actorUserId) ?? localEdge?.getPasskeyCount?.(actorUserId))) || 0;
    const authVal = await validateAndAuthorizeToolApprovalCore({
      jobId,
      expectedApprovalId,
      body,
      pendingArgs: pendingAct.args || {},
      pendingToolName: pendingAct.toolName || pendingAct.rawToolName || '',
      pendingArgDigestSha256: String(pendingAct.argDigestSha256 || ''),
      requiresPasskey,
      passkeyCount,
      verifyPasskey: (assertion, meta) => localEdge.verifyActionApprovalPasskey(req, assertion, meta),
      pushToken,
      verifyAndConsumePushActionToken: wsCtx?.verifyAndConsumePushActionToken
        ? (token, opts) => wsCtx.verifyAndConsumePushActionToken(token, opts)
        : null,
      verifySameOrigin: () => verifyExpressSameOrigin(req),
      hasOriginOrReferer: Boolean(req.headers.origin || req.headers.referer),
    });
    if (!authVal.ok) {
      return res.status(authVal.status).json(authVal.body);
    }
    const ctrl = new AbortController();
    const resumed = serverJobStore.resumeJobFromPauseAsync
      ? await serverJobStore.resumeJobFromPauseAsync(jobId, ctrl)
      : serverJobStore.resumeJobFromPause(jobId, ctrl);
    if (!resumed || !resumed.pausedLoopState) {
      return res.status(404).json({ error: 'Background job not waiting for tool approval' });
    }
    const runId = resumed.pausedLoopState?.runId || `run-${jobId}`;
    const hasDurableRun = Boolean(
      serverRunStore?.getRunAsync ? await serverRunStore.getRunAsync(runId) : serverRunStore?.getRun?.(runId)
    );
    localEdge?.emitBroadcast?.({
      type: 'approval_resolved',
      workspaceId: jobWsId,
      jobId,
      approvalId: expectedApprovalId || String(body.approvalId || ''),
      threadId: resumed.pausedLoopState?.threadId || '',
      approved: Boolean(body.approved),
      status: 'running',
    });
    if (hasDurableRun) {
      serverRunStore.appendStep(runId, {
        round: Number(resumed.pausedLoopState?.round || 0),
        kind: 'approval',
        toolName: resumed.pausedLoopState?.pendingCall?.name || 'approval',
        status: body.approved ? 'done' : 'denied',
        summary: body.approved ? 'Approved by user; resuming run' : 'Denied by user; resuming run',
      });
      serverRunStore.updateRunState(runId, 'running', { pendingToolAction: null });
    }

    runResumedLifecycleLoop({
      jobId,
      runId,
      hasDurableRun,
      resumedJob: resumed.job,
      pausedState: resumed.pausedLoopState,
      decision: {
        approved: Boolean(body.approved),
        credentialAuthorized: Boolean(isCredentialPause && body.approved),
        entryId: String(body.entryId || body.args?.entryId || pendingAct.args?.entryId || ''),
        args: body.args,
        sandboxResult: body.sandboxResult,
      },
      workspaceId: jobWsId,
      actorUserId,
      ctrl,
      keys: effectiveKeys,
      req,
      threadTitle: pendingActionLabel(resumed.job) || 'Approved Task',
      isApprovalResume: true,
    });

    return res.json({ ok: true, ...resumed.job });
  }

  function mountOrchestrationRoutes(app) {
    app.post('/api/project/jobs', async (req, res) => {
      const tenant = await resolveExpressTenantAuth(req, { minRole: 'member' });
      if (!tenant.ok) return res.status(tenant.status || 401).json({ error: tenant.error });
      const quota = await enforceTenantQuotaForRequest(tenant.workspaceId, {
        isAutonomous: Boolean(req.body?.isAutonomous),
      });
      if (!quota.allowed) {
        return res.status(quota.status || 429).json({ error: quota.message, code: quota.code, quota: quota.verdict });
      }
      const activePack = await resolveRequestDomainPackAsync(req, req.body || {}, tenant.workspaceId);
      const out = await startBackgroundJob(
        { ...(req.body || {}), domainPackId: activePack.id, workspaceId: tenant.workspaceId },
        {
          workspaceTokens: extractTransientWorkspaceTokens(req),
          workspaceId: tenant.workspaceId,
          actorUserId: tenant.userId,
          keys: quota.keys,
        }
      );
      if (out.errorStatus) {
        return res.status(out.errorStatus).json({ error: out.error, ...(out.code ? { code: out.code } : {}) });
      }
      return res.status(202).json({ ok: true, queued: Boolean(out.queued), ...out.job });
    });

    app.get('/api/project/jobs', async (req, res) => {
      const serverJobStore = getServerJobStore?.();
      const tenant = await resolveExpressTenantAuth(req, { minRole: 'viewer' });
      if (!tenant.ok) return res.status(tenant.status || 401).json({ error: tenant.error });
      const rawIds = typeof req.query.ids === 'string' ? req.query.ids.split(',').filter(Boolean).slice(0, 24) : [];
      const jobs = serverJobStore?.listJobsAsync
        ? await serverJobStore.listJobsAsync(rawIds, { workspaceId: tenant.workspaceId })
        : serverJobStore?.listJobs?.(rawIds, { workspaceId: tenant.workspaceId }) || [];
      return res.json({ ok: true, workspaceId: tenant.workspaceId, jobs });
    });

    app.get('/api/project/jobs/:jobId', async (req, res) => {
      const serverJobStore = getServerJobStore?.();
      const tenant = await resolveExpressTenantAuth(req, { minRole: 'viewer' });
      if (!tenant.ok) return res.status(tenant.status || 401).json({ error: tenant.error });
      const jobId = String(req.params.jobId || '').trim();
      if (!isValidBackgroundJobId(jobId)) return res.status(400).json({ error: 'Invalid jobId format' });
      const job = serverJobStore?.getJobAsync ? await serverJobStore.getJobAsync(jobId) : serverJobStore?.getJob?.(jobId);
      if (!job) return res.status(404).json({ error: 'Background job not found or expired' });
      if (sanitizeTenantId(job.workspaceId, DEFAULT_PERSONAL_WORKSPACE_ID) !== tenant.workspaceId) {
        return res.status(403).json({ error: 'Background job belongs to another workspace.' });
      }
      return res.json({ ok: true, ...job });
    });

    app.post('/api/project/jobs/:jobId/resume', async (req, res) => {
      const serverJobStore = getServerJobStore?.();
      const tenant = await resolveExpressTenantAuth(req, { minRole: 'member' });
      if (!tenant.ok) return res.status(tenant.status || 401).json({ error: tenant.error });
      const jobId = String(req.params.jobId || '').trim();
      if (!isValidBackgroundJobId(jobId)) return res.status(400).json({ error: 'Invalid jobId format' });
      const existing = serverJobStore?.getJobAsync ? await serverJobStore.getJobAsync(jobId) : serverJobStore?.getJob?.(jobId);
      if (existing && sanitizeTenantId(existing.workspaceId, DEFAULT_PERSONAL_WORKSPACE_ID) !== tenant.workspaceId) {
        return res.status(403).json({ error: 'Background job belongs to another workspace.' });
      }
      const quota = await enforceTenantQuotaForRequest(tenant.workspaceId);
      if (!quota.allowed) {
        return res.status(quota.status || 429).json({ error: quota.message, code: quota.code, quota: quota.verdict });
      }
      const out = await launchResumedBackgroundJob(jobId, {
        appendUserPrompt: String(req.body?.prompt || ''),
        workspaceTokens: extractTransientWorkspaceTokens(req),
        workspaceId: tenant.workspaceId,
        actorUserId: tenant.userId,
        keys: quota.keys,
      });
      if (out.errorStatus) return res.status(out.errorStatus).json({ error: out.error });
      return res.json({ ok: true, ...out.job });
    });

    app.post('/api/project/jobs/:jobId/resolve-tool', resolveJobToolApproval);

    app.post('/api/project/jobs/:jobId/cancel', async (req, res) => {
      const serverJobStore = getServerJobStore?.();
      const serverRunStore = getServerRunStore?.();
      const tenant = await resolveExpressTenantAuth(req, { minRole: 'member' });
      if (!tenant.ok) return res.status(tenant.status || 401).json({ error: tenant.error });
      const jobId = String(req.params.jobId || '').trim();
      if (!isValidBackgroundJobId(jobId)) return res.status(400).json({ error: 'Invalid jobId format' });
      const existing = serverJobStore?.getJobAsync ? await serverJobStore.getJobAsync(jobId) : serverJobStore?.getJob?.(jobId);
      if (!existing) return res.status(404).json({ error: 'Background job not found or expired' });
      if (sanitizeTenantId(existing.workspaceId, DEFAULT_PERSONAL_WORKSPACE_ID) !== tenant.workspaceId) {
        return res.status(403).json({ error: 'Background job belongs to another workspace.' });
      }
      const job = serverJobStore?.cancelJobAsync ? await serverJobStore.cancelJobAsync(jobId) : serverJobStore?.cancelJob?.(jobId);
      if (!job) return res.status(404).json({ error: 'Background job not found or expired' });
      if (serverRunStore?.cancelRunAsync) await serverRunStore.cancelRunAsync(`run-${jobId}`);
      else serverRunStore?.cancelRun?.(`run-${jobId}`);
      scheduleQueueDrain();
      return res.json({ ok: true, ...job });
    });

    app.get('/api/runs', async (req, res) => {
      const serverRunStore = getServerRunStore?.();
      const tenant = await resolveExpressTenantAuth(req, { minRole: 'viewer' });
      if (!tenant.ok) return res.status(tenant.status || 401).json({ error: tenant.error });
      const limit = Math.min(100, Math.max(1, Number(req.query.limit) || 24));
      const status = String(req.query.status || '').trim();
      const runs = serverRunStore?.listRunsAsync
        ? await serverRunStore.listRunsAsync({ limit, status, workspaceId: tenant.workspaceId })
        : serverRunStore?.listRuns?.({ limit, status, workspaceId: tenant.workspaceId }) || [];
      return res.json({ ok: true, workspaceId: tenant.workspaceId, runs });
    });

    app.get('/api/runs/:runId', async (req, res) => {
      const serverRunStore = getServerRunStore?.();
      const tenant = await resolveExpressTenantAuth(req, { minRole: 'viewer' });
      if (!tenant.ok) return res.status(tenant.status || 401).json({ error: tenant.error });
      const runId = String(req.params.runId || '').trim();
      if (!isValidAgentRunId(runId)) return res.status(400).json({ error: 'Invalid runId format' });
      const run = serverRunStore?.getRunAsync ? await serverRunStore.getRunAsync(runId) : serverRunStore?.getRun?.(runId);
      if (!run) return res.status(404).json({ error: 'Durable run not found' });
      if (sanitizeTenantId(run.workspaceId, DEFAULT_PERSONAL_WORKSPACE_ID) !== tenant.workspaceId) {
        return res.status(403).json({ error: 'Durable run belongs to another workspace.' });
      }
      return res.json({ ok: true, run });
    });

    app.get('/api/runs/:runId/artifacts', async (req, res) => {
      const serverRunStore = getServerRunStore?.();
      const tenant = await resolveExpressTenantAuth(req, { minRole: 'viewer' });
      if (!tenant.ok) return res.status(tenant.status || 401).json({ error: tenant.error });
      const runId = String(req.params.runId || '').trim();
      if (!isValidAgentRunId(runId)) return res.status(400).json({ error: 'Invalid runId format' });
      const run = serverRunStore?.getRunAsync ? await serverRunStore.getRunAsync(runId) : serverRunStore?.getRun?.(runId);
      if (!run) return res.status(404).json({ error: 'Durable run not found' });
      if (sanitizeTenantId(run.workspaceId, DEFAULT_PERSONAL_WORKSPACE_ID) !== tenant.workspaceId) {
        return res.status(403).json({ error: 'Durable run belongs to another workspace.' });
      }
      const artifacts = serverRunStore?.listArtifactsAsync
        ? await serverRunStore.listArtifactsAsync(runId)
        : serverRunStore?.listArtifacts?.(runId) || [];
      return res.json({ ok: true, runId, artifacts });
    });

    app.get('/api/runs/:runId/artifacts/:artifactId', async (req, res) => {
      const serverRunStore = getServerRunStore?.();
      const tenant = await resolveExpressTenantAuth(req, { minRole: 'viewer' });
      if (!tenant.ok) return res.status(tenant.status || 401).json({ error: tenant.error });
      const runId = String(req.params.runId || '').trim();
      const artifactId = String(req.params.artifactId || '').trim();
      if (!isValidAgentRunId(runId) || !isValidRunArtifactId(artifactId)) {
        return res.status(400).json({ error: 'Invalid runId or artifactId format' });
      }
      const run = serverRunStore?.getRunAsync ? await serverRunStore.getRunAsync(runId) : serverRunStore?.getRun?.(runId);
      if (!run) return res.status(404).json({ error: 'Durable run not found' });
      if (sanitizeTenantId(run.workspaceId, DEFAULT_PERSONAL_WORKSPACE_ID) !== tenant.workspaceId) {
        return res.status(403).json({ error: 'Durable run belongs to another workspace.' });
      }
      const offsetChars = Math.max(0, Number.parseInt(String(req.query.offsetChars || 0), 10) || 0);
      const maxChars = Math.max(256, Math.min(32000, Number.parseInt(String(req.query.maxChars || 12000), 10) || 12000));
      const out = serverRunStore?.getArtifactAsync
        ? await serverRunStore.getArtifactAsync(artifactId, { runId, offsetChars, maxChars })
        : serverRunStore?.getArtifact?.(artifactId, { runId, offsetChars, maxChars });
      if (!out?.ok) return res.status(404).json({ ok: false, error: out?.error || 'Artifact not found' });
      return res.json(out);
    });

    app.get('/api/runs/:runId/events', async (req, res) => {
      const serverRunStore = getServerRunStore?.();
      const tenant = await resolveExpressTenantAuth(req, { minRole: 'viewer' });
      if (!tenant.ok) return res.status(tenant.status || 401).json({ error: tenant.error });
      const runId = String(req.params.runId || '').trim();
      if (!isValidAgentRunId(runId)) return res.status(400).json({ error: 'Invalid runId format' });
      const run = serverRunStore?.getRunAsync ? await serverRunStore.getRunAsync(runId) : serverRunStore?.getRun?.(runId);
      if (!run) return res.status(404).json({ error: 'Durable run not found' });
      if (sanitizeTenantId(run.workspaceId, DEFAULT_PERSONAL_WORKSPACE_ID) !== tenant.workspaceId) {
        return res.status(403).json({ error: 'Durable run belongs to another workspace.' });
      }

      const afterSeqRaw = req.query.afterSeq ?? req.get('last-event-id') ?? 0;
      const afterSeq = Math.max(0, Number.parseInt(String(afterSeqRaw), 10) || 0);
      const limit = Math.max(1, Math.min(1000, Number.parseInt(String(req.query.limit || 200), 10) || 200));
      const page = serverRunStore?.getRunEventsAsync
        ? await serverRunStore.getRunEventsAsync(runId, { afterSeq, limit })
        : serverRunStore?.getRunEvents?.(runId, { afterSeq, limit });

      if (req.query.format === 'json') {
        return res.json({
          ok: true,
          run,
          steps: run.steps || [],
          events: page.events,
          nextAfterSeq: page.nextAfterSeq,
          hasMore: page.hasMore,
        });
      }

      res.setHeader('Content-Type', 'text/event-stream; charset=utf-8');
      res.setHeader('Cache-Control', 'no-cache, no-transform');
      res.setHeader('Connection', 'keep-alive');
      res.flushHeaders?.();

      res.write(`event: run_state\ndata: ${JSON.stringify({ type: 'run_state', seq: run.currentStep, run })}\n\n`);
      for (const evt of page.events) {
        res.write(`id: ${evt.seq}\nevent: ${evt.type}\ndata: ${JSON.stringify(evt)}\n\n`);
      }

      if (isTerminalRunState(run.status)) {
        res.write(`event: run_settled\ndata: ${JSON.stringify({ type: 'run_settled', seq: run.currentStep, status: run.status, run })}\n\n`);
        res.end();
        return;
      }

      let closed = false;
      const unsub = serverRunStore.subscribe(runId, evt => {
        if (closed || res.writableEnded) return;
        try {
          const evtId = Number(evt.eventSeq || evt.seq || 0);
          res.write(`id: ${evtId}\nevent: ${evt.type}\ndata: ${JSON.stringify(evt)}\n\n`);
          if (evt.type === 'run_settled') {
            closed = true;
            clearInterval(keepalive);
            unsub();
            res.end();
          }
        } catch {}
      });
      const keepalive = setInterval(() => {
        if (!closed && !res.writableEnded) {
          try { res.write(': keepalive\n\n'); } catch {}
        }
      }, 5000);
      req.on('close', () => {
        closed = true;
        clearInterval(keepalive);
        unsub();
      });
    });

    app.post('/api/runs/:runId/cancel', async (req, res) => {
      const serverRunStore = getServerRunStore?.();
      const serverJobStore = getServerJobStore?.();
      const originCheck = verifyExpressSameOrigin(req);
      if (!originCheck.ok) return res.status(403).json({ error: 'Cross-site run cancel rejected.' });
      const tenant = await resolveExpressTenantAuth(req, { minRole: 'member' });
      if (!tenant.ok) return res.status(tenant.status || 401).json({ error: tenant.error });
      const runId = String(req.params.runId || '').trim();
      if (!isValidAgentRunId(runId)) return res.status(400).json({ error: 'Invalid runId format' });
      const run = serverRunStore?.getRunAsync ? await serverRunStore.getRunAsync(runId) : serverRunStore?.getRun?.(runId);
      if (!run) return res.status(404).json({ error: 'Durable run not found' });
      if (sanitizeTenantId(run.workspaceId, DEFAULT_PERSONAL_WORKSPACE_ID) !== tenant.workspaceId) {
        return res.status(403).json({ error: 'Durable run belongs to another workspace.' });
      }
      if (run.jobId) {
        if (serverJobStore?.cancelJobAsync) await serverJobStore.cancelJobAsync(run.jobId);
        else serverJobStore?.cancelJob?.(run.jobId);
      }
      const cancelled = serverRunStore?.cancelRunAsync
        ? await serverRunStore.cancelRunAsync(runId)
        : serverRunStore?.cancelRun?.(runId);
      scheduleQueueDrain();
      return res.json({ ok: true, run: cancelled });
    });
  }

  const resolveFallbackCheckpointSync = row => {
    const serverJobStore = getServerJobStore?.();
    if (!row?.job_id || !serverJobStore) return null;
    const job = serverJobStore.getJob?.(row.job_id);
    const cp = job?.checkpoint || job?.pausedLoopState || null;
    if (cp && typeof cp === 'object' && (Array.isArray(cp.loopContents) || Boolean(cp.ropeRootHash))) {
      return cp;
    }
    return null;
  };

  const resolveFallbackCheckpointAsync = async row => {
    const serverJobStore = getServerJobStore?.();
    if (!row?.job_id || !serverJobStore) return null;
    const job = serverJobStore.getJobAsync
      ? await serverJobStore.getJobAsync(row.job_id).catch(() => null)
      : serverJobStore.getJob?.(row.job_id);
    const cp = job?.checkpoint || job?.pausedLoopState || null;
    if (cp && typeof cp === 'object' && (Array.isArray(cp.loopContents) || Boolean(cp.ropeRootHash))) {
      return cp;
    }
    return null;
  };

  async function reapStaleAndRecoverOnBoot() {
    const serverRunStore = getServerRunStore?.();
    const serverJobStore = getServerJobStore?.();
    if (!serverRunStore) return;
    try {
      if (serverRunStore.reapStaleRunsAsync) {
        await serverRunStore.reapStaleRunsAsync({
          forceOrphaned: true,
          resolveFallbackCheckpointFn: resolveFallbackCheckpointAsync,
        });
      } else {
        serverRunStore.reapStaleRuns({
          forceOrphaned: true,
          resolveFallbackCheckpointFn: resolveFallbackCheckpointSync,
        });
      }
      const resumable = serverJobStore?.getResumableJobsAsync
        ? await serverJobStore.getResumableJobsAsync()
        : serverJobStore?.getResumableJobs?.() || [];
      let launched = 0;
      for (const item of resumable) {
        if (launched >= MAX_CONCURRENT_RUNS) break;
        const itemWs = sanitizeTenantId(item.workspaceId || DEFAULT_PERSONAL_WORKSPACE_ID, DEFAULT_PERSONAL_WORKSPACE_ID);
        const res = await launchResumedBackgroundJob(item.jobId, {
          workspaceId: itemWs,
          fallbackCheckpoint: item.checkpoint || null,
          allowRecoverFromRun: true,
        });
        if (res?.ok) launched += 1;
      }
      await drainRunQueue();
    } catch {}
  }

  function startReaper() {
    if (reapIntervalTimer) return;
    reapIntervalTimer = setInterval(() => {
      void (async () => {
        try {
          const serverRunStore = getServerRunStore?.();
          if (!serverRunStore) return;
          const reapRes = serverRunStore.reapStaleRunsAsync
            ? await serverRunStore.reapStaleRunsAsync({
                isInMemoryActiveFn: row => activeJobControllers.has(row.job_id),
                resolveFallbackCheckpointFn: resolveFallbackCheckpointAsync,
              })
            : serverRunStore.reapStaleRuns({
                isInMemoryActiveFn: row => activeJobControllers.has(row.job_id),
                resolveFallbackCheckpointFn: resolveFallbackCheckpointSync,
              });
          if (reapRes?.resumableRuns?.length) {
            await drainRunQueue();
          }
        } catch {}
      })();
    }, 30_000);
    reapIntervalTimer.unref?.();
  }

  function stopReaper() {
    if (reapIntervalTimer) {
      clearInterval(reapIntervalTimer);
      reapIntervalTimer = null;
    }
  }

  return {
    MAX_CONCURRENT_RUNS,
    activeJobControllers,
    scheduleQueueDrain,
    drainRunQueue,
    startBackgroundJob,
    launchResumedBackgroundJob,
    launchQueuedBackgroundJob,
    executeBackgroundJob,
    resolveJobToolApproval,
    mountOrchestrationRoutes,
    reapStaleAndRecoverOnBoot,
    startReaper,
    stopReaper,
  };
}
