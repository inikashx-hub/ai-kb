/**
 * Shared Pure-ESM Managed Agent Harness Engine (`runManagedToolLoop`).
 * Single canonical execution loop for Cloudflare Worker Durable Objects and Express:
 * - Multi-round tool execution with approval & browser-takeover pauses
 * - Durable Object slice checkpoints (`sliceRounds`) and full-history continuation
 * - Two-stage context compaction (>8KB artifact offloading + rolling LLM summary)
 * - Round-safe mid-run key/model fallback using persisted cooldowns
 */

import {
  DEFAULT_MAX_RUN_STEPS,
  DEFAULT_WORKER_ALARM_DELAY_MS,
  clampMaxRunSteps,
} from './run-state-core.mjs';
import {
  DEFAULT_COMPACTION_BYTE_THRESHOLD,
  DEFAULT_COMPACTION_MODEL,
  DEFAULT_COMPACTION_RECENT_TURNS,
  DEFAULT_COMPACTION_TURN_THRESHOLD,
  DEFAULT_OFFLOAD_THRESHOLD_BYTES,
  createRepeatCallDetector,
  planWorkerSliceExecution,
  prepareCompactedLoopContext,
} from './agent-loop-core.mjs';
import {
  DEFAULT_FALLBACK_TEXT_MODELS,
  DEFAULT_PRIMARY_TEXT_MODEL,
  buildTextModelAttemptSequence,
  createCooldownTracker,
  findNextCascadeIndex,
  resolveThinkingLevelForModel,
} from './gemini-cascade-core.mjs';

function cloneTurns(contents = []) {
  if (!Array.isArray(contents)) return [];
  return contents.map(c => ({
    role: String(c?.role || 'user'),
    parts: Array.isArray(c?.parts) ? c.parts.map(p => ({ ...p })) : [],
  }));
}

export async function runManagedToolLoop({
  keys = [],
  primaryModel = DEFAULT_PRIMARY_TEXT_MODEL,
  fallbackModels = DEFAULT_FALLBACK_TEXT_MODELS,
  requestedLevel = 'HIGH',
  workerOffset = 0,
  cooldownTracker = null,
  contents = [],
  systemInstruction = '',
  compactionSummary = '',
  toolDeclarations = [],
  resolveToolDeclarations = null,
  round = 0,
  maxRounds = DEFAULT_MAX_RUN_STEPS,
  sliceRounds = 0,
  alarmDelayMs = DEFAULT_WORKER_ALARM_DELAY_MS,
  recentCallSignatures = [],
  runId = '',
  pendingCall = null,
  remainingCalls = [],
  completedResponseParts = [],
  forceDecision = null,
  offloadThresholdBytes = DEFAULT_OFFLOAD_THRESHOLD_BYTES,
  compactionTurnThreshold = DEFAULT_COMPACTION_TURN_THRESHOLD,
  compactionByteThreshold = DEFAULT_COMPACTION_BYTE_THRESHOLD,
  compactionRecentTurns = DEFAULT_COMPACTION_RECENT_TURNS,
  saveArtifact = null,
  summarizeHistory = null,
  generateRound,
  streamFinalAnswer = null,
  executeCallBatch,
  isAborted = () => false,
  onMeta = null,
  onChunk = null,
  onModelFallback = null,
  onContextCompacted = null,
  onRoundCheckpoint = null,
  onSlicePause = null,
  onLoopGuardStop = null,
  sleepFn = null,
} = {}) {
  const tracker = cooldownTracker || createCooldownTracker();
  const keyList = Array.isArray(keys) ? keys.filter(Boolean) : [];
  if (!keyList.length) {
    throw new Error('No Gemini API keys configured');
  }
  tracker.syncKeys(keyList);

  const clampedMaxRounds = clampMaxRunSteps(maxRounds);
  const effectiveSliceRounds = Number(sliceRounds) > 0 ? Math.max(1, Math.min(8, Math.round(Number(sliceRounds)))) : 0;
  const repeatDetector = createRepeatCallDetector({ initialHistory: recentCallSignatures });

  let activeContents = cloneTurns(contents);
  let activeSummary = String(compactionSummary || '');
  let currentRound = Math.max(0, Math.round(Number(round) || 0));

  const runCompaction = async (stage = 'pre_round') => {
    const res = await prepareCompactedLoopContext({
      contents: activeContents,
      compactionSummary: activeSummary,
      runId,
      thresholdBytes: offloadThresholdBytes,
      turnThreshold: compactionTurnThreshold,
      byteThreshold: compactionByteThreshold,
      keepRecentTurns: compactionRecentTurns,
      saveArtifactFn: saveArtifact,
      summarizeFn: summarizeHistory,
    });
    activeContents = res.contents;
    activeSummary = res.compactionSummary;
    if (res.offloadedCount > 0 || res.compacted) {
      await onContextCompacted?.({
        stage,
        round: currentRound,
        offloadedCount: res.offloadedCount,
        savedBytes: res.savedBytes,
        compacted: res.compacted,
        foldedTurnCount: res.foldedTurnCount,
        compactorModel: res.compactorModel || DEFAULT_COMPACTION_MODEL,
        compactionSummary: activeSummary,
        artifacts: res.offloadedArtifacts,
      });
    }
    return res;
  };

  let lastMeta = {
    model: primaryModel,
    fallbackFrom: '',
    thinkingLevel: resolveThinkingLevelForModel(requestedLevel, primaryModel),
    requestedThinkingLevel: requestedLevel,
  };

  // Phase A: Finish any paused pending tool call batch before resuming model generation
  if (pendingCall) {
    const batchCalls = [pendingCall, ...(Array.isArray(remainingCalls) ? remainingCalls : [])];
    const batchRes = await executeCallBatch({
      calls: batchCalls,
      round: currentRound,
      isFirstResumed: true,
      completedResponseParts: Array.isArray(completedResponseParts) ? [...completedResponseParts] : [],
      forceDecision,
      activeContents,
      compactionSummary: activeSummary,
      modelMeta: lastMeta,
      repeatDetector,
    });
    if (batchRes?.paused) {
      return {
        completed: true,
        pausedForApproval: Boolean(batchRes.pausedForApproval),
        pausedForTakeover: Boolean(batchRes.pausedForTakeover),
        approval: batchRes.approval || null,
        round: currentRound,
        meta: lastMeta,
        compactionSummary: activeSummary,
      };
    }
    activeContents.push({ role: 'user', parts: batchRes?.responseParts || [] });
    await runCompaction('post_resume_batch');
    currentRound += 1;
    await onRoundCheckpoint?.({
      round: currentRound,
      activeContents: cloneTurns(activeContents),
      compactionSummary: activeSummary,
      recentCallSignatures: repeatDetector.getHistory(),
      toolCount: batchCalls.length,
      meta: lastMeta,
    });

    if (effectiveSliceRounds > 0) {
      const slicePlan = planWorkerSliceExecution({
        round: currentRound,
        maxRounds: clampedMaxRounds,
        roundsExecutedInSlice: 1,
        sliceRounds: effectiveSliceRounds,
        alarmDelayMs,
      });
      if (slicePlan.pauseForSlice && typeof onSlicePause === 'function') {
        const sliced = await onSlicePause({
          round: currentRound,
          maxRounds: clampedMaxRounds,
          slicePlan,
          activeContents: cloneTurns(activeContents),
          compactionSummary: activeSummary,
          recentCallSignatures: repeatDetector.getHistory(),
          meta: lastMeta,
        });
        if (sliced !== false) {
          return {
            completed: true,
            sliced: true,
            pausedForApproval: false,
            pausedForTakeover: false,
            round: currentRound,
            meta: lastMeta,
            compactionSummary: activeSummary,
          };
        }
      }
    }
  }

  // Phase B: Cascade across healthy/non-cooled keys and fallback models cleanly
  const attempts = buildTextModelAttemptSequence({
    keys: keyList,
    workerOffset,
    preferredKeyIndex: tracker.getPreferredKeyIndex(),
    primaryModel,
    fallbackModels,
    skippedModels: tracker.getSkippedModels(),
    cooldownPairs: tracker.getCooldownPairs(),
    disabledKeys: tracker.getDisabledKeySet(keyList),
  });

  const requestDisabledKeys = new Set();
  let primaryTimeoutCount = 0;
  let lastErr = null;
  let streamedAnswerStarted = false;
  let roundsExecutedInSlice = 0;

  let pos = 0;
  while (pos >= 0 && pos < attempts.length) {
    if (isAborted()) break;
    const step = attempts[pos];
    if (requestDisabledKeys.has(step.idx)) {
      pos += 1;
      continue;
    }
    if (step.delayMs > 0) {
      if (typeof sleepFn === 'function') {
        await sleepFn(step.delayMs, isAborted);
      } else {
        await new Promise(resolve => {
          const timer = setTimeout(resolve, step.delayMs);
          if (isAborted()) {
            clearTimeout(timer);
            resolve();
          }
        });
      }
      if (isAborted()) break;
    }

    const effectiveLevel = resolveThinkingLevelForModel(requestedLevel, step.model);
    const hasMoreModels = attempts
      .slice(pos + 1)
      .some(a => a.model !== step.model && !requestDisabledKeys.has(a.idx));
    const stepMeta = {
      model: step.model,
      fallbackFrom: step.model !== primaryModel ? primaryModel : '',
      thinkingLevel: effectiveLevel,
      requestedThinkingLevel: requestedLevel,
    };
    lastMeta = stepMeta;
    onMeta?.(stepMeta);

    try {
      for (let r = currentRound; r < clampedMaxRounds; r++) {
        if (isAborted()) break;
        await runCompaction('pre_round');

        const activeToolDecls =
          typeof resolveToolDeclarations === 'function'
            ? await resolveToolDeclarations({ round: r, activeContents, currentDeclarations: toolDeclarations })
            : toolDeclarations;

        const gen = await generateRound({
          step,
          attemptIdx: pos,
          hasMoreModels,
          primaryTimeoutCount,
          effectiveLevel,
          contents: activeContents,
          systemInstruction,
          toolDeclarations: Array.isArray(activeToolDecls) ? activeToolDecls : toolDeclarations,
          round: r,
        });

        const calls = Array.isArray(gen?.functionCalls) ? gen.functionCalls : [];
        const answerText = String(gen?.text || '');

        if (calls.length > 0 && r < clampedMaxRounds - 1) {
          const repeatVerdict = repeatDetector.checkAndRecord(calls);
          if (repeatVerdict.repeated) {
            const loopMsg = `\n\n> **Loop Guard:** ${repeatVerdict.promptMessage}`;
            const fullLoopText = `${answerText}${loopMsg}`.trim();
            streamedAnswerStarted = true;
            if (typeof onLoopGuardStop === 'function') {
              await onLoopGuardStop({
                verdict: repeatVerdict,
                round: r,
                loopMsg,
                text: fullLoopText,
                meta: stepMeta,
              });
            } else {
              onChunk?.(loopMsg);
            }
            tracker.markSuccess(step.idx);
            return {
              completed: true,
              loopStopped: true,
              pausedForApproval: false,
              pausedForTakeover: false,
              round: r,
              text: fullLoopText,
              meta: stepMeta,
              compactionSummary: activeSummary,
            };
          }

          const roundContents = [...activeContents];
          if (gen.content) {
            roundContents.push(gen.content);
          }

          const batchRes = await executeCallBatch({
            calls,
            round: r,
            isFirstResumed: false,
            completedResponseParts: [],
            forceDecision: null,
            activeContents: roundContents,
            compactionSummary: activeSummary,
            modelMeta: stepMeta,
            repeatDetector,
          });
          if (batchRes?.paused) {
            return {
              completed: true,
              pausedForApproval: Boolean(batchRes.pausedForApproval),
              pausedForTakeover: Boolean(batchRes.pausedForTakeover),
              approval: batchRes.approval || null,
              round: r,
              meta: stepMeta,
              compactionSummary: activeSummary,
            };
          }

          activeContents = [...roundContents, { role: 'user', parts: batchRes?.responseParts || [] }];
          await runCompaction('post_round');
          currentRound = r + 1;
          roundsExecutedInSlice += 1;

          await onRoundCheckpoint?.({
            round: currentRound,
            activeContents: cloneTurns(activeContents),
            compactionSummary: activeSummary,
            recentCallSignatures: repeatDetector.getHistory(),
            toolCount: calls.length,
            meta: stepMeta,
          });

          if (effectiveSliceRounds > 0) {
            const slicePlan = planWorkerSliceExecution({
              round: currentRound,
              maxRounds: clampedMaxRounds,
              roundsExecutedInSlice,
              sliceRounds: effectiveSliceRounds,
              alarmDelayMs,
            });
            if (slicePlan.pauseForSlice && typeof onSlicePause === 'function') {
              const sliced = await onSlicePause({
                round: currentRound,
                maxRounds: clampedMaxRounds,
                slicePlan,
                activeContents: cloneTurns(activeContents),
                compactionSummary: activeSummary,
                recentCallSignatures: repeatDetector.getHistory(),
                meta: stepMeta,
              });
              if (sliced !== false) {
                return {
                  completed: true,
                  sliced: true,
                  pausedForApproval: false,
                  pausedForTakeover: false,
                  round: currentRound,
                  meta: stepMeta,
                  compactionSummary: activeSummary,
                };
              }
            }
          }
          continue;
        }

        if (answerText) {
          tracker.markSuccess(step.idx);
          streamedAnswerStarted = true;
          onChunk?.(answerText);
          return {
            completed: true,
            pausedForApproval: false,
            pausedForTakeover: false,
            round: r,
            text: answerText,
            meta: stepMeta,
            compactionSummary: activeSummary,
          };
        }
        break;
      }

      if (isAborted()) break;
      let streamedText = '';
      if (typeof streamFinalAnswer === 'function') {
        streamedText = await streamFinalAnswer({
          step,
          attemptIdx: pos,
          hasMoreModels,
          primaryTimeoutCount,
          effectiveLevel,
          contents: activeContents,
          systemInstruction,
          onChunk: txt => {
            if (!txt) return;
            streamedAnswerStarted = true;
            onChunk?.(txt);
          },
        });
      }
      tracker.markSuccess(step.idx);
      return {
        completed: true,
        pausedForApproval: false,
        pausedForTakeover: false,
        round: currentRound,
        text: String(streamedText || ''),
        meta: stepMeta,
        compactionSummary: activeSummary,
      };
    } catch (err) {
      lastErr = err;
      if (isAborted() || streamedAnswerStarted) break;

      if (!step.isFallbackModel && (err?.name === 'TimeoutError' || Number(err?.status) === 504)) {
        primaryTimeoutCount += 1;
      }

      tracker.recordFailure(step, err, attempts.slice(pos + 1), requestDisabledKeys);

      let nextPos = -1;
      if (!step.isFallbackModel && (err?.name === 'TimeoutError' || Number(err?.status) === 504) && primaryTimeoutCount >= 2 && hasMoreModels) {
        nextPos = attempts.findIndex(
          (a, idx) => idx > pos && a.model !== step.model && !requestDisabledKeys.has(a.idx)
        );
      }
      if (nextPos === -1) {
        nextPos = findNextCascadeIndex(attempts, pos, err, requestDisabledKeys);
      }
      if (nextPos === -1) break;

      const nextStep = attempts[nextPos];
      await onModelFallback?.({
        round: currentRound,
        fromModel: step.model,
        toModel: nextStep.model,
        fromKeyIdx: step.idx,
        toKeyIdx: nextStep.idx,
        reason: String(err?.message || 'transient_error').slice(0, 200),
      });
      pos = nextPos;
    }
  }

  return {
    completed: false,
    pausedForApproval: false,
    pausedForTakeover: false,
    round: currentRound,
    lastErr,
    meta: lastMeta,
    compactionSummary: activeSummary,
  };
}
