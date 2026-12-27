/**
 * Self-contained Agentic Plan Caching (APC, arXiv:2506.14852) fast-path
 * extracted from `managed-agent-harness.ts`.
 */

import { appendRopeItem, computeRopeStats } from '../data/hashrope.js';
import { logSwallowed } from '../error-log.js';
import {
  bindPlanTemplateSlotsWithCascade,
  instantiatePlanSteps,
  resolvePlanStepArgs,
  type createAgenticPlanCache,
} from './agentic-plan-cache.js';
import type {
  HarnessBatchResult,
  HarnessFunctionCall,
  HarnessRecord,
  HarnessResponsePart,
  HarnessStepMeta,
  HarnessToolDecl,
  HarnessTransientSeq,
  WorkspaceStateEpochSnapshot,
} from './harness-helpers.js';
import type { RunManagedToolLoopOptions } from './harness-types.js';
import type { createTurnCheckpointElisionTracker } from '../workspace/checkpoint-elision.js';

export interface ApcFastPathResult {
  paused: boolean;
  pausedRes: HarnessBatchResult | null;
  pausedMeta: HarnessRecord | null;
  pausedApcResult: HarnessRecord | null;
  apcRunResult: HarnessRecord | null;
  contentsSeq: HarnessTransientSeq;
  activeRopeRoot: string;
  currentRound: number;
}

export async function tryExecuteHarnessPlanCacheFastPath({
  planCache,
  workspaceId,
  taskQuery,
  routineId,
  threadRole,
  domainPackId,
  topicScope,
  allowedConnectors,
  toolDeclarations,
  resolveToolDeclarations,
  bindPlanSlots,
  keyList,
  tracker,
  workerOffset,
  activeSharedBudget,
  contentsSeq,
  ropeStore,
  activeRopeRoot,
  pushContentTurn,
  effectiveExecuteCallBatch,
  activeSummary,
  activeFocusState,
  activeRecapGraph,
  activeContextIndex,
  activeCompactionState,
  stepMeta,
  repeatDetector,
  activeSpeculativeCache,
  traceSeq,
  isAborted,
  runCompaction,
  syncSeqAndRope,
  getLiveState,
  refreshRecapGraph,
  elisionTracker,
  readWorkspaceEpochSnapshot,
  scheduleOverlappedWorkspaceSync,
  onPlanCacheHit,
  onRoundCheckpoint,
  getLoopGuardState,
  getThunkStats,
  getSelfHealingSnapshot,
}: {
  planCache: ReturnType<typeof createAgenticPlanCache>;
  workspaceId: string;
  taskQuery: string;
  routineId: string;
  threadRole: string;
  domainPackId: string;
  topicScope: string;
  allowedConnectors: string[];
  toolDeclarations: HarnessToolDecl[];
  resolveToolDeclarations: RunManagedToolLoopOptions['resolveToolDeclarations'];
  bindPlanSlots: RunManagedToolLoopOptions['bindPlanSlots'];
  keyList: string[];
  tracker: unknown;
  workerOffset: number;
  activeSharedBudget: RunManagedToolLoopOptions['sharedStepBudget'] | null;
  contentsSeq: HarnessTransientSeq;
  ropeStore: Parameters<typeof appendRopeItem>[0];
  activeRopeRoot: string;
  pushContentTurn: (turn: unknown) => void;
  effectiveExecuteCallBatch: (args: HarnessRecord) => Promise<HarnessBatchResult>;
  activeSummary: string;
  activeFocusState: unknown;
  activeRecapGraph: unknown;
  activeContextIndex: unknown;
  activeCompactionState: Record<string, unknown> | null;
  stepMeta: HarnessStepMeta;
  repeatDetector: unknown;
  activeSpeculativeCache: unknown;
  traceSeq: HarnessTransientSeq;
  isAborted: () => boolean;
  runCompaction: (stage: string) => Promise<unknown>;
  syncSeqAndRope: (seq: HarnessTransientSeq, ropeRoot: string) => void;
  getLiveState: () => {
    contentsSeq: HarnessTransientSeq;
    activeRopeRoot: string;
    activeSummary: string;
    activeRecapGraph: unknown;
    activeCompactionState: Record<string, unknown> | null;
  };
  refreshRecapGraph: () => unknown;
  elisionTracker: ReturnType<typeof createTurnCheckpointElisionTracker> | null;
  readWorkspaceEpochSnapshot: (refresh?: boolean) => Promise<WorkspaceStateEpochSnapshot | null>;
  scheduleOverlappedWorkspaceSync: (args: {
    roundNum: number;
    decision: { elideWorkspaceSnapshot?: boolean } | null;
    preState: WorkspaceStateEpochSnapshot | null;
    postState: WorkspaceStateEpochSnapshot | null;
    calls: HarnessFunctionCall[];
  }) => void;
  onPlanCacheHit: RunManagedToolLoopOptions['onPlanCacheHit'];
  onRoundCheckpoint: RunManagedToolLoopOptions['onRoundCheckpoint'];
  getLoopGuardState: () => unknown;
  getThunkStats: () => unknown;
  getSelfHealingSnapshot: () => { selfHealingState: unknown; selfHealingStats: unknown };
}): Promise<ApcFastPathResult> {
  let seq = contentsSeq;
  let ropeRoot = activeRopeRoot;
  const noop = (apcRunResult: HarnessRecord | null = null): ApcFastPathResult => ({
    paused: false,
    pausedRes: null,
    pausedMeta: null,
    pausedApcResult: null,
    apcRunResult,
    contentsSeq: seq,
    activeRopeRoot: ropeRoot,
    currentRound: 0,
  });

  const apcContentsArr = seq.snapshot().toArray();
  const apcRawToolDecls =
    typeof resolveToolDeclarations === 'function'
      ? await resolveToolDeclarations({ round: 0, activeContents: apcContentsArr, currentDeclarations: toolDeclarations })
      : toolDeclarations;
  const apcAvailNames = (Array.isArray(apcRawToolDecls) ? apcRawToolDecls : [])
    .map((d: HarnessToolDecl) => String(d?.name || '').trim())
    .filter(Boolean);

  const match = planCache.lookup({
    workspaceId,
    taskQuery,
    routineId,
    threadRole,
    domainPackId,
    topicScope,
    allowedConnectors,
    availableToolNames: apcAvailNames.length ? apcAvailNames : null,
  });
  if (!match?.matched || !match.template) return noop();

  const tpl = match.template;
  const bindOut =
    typeof bindPlanSlots === 'function'
      ? await bindPlanSlots({
          template: tpl,
          taskQuery,
          topicScope,
          keys: keyList,
          cooldownTracker: tracker,
          workerOffset,
        })
      : await bindPlanTemplateSlotsWithCascade({
          template: tpl,
          taskQuery,
          topicScope,
          keys: keyList,
          cooldownTracker: tracker as Parameters<typeof bindPlanTemplateSlotsWithCascade>[0]['cooldownTracker'],
          workerOffset,
        });
  planCache.recordSlotBindResult?.({ templateId: tpl.id, ok: Boolean(bindOut?.ok) });
  if (!bindOut?.ok) return noop();

  const inst = instantiatePlanSteps(tpl, bindOut.bindings || {});
  if (
    !inst.ok ||
    inst.calls.length === 0 ||
    (activeSharedBudget && activeSharedBudget.consume && !activeSharedBudget.consume(1).allowed)
  ) {
    return noop();
  }

  const preApcSnap = seq.snapshot();
  const preApcRopeRoot = ropeRoot;
  const preApcWsState = elisionTracker ? await readWorkspaceEpochSnapshot(true) : null;
  let apcPausedRes: HarnessBatchResult | null = null;
  let apcStepFailedReason = '';
  const priorStepResults = new Map<number, unknown>();
  const concreteExecutedCalls: HarnessFunctionCall[] = [];
  const allResponseParts: HarnessResponsePart[] = [];
  const allTraceSteps: unknown[] = [];
  const hasAnyStepRefs = inst.calls.some(c => c.hasStepRefs);

  try {
    if (!hasAnyStepRefs) {
      const callsOnly = inst.calls.map(c => ({ id: c.id, name: c.name, args: c.args }));
      pushContentTurn({
        role: 'model',
        parts: callsOnly.map(c => ({ functionCall: { id: c.id, name: c.name, args: c.args } })),
      });
      const batchOut = await effectiveExecuteCallBatch({
        calls: callsOnly,
        round: 0,
        isFirstResumed: false,
        completedResponseParts: [],
        forceDecision: null,
        activeContents: seq.snapshot().toArray(),
        contentsSnapshot: seq.snapshot(),
        compactionSummary: activeSummary,
        focusState: activeFocusState,
        modelMeta: stepMeta,
        repeatDetector,
        speculativeCache: activeSpeculativeCache,
      });
      if (batchOut?.paused) {
        apcPausedRes = batchOut;
      } else {
        const parts = Array.isArray(batchOut?.responseParts) ? batchOut.responseParts : [];
        if (Array.isArray(batchOut?.traceSteps)) allTraceSteps.push(...batchOut.traceSteps);
        for (let si = 0; si < callsOnly.length; si++) {
          const resVal = parts[si]?.functionResponse?.response?.result as HarnessRecord | undefined;
          if (!parts[si] || (resVal && typeof resVal === 'object' && (resVal.error || resVal.denied || resVal.progentBlocked || resVal.dlpBlocked || resVal.ok === false))) {
            apcStepFailedReason = String(resVal?.error || `apc_step_${si}_failed`);
            break;
          }
          concreteExecutedCalls.push(callsOnly[si]);
          allResponseParts.push(parts[si]);
          priorStepResults.set(si, resVal);
        }
      }
    } else {
      for (let si = 0; si < tpl.steps.length; si++) {
        if (isAborted()) {
          apcStepFailedReason = 'aborted';
          break;
        }
        const stepDef = tpl.steps[si];
        const resolvedStep = resolvePlanStepArgs(stepDef, bindOut.bindings || {}, priorStepResults);
        if (!resolvedStep.ok) {
          apcStepFailedReason = `unresolved_step_ref:${resolvedStep.unresolvedRef || si}`;
          break;
        }
        const fc = {
          id: `apc-${tpl.id}-${si}`,
          name: stepDef.toolName,
          args: resolvedStep.args,
        };
        pushContentTurn({ role: 'model', parts: [{ functionCall: { id: fc.id, name: fc.name, args: fc.args } }] });
        const stepSnap = seq.snapshot();
        const stepOut = await effectiveExecuteCallBatch({
          calls: [fc],
          round: si,
          isFirstResumed: false,
          completedResponseParts: [],
          forceDecision: null,
          activeContents: stepSnap.toArray(),
          contentsSnapshot: stepSnap,
          compactionSummary: activeSummary,
          focusState: activeFocusState,
          modelMeta: stepMeta,
          repeatDetector,
          speculativeCache: activeSpeculativeCache,
        });
        if (stepOut?.paused) {
          apcPausedRes = stepOut;
          break;
        }
        const parts = Array.isArray(stepOut?.responseParts) ? stepOut.responseParts : [];
        if (Array.isArray(stepOut?.traceSteps)) allTraceSteps.push(...stepOut.traceSteps);
        const resVal = parts[0]?.functionResponse?.response?.result as HarnessRecord | undefined;
        if (!parts[0] || (resVal && typeof resVal === 'object' && (resVal.error || resVal.denied || resVal.progentBlocked || resVal.dlpBlocked || resVal.ok === false))) {
          apcStepFailedReason = String(resVal?.error || `apc_step_${si}_failed`);
          break;
        }
        concreteExecutedCalls.push(fc);
        allResponseParts.push(parts[0]);
        priorStepResults.set(si, resVal);
        if (si < tpl.steps.length - 1) {
          pushContentTurn({ role: 'user', parts: [parts[0]] });
        }
      }
    }
  } catch (apcErr: unknown) {
    logSwallowed('managed-agent-harness:apcExecution', apcErr);
    apcStepFailedReason = String((apcErr as { message?: unknown })?.message || 'apc_step_threw');
  }

  if (apcPausedRes?.paused) {
    return {
      paused: true,
      pausedRes: apcPausedRes,
      pausedMeta: { ...stepMeta, apcHit: true, planTemplateId: tpl.id },
      pausedApcResult: {
        hit: true,
        templateId: tpl.id,
        binderModel: bindOut.model,
        binderSource: bindOut.source,
        stepCount: concreteExecutedCalls.length,
      },
      apcRunResult: null,
      contentsSeq: seq,
      activeRopeRoot: ropeRoot,
      currentRound: 0,
    };
  }

  if (apcStepFailedReason || concreteExecutedCalls.length === 0) {
    seq = preApcSnap.thaw();
    ropeRoot = preApcRopeRoot;
    planCache.recordExecutionOutcome?.({
      templateId: tpl.id,
      ok: false,
      reason: apcStepFailedReason || 'empty_execution',
    });
    return noop();
  }

  const finalApcParts = hasAnyStepRefs ? [allResponseParts[allResponseParts.length - 1]] : allResponseParts;
  const apcRespTurn = { role: 'user', parts: finalApcParts };
  pushContentTurn(apcRespTurn);
  for (const fc of concreteExecutedCalls) {
    ropeRoot = appendRopeItem(ropeStore, ropeRoot, {
      role: 'model',
      parts: [{ functionCall: { id: fc.id, name: fc.name, args: fc.args } }],
    });
  }
  ropeRoot = appendRopeItem(ropeStore, ropeRoot, apcRespTurn);
  if (allTraceSteps.length > 0) traceSeq.push(...allTraceSteps);
  traceSeq.push({
    round: 0,
    kind: 'apc_plan_hit',
    toolName: tpl.id,
    status: 'done',
    summary: `APC template hit (${concreteExecutedCalls.length} steps bound via ${bindOut.model})`,
  });
  syncSeqAndRope(seq, ropeRoot);
  await runCompaction('post_apc_plan');
  const postCompactState = getLiveState();
  seq = postCompactState.contentsSeq;
  ropeRoot = postCompactState.activeRopeRoot;
  refreshRecapGraph();
  const liveRecapGraph = getLiveState().activeRecapGraph ?? activeRecapGraph;
  const liveSummary = postCompactState.activeSummary;
  const liveCompactionState = postCompactState.activeCompactionState;
  const roundsSaved = Math.max(1, concreteExecutedCalls.length);
  const nextRound = 1;
  const postApcWsState = elisionTracker ? await readWorkspaceEpochSnapshot(true) : preApcWsState;
  const apcElisionDecision = elisionTracker
    ? elisionTracker.evaluateRound({
        round: nextRound,
        calls: concreteExecutedCalls,
        ...(preApcWsState ? { preWorkspaceEpoch: preApcWsState.stateEpoch, preWorkspaceHash: preApcWsState.manifestHash } : {}),
        ...(postApcWsState ? { postWorkspaceEpoch: postApcWsState.stateEpoch, postWorkspaceHash: postApcWsState.manifestHash } : {}),
        ropeRootHash: ropeRoot,
        compactionSummary: liveSummary,
        focusState: activeFocusState,
      })
    : null;
  scheduleOverlappedWorkspaceSync({
    roundNum: nextRound,
    decision: apcElisionDecision,
    preState: preApcWsState,
    postState: postApcWsState,
    calls: concreteExecutedCalls,
  });
  planCache.recordExecutionOutcome?.({
    templateId: tpl.id,
    ok: true,
    roundsSaved,
  });
  const apcRunResult: HarnessRecord = {
    hit: true,
    templateId: tpl.id,
    score: match.score,
    bindings: bindOut.bindings,
    binderModel: bindOut.model,
    binderSource: bindOut.source,
    stepCount: concreteExecutedCalls.length,
    roundsSaved,
  };
  await onPlanCacheHit?.(apcRunResult);
  const cpSnap = seq.checkpoint();
  const traceSnap = traceSeq.checkpoint();
  await onRoundCheckpoint?.({
    round: nextRound,
    activeContents: cpSnap.toArray(),
    contentsSnapshot: cpSnap,
    traceSteps: traceSnap.toArray(),
    traceStepsSnapshot: traceSnap,
    transientStats: cpSnap.getStats(),
    ropeStore,
    ropeRootHash: ropeRoot,
    hashropeStats: computeRopeStats(ropeStore, ropeRoot, { mode: 'dual_write' }),
    recapGraph: liveRecapGraph,
    focusState: activeFocusState,
    contextIndex: activeContextIndex,
    compactionSummary: liveSummary,
    compactionState: liveCompactionState,
    recentCallSignatures: (repeatDetector as { getHistory?: () => unknown })?.getHistory?.() ?? [],
    loopGuardState: getLoopGuardState(),
    toolCount: concreteExecutedCalls.length,
    thunkStats: getThunkStats(),
    meta: { ...stepMeta, apcHit: true, planTemplateId: tpl.id },
    ...(apcElisionDecision ? { checkpointElision: apcElisionDecision } : {}),
    ...getSelfHealingSnapshot(),
  });

  return {
    paused: false,
    pausedRes: null,
    pausedMeta: null,
    pausedApcResult: null,
    apcRunResult,
    contentsSeq: seq,
    activeRopeRoot: ropeRoot,
    currentRound: nextRound,
  };
}
