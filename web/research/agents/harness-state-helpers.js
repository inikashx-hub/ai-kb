/**
 * Focused state/exit/recovery helpers extracted from `managed-agent-harness.ts`
 * to keep the main loop orchestrator concise and single-responsibility.
 */
import { findNextCascadeIndex, unwrapGeminiError, } from './gemini-cascade.js';
import { detectProviderForModel } from './provider-escalation.js';
export function normalizeObservedFileEpochs(fileEpochs) {
    const hasExplicitInput = Boolean(fileEpochs && typeof fileEpochs === 'object' && !Array.isArray(fileEpochs));
    const epochs = {};
    if (hasExplicitInput && fileEpochs) {
        for (const [rawKey, rawVal] of Object.entries(fileEpochs)) {
            const cleanPath = String(rawKey || '').trim().replace(/\\/g, '/').replace(/^(?:\.\/)+/, '').replace(/^\/+/, '');
            const epNum = Number(rawVal);
            if (cleanPath && Number.isFinite(epNum) && epNum >= 0) {
                epochs[cleanPath] = Math.floor(epNum);
            }
        }
    }
    return { hasExplicitInput, epochs };
}
export function createHarnessEscalationState() {
    return {
        activeTarget: null,
        failedTargetKeys: new Set(),
        reasons: [],
        taskSignature: '',
        taskBucket: '',
        usage: { inputTokens: 0, outputTokens: 0, totalTokens: 0 },
        feedbackRecorded: false,
    };
}
export function recordHarnessEscalationFeedback({ escalationAdapter, escalationState, domainPackId, lastMeta, primaryModel, pass, finalRound, overrideTarget, }) {
    if (!escalationAdapter || typeof escalationAdapter.recordFeedback !== 'function')
        return;
    if (escalationState.feedbackRecorded && pass)
        return;
    const tgt = overrideTarget || escalationState.activeTarget;
    const model = String(tgt?.model || lastMeta?.model || primaryModel);
    const provider = String(tgt?.provider || detectProviderForModel(model));
    escalationAdapter.recordFeedback({
        signature: escalationState.taskSignature || `${domainPackId || 'coding'}|general|task`,
        bucket: escalationState.taskBucket || `${domainPackId || 'coding'}|general`,
        provider,
        model,
        pass,
        inputTokens: escalationState.usage.inputTokens,
        outputTokens: escalationState.usage.outputTokens,
        totalTokens: escalationState.usage.totalTokens,
        rounds: Math.max(0, Math.round(Number(finalRound || 0))),
        escalated: Boolean(tgt || escalationState.activeTarget),
        reasons: escalationState.reasons,
    });
    if (pass)
        escalationState.feedbackRecorded = true;
}
export function buildHarnessExitPayload(state, opts = {}) {
    const { completed = true, sliced = false, loopStopped = false, pausedForApproval = false, pausedForTakeover = false, approval = undefined, round = 0, text = undefined, lastErr = undefined, meta = null, ropeRootHash = undefined, hashropeStats = undefined, contentsSnapshot = undefined, traceStepsSnapshot = undefined, transientStats = undefined, checkpointElisionStats = null, apcResult = undefined, includeCacheMetrics = false, includeSpeculativeStats = false, includeObsStats = false, includeApcStats = false, } = opts;
    return {
        completed,
        ...(sliced ? { sliced: true } : {}),
        ...(loopStopped ? { loopStopped: true } : {}),
        pausedForApproval,
        pausedForTakeover,
        ...(approval !== undefined ? { approval } : {}),
        round,
        ...(text !== undefined ? { text } : {}),
        ...(lastErr !== undefined ? { lastErr } : {}),
        meta,
        compactionSummary: state.activeSummary,
        ...(includeCacheMetrics
            ? {
                compactionState: state.activeCompactionState,
                ...(state.lastAppendOnlyCacheMetrics ? { cacheMetrics: state.lastAppendOnlyCacheMetrics } : {}),
            }
            : {}),
        ...(ropeRootHash !== undefined ? { ropeRootHash } : {}),
        ...(hashropeStats !== undefined ? { hashropeStats } : {}),
        recapGraph: state.activeRecapGraph,
        focusState: state.activeFocusState,
        dtocState: state.activeDtocState,
        dtocStats: state.activeDtocState.stats,
        contextIndex: state.activeContextIndex,
        contextPilotStats: state.activeContextIndex.stats,
        ...(contentsSnapshot !== undefined ? { contentsSnapshot } : {}),
        ...(traceStepsSnapshot !== undefined ? { traceStepsSnapshot } : {}),
        ...(transientStats !== undefined ? { transientStats } : {}),
        thunkStats: state.thunkStats,
        ...(includeSpeculativeStats ? { speculativeCacheStats: state.speculativeCacheStats } : {}),
        ...(checkpointElisionStats !== undefined ? { checkpointElisionStats } : {}),
        ...(includeObsStats ? { observationMaskStats: { ...state.observationMaskAcc } } : {}),
        ...state.selfHealingSnapshot,
        ...(includeApcStats ? { apcStats: state.apcStats } : {}),
        ...(apcResult !== undefined ? { apcResult } : {}),
        ...(state.earlyStopReason ? { earlyStopReason: state.earlyStopReason } : {}),
        ...(state.loopRecoveryAttempted ? { loopRecoveryAttempted: true } : {}),
        loopGuardState: state.loopGuardState,
        ...(state.sharedBudgetStats !== undefined ? { sharedBudgetStats: state.sharedBudgetStats } : {}),
        ...(state.lastPassingVerification !== undefined ? { lastPassingVerification: state.lastPassingVerification } : {}),
        ...(state.groundedProgress !== undefined ? { groundedProgress: state.groundedProgress } : {}),
    };
}
export function resolveNextCascadeAttemptPos({ attempts, pos, activeStep, err, primaryTimeoutCount, hasMoreModels, requestDisabledKeys, }) {
    const { errName, code, message } = unwrapGeminiError(err);
    const isTimeoutLike = errName === 'TimeoutError' ||
        errName === 'AbortError' ||
        code === 504 ||
        code === 20 ||
        /\btimeout|timed out|aborted\b/i.test(message);
    let nextPos = -1;
    if (!activeStep.isFallbackModel &&
        isTimeoutLike &&
        primaryTimeoutCount >= 2 &&
        hasMoreModels) {
        nextPos = attempts.findIndex((a, idx) => idx > pos && a.model !== activeStep.model && !requestDisabledKeys.has(a.idx));
    }
    if (nextPos === -1) {
        nextPos = findNextCascadeIndex(attempts, pos, err, requestDisabledKeys);
    }
    return nextPos;
}
export function resolveSharedBudgetStats(sharedBudget) {
    if (!sharedBudget || typeof sharedBudget.snapshot !== 'function')
        return undefined;
    return sharedBudget.snapshot();
}
export function buildPlanTemplatePayloadArgs(ctx) {
    return {
        workspaceId: ctx.workspaceId,
        taskQuery: ctx.taskQuery,
        routineId: ctx.routineId,
        threadRole: ctx.threadRole,
        domainPackId: ctx.domainPackId,
        topicScope: ctx.topicScope,
        allowedConnectors: ctx.allowedConnectors,
        executedCalls: ctx.executedCalls,
        memoryTainted: ctx.memoryTainted,
        finalSuccess: true,
        modelUsed: ctx.modelUsed,
        latencyMs: Math.max(0, Date.now() - ctx.loopStartedMs),
    };
}
//# sourceMappingURL=harness-state-helpers.js.map