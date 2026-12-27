/**
 * Shared Agent Tool-Loop State Machine for Express and Cloudflare Worker Durable Objects.
 */
import { DEFAULT_MAX_RUN_STEPS, clampMaxRunSteps, clampSliceRounds, planNextRunSlice, } from './run-state.js';
import { commonPrefixLength, computeRopeStats, createRopeStore, exportRopeDelta, fromArrayToRope, hydrateRopeFromSnapshot, } from '../data/hashrope.js';
import { createPersistentSequence, isPersistentSequence, isTransientSequence, } from '../data/transient-seq.js';
import { computeSummaryThunkKey, createPersistentThunkPool, } from '../data/persistent-thunk.js';
import { normalizeRunIfcState } from '../security/security-core.js';
import { normalizeProgentPolicy } from '../security/progent-policy.js';
import { normalizeRacState } from '../security/rac-lineage.js';
import { boundSystemInstructionPreservingTrustedPolicy, computeIsolatedCompressionBudgets, partitionTurnsForCompression, } from '../security/coma-budget.js';
import { buildOrUpdateContextGraph, normalizeContextGraph, selectContextFromGraph, } from './recap-context-graph.js';
import { normalizeFocusState } from './focus-compression.js';
import { computePrefixHash61, deduplicateConversationContextTurns, normalizeContextPilotIndex, } from './contextpilot.js';
import { normalizeSelfHealingState } from './self-healing.js';
import { logSwallowed } from '../error-log.js';
import { COMPACTION_FALLBACK_MODEL, DECLASSIFY_RUN_ARTIFACT_DECLARATION, DEFAULT_COMPACTION_BYTE_THRESHOLD, DEFAULT_COMPACTION_MODEL, DEFAULT_COMPACTION_RECENT_TURNS, DEFAULT_COMPACTION_TIMEOUT_MS, DEFAULT_COMPACTION_TURN_THRESHOLD, DEFAULT_DTOC_COMPACT_THRESHOLD_BYTES, DEFAULT_MAX_CONTEXT_INPUT_TOKENS, DEFAULT_OFFLOAD_THRESHOLD_BYTES, DEFAULT_REPEAT_THRESHOLD, DEFAULT_REPEAT_WINDOW_ROUNDS, DEFAULT_WORKER_ALARM_DELAY_MS, DEFAULT_WORKER_SLICE_ROUNDS, DTOC_TOOL_NAME, FREE_COMPACTION_MODELS, KNOWLEDGE_TRIAGE_TIERS, READ_RUN_ARTIFACT_DECLARATION, RESTORE_TOOL_OUTPUT_DECLARATION, applyKnowledgeTriageToTurns, applyRollingCompaction, buildDeterministicFallbackSummary, buildRollingSummaryPrompt, buildToolCallSignature, captureFoldedToolOutputsAsPlaceholders, classifyKnowledgeTriageTier, compactLoopContents, compressToolOutputsToPlaceholders, createDtocPointerForPayload, createRepeatCallDetector, decomposeEvidenceToRecord, estimateLoopContentsBytes, estimateTextTokens, estimateTurnTokens, evaluateRepeatToolCalls, formatStructuredFailureRecord, isDtocTool, normalizeDtocState, normalizeRepeatHistory, offloadLargeToolOutputs, renderDtocCompactionManifest, renderEvidenceRecordsSection, resolveDtocRestoration, shouldCompactLoopHistory, stableJsonArgs, DEFAULT_CYCLE_WINDOW_ROUNDS, DEFAULT_ERROR_STAGNATION_THRESHOLD, DEFAULT_LOW_GAIN_PATIENCE_ROUNDS, buildOutcomeErrorSignature, computeToolOutcomeEvidenceFingerprint, createGroundedProgressTracker, createLowGainStopTracker, createSharedRunStepBudget, createTerminationLagGuard, detectCallCycle, detectVerificationPass, normalizeLoopGuardState, withSynthesisStopNote, unwrapMessagesContainer, wrapMessagesContainer, } from './agent-loop-compaction.js';
export { COMPACTION_FALLBACK_MODEL, DECLASSIFY_RUN_ARTIFACT_DECLARATION, DEFAULT_COMPACTION_BYTE_THRESHOLD, DEFAULT_COMPACTION_MODEL, DEFAULT_COMPACTION_RECENT_TURNS, DEFAULT_COMPACTION_TIMEOUT_MS, DEFAULT_COMPACTION_TURN_THRESHOLD, DEFAULT_DTOC_COMPACT_THRESHOLD_BYTES, DEFAULT_MAX_CONTEXT_INPUT_TOKENS, DEFAULT_OFFLOAD_THRESHOLD_BYTES, DEFAULT_REPEAT_THRESHOLD, DEFAULT_REPEAT_WINDOW_ROUNDS, DEFAULT_WORKER_ALARM_DELAY_MS, DEFAULT_WORKER_SLICE_ROUNDS, DTOC_TOOL_NAME, FREE_COMPACTION_MODELS, KNOWLEDGE_TRIAGE_TIERS, READ_RUN_ARTIFACT_DECLARATION, RESTORE_TOOL_OUTPUT_DECLARATION, applyKnowledgeTriageToTurns, applyRollingCompaction, buildDeterministicFallbackSummary, buildRollingSummaryPrompt, buildToolCallSignature, captureFoldedToolOutputsAsPlaceholders, classifyKnowledgeTriageTier, compactLoopContents, compressToolOutputsToPlaceholders, createDtocPointerForPayload, createRepeatCallDetector, decomposeEvidenceToRecord, estimateLoopContentsBytes, estimateTextTokens, estimateTurnTokens, evaluateRepeatToolCalls, formatStructuredFailureRecord, isDtocTool, normalizeDtocState, normalizeRepeatHistory, offloadLargeToolOutputs, renderDtocCompactionManifest, renderEvidenceRecordsSection, resolveDtocRestoration, DEFAULT_CYCLE_WINDOW_ROUNDS, DEFAULT_ERROR_STAGNATION_THRESHOLD, DEFAULT_LOW_GAIN_PATIENCE_ROUNDS, buildOutcomeErrorSignature, computeToolOutcomeEvidenceFingerprint, createGroundedProgressTracker, createLowGainStopTracker, createSharedRunStepBudget, createTerminationLagGuard, detectCallCycle, detectVerificationPass, normalizeLoopGuardState, withSynthesisStopNote, shouldCompactLoopHistory, stableJsonArgs, };
function asRecord(value) {
    return value && typeof value === 'object' && !Array.isArray(value)
        ? value
        : null;
}
function isSmallRawLoopHistory(raw) {
    if (!Array.isArray(raw) || raw.length >= 20)
        return false;
    let estChars = 0;
    for (let i = 0; i < raw.length; i++) {
        const turn = asRecord(raw[i]);
        if (!turn || !Array.isArray(turn.parts))
            continue;
        for (let j = 0; j < turn.parts.length; j++) {
            const part = asRecord(turn.parts[j]);
            if (!part)
                continue;
            if (typeof part.text === 'string')
                estChars += part.text.length;
            else if (part.functionResponse || part.functionCall)
                estChars += 512;
            if (estChars > 24_000)
                return false;
        }
    }
    return true;
}
function normalizeRawChatMessage(m = {}, maxPartChars = 24000) {
    if (typeof m === 'string') {
        const text = m.trim().slice(0, maxPartChars);
        if (!text)
            return null;
        return { role: 'user', parts: [{ text }] };
    }
    const rec = asRecord(m);
    const role = rec?.role === 'model' ? 'model' : 'user';
    if (Array.isArray(rec?.parts) && rec.parts.length > 0) {
        const cleanParts = [];
        for (const rawPart of rec.parts) {
            const p = asRecord(rawPart);
            if (!p)
                continue;
            const out = {};
            if (typeof p.text === 'string' && p.text.trim()) {
                out.text = p.text.slice(0, maxPartChars);
            }
            const inlineRec = asRecord(p.inlineData);
            if (inlineRec &&
                typeof inlineRec.mimeType === 'string' &&
                typeof inlineRec.data === 'string' &&
                inlineRec.mimeType.trim() &&
                inlineRec.data.length > 0 &&
                inlineRec.data.length <= 12_500_000) {
                out.inlineData = {
                    mimeType: inlineRec.mimeType.trim().slice(0, 96),
                    data: inlineRec.data,
                };
            }
            if (p.functionCall)
                out.functionCall = p.functionCall;
            if (p.functionResponse)
                out.functionResponse = p.functionResponse;
            if (p.thoughtSignature)
                out.thoughtSignature = p.thoughtSignature;
            if (p.thought !== undefined)
                out.thought = p.thought;
            if (Object.keys(out).length)
                cleanParts.push(out);
        }
        if (!cleanParts.length)
            return null;
        return { role, parts: cleanParts };
    }
    const text = String(rec?.text || '').slice(0, maxPartChars);
    if (!text.trim())
        return null;
    return { role, parts: [{ text }] };
}
/**
 * Dynamically assemble conversation history by token budget instead of a fixed `.slice(-16)` clip.
 */
export function assembleTokenBudgetedMessages(rawMessages = [], { maxTokens = DEFAULT_MAX_CONTEXT_INPUT_TOKENS, maxPartChars = 24_000, summaryText = '', ropeStore = null, ropeRootHash = '', recapGraph = null, runSteps = [], taskQuery = '', useRecapGraph = true, contextIndex = null, useContextPilot = true, } = {}) {
    const budgetCap = Math.max(4096, Math.min(240_000, Number(maxTokens) || DEFAULT_MAX_CONTEXT_INPUT_TOKENS));
    const store = ropeStore || createRopeStore();
    let normalized = (Array.isArray(rawMessages) ? rawMessages : [])
        .map(m => normalizeRawChatMessage(m, maxPartChars))
        .filter((t) => Boolean(t));
    while (normalized.length && normalized[0].role === 'model')
        normalized.shift();
    while (normalized.length && normalized[normalized.length - 1].role === 'model')
        normalized.pop();
    if (!normalized.length) {
        const emptyStats = computeRopeStats(store, '', { mode: 'empty' });
        return {
            contents: [],
            droppedMessages: [],
            ropeStore: store,
            ropeRootHash: '',
            hashropeStats: emptyStats,
            recapGraph: normalizeContextGraph(recapGraph),
            contextIndex: normalizeContextPilotIndex(contextIndex),
            stats: {
                inputMessages: 0,
                keptMessages: 0,
                droppedMessages: 0,
                totalTokensEst: 0,
                usedTokensEst: 0,
                maxTokens: budgetCap,
                utilizationPct: 0,
                hasSummaryAnchor: false,
                prefixHash: emptyStats.prefixHash,
                sharedPrefixTurns: 0,
                recapPreservedErrorChains: 0,
                contextPilotDeduplicatedBlocks: 0,
                contextPilotSavedBytes: 0,
                contextPilotPrefixHash: '',
            },
        };
    }
    let activeContextIndex = normalizeContextPilotIndex(contextIndex);
    let contextPilotDeduplicatedBlocks = 0;
    let contextPilotSavedBytes = 0;
    if (useContextPilot !== false && normalized.length > 2) {
        const deduped = deduplicateConversationContextTurns(normalized, activeContextIndex);
        normalized = deduped.contents;
        activeContextIndex = deduped.contextIndex;
        contextPilotDeduplicatedBlocks = deduped.deduplicatedBlocks;
        contextPilotSavedBytes = deduped.savedBytes;
    }
    const perTurnTokens = normalized.map(estimateTurnTokens);
    const totalTokensEst = perTurnTokens.reduce((sum, t) => sum + t, 0);
    const hasExternalRope = Boolean(ropeStore || (ropeRootHash && store.get(ropeRootHash)));
    if (totalTokensEst <= budgetCap && !summaryText && !hasExternalRope) {
        const cpPrefixHash = computePrefixHash61(normalized.slice(0, Math.max(1, normalized.length - 1)));
        activeContextIndex.messagePrefixHash = cpPrefixHash;
        const emptyRopeStats = computeRopeStats(store, '', { mode: 'skipped_under_budget' });
        const builtGraphFast = useRecapGraph &&
            (recapGraph ||
                (Array.isArray(runSteps) && runSteps.length > 0) ||
                (taskQuery && totalTokensEst >= budgetCap * 0.4))
            ? buildOrUpdateContextGraph(normalized, {
                existingGraph: recapGraph,
                ropeRootHash: '',
                runSteps,
            })
            : null;
        return {
            contents: normalized,
            droppedMessages: [],
            ropeStore: store,
            ropeRootHash: '',
            hashropeStats: emptyRopeStats,
            recapGraph: builtGraphFast,
            contextIndex: activeContextIndex,
            stats: {
                inputMessages: normalized.length,
                keptMessages: normalized.length,
                droppedMessages: 0,
                totalTokensEst,
                usedTokensEst: totalTokensEst,
                maxTokens: budgetCap,
                utilizationPct: Math.min(100, Math.round((totalTokensEst / budgetCap) * 100)),
                hasSummaryAnchor: false,
                prefixHash: emptyRopeStats.prefixHash,
                sharedPrefixTurns: normalized.length,
                recapPreservedErrorChains: builtGraphFast ? builtGraphFast.errorChains.length : 0,
                contextPilotDeduplicatedBlocks,
                contextPilotSavedBytes,
                contextPilotPrefixHash: cpPrefixHash,
                comaStats: {
                    isolated: true,
                    trustedPolicyCount: 0,
                    trustedPolicyTokens: 0,
                    untrustedExternalCount: 0,
                    untrustedTokensBudget: budgetCap,
                    spoofAttemptsNeutralized: 0,
                },
            },
        };
    }
    const inputRootHash = ropeRootHash && store.get(ropeRootHash)
        ? String(ropeRootHash)
        : fromArrayToRope(store, normalized);
    const comaPartition = partitionTurnsForCompression(normalized);
    const trustedPolicyTokens = comaPartition.trustedPolicyIndices.reduce((s, idx) => s + (perTurnTokens[idx] || 0), 0);
    const comaBudgets = computeIsolatedCompressionBudgets({
        totalMaxTokens: budgetCap,
        totalMaxBytes: budgetCap * 4,
        trustedPolicyTokens,
        trustedPolicyBytes: trustedPolicyTokens * 4,
    });
    const builtGraph = useRecapGraph
        ? buildOrUpdateContextGraph(normalized, {
            existingGraph: recapGraph,
            ropeRootHash: inputRootHash,
            runSteps,
        })
        : null;
    if (totalTokensEst <= budgetCap && !summaryText) {
        const keptStats = computeRopeStats(store, inputRootHash, {
            parentRootHash: inputRootHash,
            mode: 'dual_write',
        });
        const cpPrefixHash = computePrefixHash61(normalized.slice(0, Math.max(1, normalized.length - 1)));
        activeContextIndex.messagePrefixHash = cpPrefixHash;
        return {
            contents: normalized,
            droppedMessages: [],
            ropeStore: store,
            ropeRootHash: inputRootHash,
            hashropeStats: keptStats,
            recapGraph: builtGraph,
            contextIndex: activeContextIndex,
            stats: {
                inputMessages: normalized.length,
                keptMessages: normalized.length,
                droppedMessages: 0,
                totalTokensEst,
                usedTokensEst: totalTokensEst,
                maxTokens: budgetCap,
                utilizationPct: Math.min(100, Math.round((totalTokensEst / budgetCap) * 100)),
                hasSummaryAnchor: false,
                prefixHash: keptStats.prefixHash,
                sharedPrefixTurns: normalized.length,
                recapPreservedErrorChains: builtGraph ? builtGraph.errorChains.length : 0,
                contextPilotDeduplicatedBlocks,
                contextPilotSavedBytes,
                contextPilotPrefixHash: cpPrefixHash,
                comaStats: {
                    isolated: true,
                    trustedPolicyCount: comaPartition.trustedPolicyIndices.length,
                    trustedPolicyTokens,
                    untrustedExternalCount: comaPartition.untrustedExternalIndices.length,
                    untrustedTokensBudget: comaBudgets.untrustedMaxTokens,
                    spoofAttemptsNeutralized: comaPartition.stats.spoofAttemptsDetected,
                },
            },
        };
    }
    if (useRecapGraph && builtGraph && normalized.length > 4 && !summaryText) {
        const recapSel = selectContextFromGraph({
            graph: builtGraph,
            contents: normalized,
            maxTokens: budgetCap,
            byteThreshold: budgetCap * 4,
            keepRecentTurns: 8,
            taskQuery,
            preserveErrorChains: true,
            includeSummaryAnchor: true,
            previousSummary: summaryText,
        });
        const recapContents = [...recapSel.contents];
        while (recapContents.length && recapContents[recapContents.length - 1].role === 'model') {
            recapContents.pop();
        }
        if (recapContents.length > 0) {
            const usedTokensEst = recapContents.reduce((sum, t) => sum + estimateTurnTokens(t), 0);
            const outRootHash = fromArrayToRope(store, recapContents);
            const sharedPrefixTurns = commonPrefixLength(store, inputRootHash, store, outRootHash);
            const outRopeStats = computeRopeStats(store, outRootHash, {
                parentRootHash: inputRootHash,
                mode: 'dual_write',
            });
            const cpPrefixHash = computePrefixHash61(recapContents.slice(0, Math.max(1, recapContents.length - 1)));
            activeContextIndex.messagePrefixHash = cpPrefixHash;
            const droppedMessages = recapSel.droppedIndices.map((idx) => normalized[idx]).filter(Boolean);
            return {
                contents: recapContents,
                droppedMessages,
                ropeStore: store,
                ropeRootHash: outRootHash,
                hashropeStats: outRopeStats,
                recapGraph: builtGraph,
                contextIndex: activeContextIndex,
                recapStats: recapSel.stats,
                stats: {
                    inputMessages: normalized.length,
                    keptMessages: recapContents.length,
                    droppedMessages: droppedMessages.length,
                    totalTokensEst,
                    usedTokensEst,
                    maxTokens: budgetCap,
                    utilizationPct: Math.min(100, Math.round((usedTokensEst / budgetCap) * 100)),
                    hasSummaryAnchor: droppedMessages.length > 0,
                    prefixHash: outRopeStats.prefixHash,
                    sharedPrefixTurns,
                    recapPreservedErrorChains: recapSel.preservedErrorChainIds.length,
                    contextPilotDeduplicatedBlocks,
                    contextPilotSavedBytes,
                    contextPilotPrefixHash: cpPrefixHash,
                    comaStats: recapSel.stats?.comaStats || {
                        isolated: true,
                        trustedPolicyCount: comaPartition.trustedPolicyIndices.length,
                        trustedPolicyTokens,
                        untrustedExternalCount: comaPartition.untrustedExternalIndices.length,
                        untrustedTokensBudget: comaBudgets.untrustedMaxTokens,
                        spoofAttemptsNeutralized: comaPartition.stats.spoofAttemptsDetected,
                    },
                },
            };
        }
    }
    const firstTurn = normalized[0];
    const firstTokens = perTurnTokens[0];
    let runningTokens = firstTokens;
    const cleanSummary = String(summaryText || '').trim();
    const summaryTurn = cleanSummary
        ? {
            role: 'model',
            parts: [
                {
                    text: cleanSummary.includes('<session-summary>')
                        ? cleanSummary
                        : `<session-summary>\n${cleanSummary}\n</session-summary>`,
                },
            ],
        }
        : null;
    const summaryTokens = summaryTurn ? estimateTurnTokens(summaryTurn) : 960;
    runningTokens += summaryTokens;
    // COMA: reserve tokens for middle trusted_policy turns BEFORE allocating tail window
    const midPolicyIndices = comaPartition.trustedPolicyIndices.filter(idx => idx > 0);
    const midPolicyIndexSet = new Set(midPolicyIndices);
    const midPolicyTokens = midPolicyIndices.reduce((s, idx) => s + (perTurnTokens[idx] || 0), 0);
    runningTokens += midPolicyTokens;
    let startIdx = normalized.length - 1;
    // Trusted policy indices are already reserved in midPolicyTokens; avoid double-counting them in tailTokens
    let tailTokens = midPolicyIndexSet.has(startIdx) ? 0 : perTurnTokens[startIdx];
    let untrustedTailTokens = comaPartition.classifications[startIdx]?.isUntrustedExternal ? perTurnTokens[startIdx] : 0;
    while (startIdx > 1) {
        const candIdx = startIdx - 1;
        const isCandMidPolicy = midPolicyIndexSet.has(candIdx);
        const nextTokens = isCandMidPolicy ? 0 : perTurnTokens[candIdx];
        const isCandUntrusted = Boolean(comaPartition.classifications[candIdx]?.isUntrustedExternal);
        if (runningTokens + tailTokens + nextTokens > budgetCap) {
            break;
        }
        if (isCandUntrusted && untrustedTailTokens + perTurnTokens[candIdx] > comaBudgets.untrustedMaxTokens) {
            break;
        }
        startIdx = candIdx;
        tailTokens += nextTokens;
        if (isCandUntrusted)
            untrustedTailTokens += perTurnTokens[candIdx];
    }
    const isFnRespTurn = (t) => Array.isArray(t?.parts) && t.parts.some((p) => Boolean(p?.functionResponse));
    const isFnCallTurn = (t) => Array.isArray(t?.parts) && t.parts.some((p) => Boolean(p?.functionCall));
    if (startIdx > 1 && isFnRespTurn(normalized[startIdx])) {
        const prevIdx = startIdx - 1;
        const prevTokens = midPolicyIndexSet.has(prevIdx) ? 0 : perTurnTokens[prevIdx];
        if (startIdx > 1 &&
            isFnCallTurn(normalized[prevIdx]) &&
            runningTokens + tailTokens + prevTokens <= budgetCap) {
            startIdx = prevIdx;
            tailTokens += prevTokens;
        }
        else {
            while (startIdx < normalized.length - 1 && isFnRespTurn(normalized[startIdx])) {
                if (!midPolicyIndexSet.has(startIdx)) {
                    tailTokens = Math.max(0, tailTokens - perTurnTokens[startIdx]);
                }
                startIdx += 1;
            }
        }
    }
    const tailTurns = normalized.slice(startIdx);
    const preservedMidPolicyTurns = midPolicyIndices.filter(idx => idx < startIdx).map(idx => normalized[idx]);
    const droppedMessages = startIdx > 1
        ? normalized.slice(1, startIdx).filter((_, offset) => {
            const origIdx = 1 + offset;
            return !comaPartition.classifications[origIdx]?.isTrustedPolicy;
        })
        : [];
    const contents = [];
    const pushAlternating = (turn) => {
        if (!turn || !Array.isArray(turn.parts) || !turn.parts.length)
            return;
        if (contents.length > 0 && contents[contents.length - 1].role === turn.role) {
            contents.push({
                role: turn.role === 'user' ? 'model' : 'user',
                parts: [{ text: 'Continuing conversation with preserved policy constraints.' }],
            });
        }
        contents.push(turn);
    };
    pushAlternating(firstTurn);
    for (const pt of preservedMidPolicyTurns) {
        pushAlternating(pt);
    }
    if (summaryTurn && tailTurns[0]?.role === 'user') {
        pushAlternating(summaryTurn);
    }
    else if (droppedMessages.length > 0 && tailTurns[0]?.role === 'user') {
        const remainingBudgetChars = Math.max(400, (budgetCap - firstTokens - midPolicyTokens - tailTokens - 40) * 3.4);
        const autoSummary = buildDeterministicFallbackSummary({ middleTurns: droppedMessages });
        pushAlternating({
            role: 'model',
            parts: [
                {
                    text: cleanSummary || (autoSummary.length > remainingBudgetChars ? `${autoSummary.slice(0, remainingBudgetChars)}\n</session-summary>` : autoSummary),
                },
            ],
        });
    }
    else if (tailTurns[0]?.role === 'model' && (droppedMessages.length > 0 || summaryTurn)) {
        if (contents[contents.length - 1]?.role !== 'model') {
            pushAlternating({
                role: 'model',
                parts: [{ text: 'Continuing conversation within active context budget.' }],
            });
        }
        const remainingBudgetChars = Math.max(400, (budgetCap - firstTokens - midPolicyTokens - tailTokens - 60) * 3.4);
        const autoSummary = buildDeterministicFallbackSummary({ middleTurns: droppedMessages });
        pushAlternating({
            role: 'user',
            parts: [
                {
                    text: cleanSummary || (autoSummary.length > remainingBudgetChars ? `${autoSummary.slice(0, remainingBudgetChars)}\n</session-summary>` : autoSummary),
                },
            ],
        });
    }
    for (const tt of tailTurns) {
        pushAlternating(tt);
    }
    const SYNTHETIC_BRIDGE_TEXTS = new Set([
        'Continuing conversation with preserved policy constraints.',
        'Continuing conversation within active context budget.',
    ]);
    while (contents.length > 0) {
        const last = contents[contents.length - 1];
        const isSyntheticBridge = last.parts?.length === 1 &&
            typeof last.parts[0]?.text === 'string' &&
            SYNTHETIC_BRIDGE_TEXTS.has(last.parts[0].text);
        if (last.role === 'model' || (contents.length > 1 && isSyntheticBridge)) {
            contents.pop();
        }
        else {
            break;
        }
    }
    const usedTokensEst = contents.reduce((sum, t) => sum + estimateTurnTokens(t), 0);
    const outRootHash = fromArrayToRope(store, contents);
    const sharedPrefixTurns = commonPrefixLength(store, inputRootHash, store, outRootHash);
    const outRopeStats = computeRopeStats(store, outRootHash, {
        parentRootHash: inputRootHash,
        mode: 'dual_write',
    });
    const cpPrefixHash = computePrefixHash61(contents.slice(0, Math.max(1, contents.length - 1)));
    activeContextIndex.messagePrefixHash = cpPrefixHash;
    return {
        contents,
        droppedMessages,
        ropeStore: store,
        ropeRootHash: outRootHash,
        hashropeStats: outRopeStats,
        contextIndex: activeContextIndex,
        stats: {
            inputMessages: normalized.length,
            keptMessages: contents.length,
            droppedMessages: droppedMessages.length,
            totalTokensEst,
            usedTokensEst,
            maxTokens: budgetCap,
            utilizationPct: Math.min(100, Math.round((usedTokensEst / budgetCap) * 100)),
            hasSummaryAnchor: droppedMessages.length > 0 || Boolean(summaryTurn),
            prefixHash: outRopeStats.prefixHash,
            sharedPrefixTurns,
            contextPilotDeduplicatedBlocks,
            contextPilotSavedBytes,
            contextPilotPrefixHash: cpPrefixHash,
            comaStats: {
                isolated: true,
                trustedPolicyCount: comaPartition.trustedPolicyIndices.length,
                preservedMidPolicyCount: preservedMidPolicyTurns.length,
                trustedPolicyTokens,
                untrustedExternalCount: comaPartition.untrustedExternalIndices.length,
                untrustedTokensBudget: comaBudgets.untrustedMaxTokens,
                untrustedTokensUsed: untrustedTailTokens,
                spoofAttemptsNeutralized: comaPartition.stats.spoofAttemptsDetected,
            },
        },
    };
}
async function runBoundedSummarize(fn, timeoutMs) {
    const capMs = Math.max(50, Math.min(DEFAULT_COMPACTION_TIMEOUT_MS, Number(timeoutMs) || 8000));
    const controller = typeof AbortController === 'function' ? new AbortController() : null;
    let timer = null;
    try {
        const timeoutPromise = new Promise((_, reject) => {
            timer = setTimeout(() => {
                if (controller && !controller.signal.aborted) {
                    controller.abort();
                }
                const err = new Error(`ReCAP bounded compaction timeout after ${capMs}ms`);
                err.name = 'CompactionTimeoutError';
                reject(err);
            }, capMs);
        });
        return await Promise.race([
            Promise.resolve().then(() => fn(controller?.signal)),
            timeoutPromise,
        ]);
    }
    finally {
        if (timer)
            clearTimeout(timer);
    }
}
function appendDtocManifestToSummary(summaryStr = '', manifestMarkdown = '') {
    const manifest = String(manifestMarkdown || '').trim();
    const base = String(summaryStr || '').trim();
    if (!manifest)
        return base;
    if (base.includes('<dtoc-placeholders')) {
        return base.replace(/<dtoc-placeholders\b[\s\S]*?<\/dtoc-placeholders>/i, manifest);
    }
    if (/<\/session-summary>/i.test(base)) {
        return base.replace(/<\/session-summary>/i, `\n\n${manifest}\n</session-summary>`);
    }
    if (!base) {
        return `<session-summary>\n${manifest}\n</session-summary>`;
    }
    return `<session-summary>\n${base}\n\n${manifest}\n</session-summary>`;
}
function appendEvidenceRecordsToSummary(summaryStr = '', evidenceSection = '') {
    const section = String(evidenceSection || '').trim();
    const base = String(summaryStr || '').trim();
    if (!section)
        return base;
    if (base.includes('<evidence-records')) {
        return base.replace(/<evidence-records\b[\s\S]*?<\/evidence-records>/i, section);
    }
    if (/<\/session-summary>/i.test(base)) {
        return base.replace(/<\/session-summary>/i, `\n\n${section}\n</session-summary>`);
    }
    if (!base) {
        return `<session-summary>\n${section}\n</session-summary>`;
    }
    return `<session-summary>\n${base}\n\n${section}\n</session-summary>`;
}
function replaceSummaryAnchorInTurns(turns = [], summaryText = '') {
    if (!Array.isArray(turns) || !summaryText)
        return turns;
    let replaced = false;
    return turns.map((rawTurn) => {
        const t = asRecord(rawTurn);
        const firstPart = t && Array.isArray(t.parts) ? asRecord(t.parts[0]) : null;
        if (!replaced && firstPart && typeof firstPart.text === 'string' && firstPart.text.includes('<session-summary>')) {
            replaced = true;
            return { ...t, parts: [{ text: summaryText }] };
        }
        return rawTurn;
    });
}
/**
 * Full two-stage pre-round / pre-checkpoint compactor:
 * Stage 1: Replace >8KB tool outputs with reversible DTOC placeholders (`[[DTOC:...]]` + `[[OFFLOAD:...]]`).
 * Stage 2: ReCAP persistent context graph selection + optional bounded rolling LLM summary + DTOC capture of folded turns.
 */
export async function prepareCompactedLoopContext({ contents = [], contentsSeq = null, compactionSummary = '', runId = '', workspaceId = 'default', thresholdBytes = DEFAULT_OFFLOAD_THRESHOLD_BYTES, turnThreshold = DEFAULT_COMPACTION_TURN_THRESHOLD, byteThreshold = DEFAULT_COMPACTION_BYTE_THRESHOLD, keepRecentTurns = DEFAULT_COMPACTION_RECENT_TURNS, nextIdFn = null, saveArtifactFn = null, summarizeFn = null, ropeStore = null, ropeRootHash = '', thunkPool = null, onQuotaCharge = null, recapGraph = null, runSteps = [], taskQuery = '', compactionMode = 'auto', compactionTimeoutMs = 8000, maxTokens = DEFAULT_MAX_CONTEXT_INPUT_TOKENS, dtocState = null, dtocCompactMinBytes = DEFAULT_DTOC_COMPACT_THRESHOLD_BYTES, round = 0, compactionState = null, appendOnlyCompactFn = null, rawContents = null, } = {}) {
    const store = ropeStore || createRopeStore();
    const pool = thunkPool && typeof thunkPool.resolveSummary === 'function'
        ? thunkPool
        : createPersistentThunkPool({ onQuotaCharge });
    let activeDtocState = normalizeDtocState(dtocState);
    const offloadRes = offloadLargeToolOutputs(contents, {
        thresholdBytes,
        runId,
        workspaceId,
        nextIdFn,
        dtocState: activeDtocState,
        round,
    });
    activeDtocState = normalizeDtocState(offloadRes.dtocState);
    let offloadDeduplicatedCount = Number(offloadRes.deduplicatedCount || 0);
    let offloadCreditsCharged = 0;
    const persistArtifactBatch = async (arts = []) => {
        if (!arts.length || typeof saveArtifactFn !== 'function')
            return;
        for (const art of arts) {
            const contentKey = `${String(workspaceId || 'default')}:${art.contentHash || art.artifactId}`;
            const offRes = await pool.resolveOffload({
                contentKey,
                byteWeight: art.bytes,
                creditCost: 1,
                saveFn: async () => saveArtifactFn(art),
            });
            if (offRes.hit)
                offloadDeduplicatedCount += 1;
            else
                offloadCreditsCharged += Number(offRes.creditCharged || 0);
        }
    };
    await persistArtifactBatch(offloadRes.artifacts);
    let activeContents = offloadRes.contents;
    const { isWrapped, container, messages: offloadedMsgs } = unwrapMessagesContainer(activeContents);
    let activeSeq = (!offloadRes.offloadedCount && contentsSeq)
        ? (isTransientSequence(contentsSeq) ? contentsSeq.snapshot?.() ?? createPersistentSequence(offloadedMsgs) : contentsSeq)
        : createPersistentSequence(offloadedMsgs);
    let activeRopeRoot = (!offloadRes.offloadedCount && ropeRootHash && store.get(ropeRootHash))
        ? ropeRootHash
        : fromArrayToRope(store, offloadedMsgs);
    const activeRecapGraph = buildOrUpdateContextGraph(offloadedMsgs, {
        existingGraph: recapGraph,
        runId,
        ropeRootHash: activeRopeRoot,
        runSteps,
    });
    let activeSummary = String(compactionSummary || '');
    let compacted = false;
    let compactorModel = '';
    let foldedTurnCount = 0;
    let summaryThunkKey = '';
    let summaryThunkHit = false;
    let compactionCreditCharged = 0;
    let recapUsed = false;
    let llmCompactionSkipped = false;
    let llmFallbackToRecap = false;
    let preservedErrorChainIds = [];
    let recapStats = null;
    let rolledComaStats = null;
    let triageStats = null;
    const dtocFoldedArtifacts = [];
    let dtocCompactedPlaceholdersCount = 0;
    let dtocManifest = '';
    let activeCompactionState = compactionState && typeof compactionState === 'object' ? compactionState : null;
    let appendOnlyCacheMetrics = null;
    let appendOnlyHistoryResetReason = null;
    const applyDtocFoldCapture = async (foldedTurns = [], baseSummary = '', targetTurns = []) => {
        if (!Array.isArray(foldedTurns) || !foldedTurns.length) {
            return { summary: baseSummary, turns: targetTurns };
        }
        const foldedCap = captureFoldedToolOutputsAsPlaceholders({
            foldedTurns,
            allTurns: offloadedMsgs,
            dtocState: activeDtocState,
            workspaceId,
            runId,
            round,
            minBytes: dtocCompactMinBytes,
            nextIdFn,
        });
        activeDtocState = normalizeDtocState(foldedCap.dtocState);
        const ephemeralMinBytes = Math.min(Math.max(120, Number(dtocCompactMinBytes) || DEFAULT_DTOC_COMPACT_THRESHOLD_BYTES), 200);
        const triage = applyKnowledgeTriageToTurns(foldedTurns, {
            dtocState: activeDtocState,
            workspaceId,
            runId,
            round,
            ephemeralOffloadMinBytes: ephemeralMinBytes,
            nextIdFn,
            offloadEphemeral: true,
        });
        activeDtocState = normalizeDtocState(triage.dtocState);
        triageStats = {
            ...(triageStats || {}),
            ...triage.stats,
            evidenceRecords: triage.evidenceRecords,
        };
        const existingArtifactIds = new Set(foldedCap.artifacts.map((a) => a.artifactId));
        const extraArtifacts = triage.dtocArtifacts.filter((a) => a && !existingArtifactIds.has(a.artifactId));
        const combinedArtifacts = [...foldedCap.artifacts, ...extraArtifacts];
        if (combinedArtifacts.length > 0) {
            await persistArtifactBatch(combinedArtifacts);
            dtocFoldedArtifacts.push(...combinedArtifacts);
        }
        const allPlaceholderIds = Array.from(new Set([
            ...foldedCap.placeholderIds,
            ...triage.offloadedEphemeral.map((o) => String(o.placeholderId || '')).filter(Boolean),
        ]));
        dtocCompactedPlaceholdersCount += allPlaceholderIds.length;
        const combinedManifest = allPlaceholderIds.length
            ? renderDtocCompactionManifest(activeDtocState, allPlaceholderIds)
            : foldedCap.manifestMarkdown;
        let mergedSummary = baseSummary;
        if (triage.evidenceRecords.length > 0 && !mergedSummary.includes('<evidence-records')) {
            const evidenceSection = renderEvidenceRecordsSection(triage.evidenceRecords, 1200);
            if (evidenceSection) {
                mergedSummary = appendEvidenceRecordsToSummary(mergedSummary, evidenceSection);
            }
        }
        if (combinedManifest) {
            dtocManifest = combinedManifest;
            mergedSummary = appendDtocManifestToSummary(mergedSummary, combinedManifest);
        }
        if (mergedSummary !== baseSummary) {
            const mergedTurns = replaceSummaryAnchorInTurns(targetTurns, mergedSummary);
            return { summary: mergedSummary, turns: mergedTurns };
        }
        return { summary: baseSummary, turns: targetTurns };
    };
    const mode = String(compactionMode || 'auto').trim().toLowerCase();
    const useAppendOnlyWatermark = mode === 'append_only_watermark' && typeof appendOnlyCompactFn === 'function';
    const check = shouldCompactLoopHistory(activeContents, { turnThreshold, byteThreshold });
    if (useAppendOnlyWatermark) {
        const rawSource = Array.isArray(rawContents) && rawContents.length > 0 ? rawContents : offloadedMsgs;
        const keepCount = Math.max(4, Math.min(24, Number(keepRecentTurns) || DEFAULT_COMPACTION_RECENT_TURNS));
        const maxEntries = Math.max(keepCount + 4, Number(turnThreshold) || DEFAULT_COMPACTION_TURN_THRESHOLD);
        const watermarkStride = Math.max(2, Math.floor(maxEntries / 4));
        const aoRes = await appendOnlyCompactFn(rawSource, {
            state: activeCompactionState,
            maxEntries,
            keepTailEntries: keepCount,
            watermarkStride,
            maxChars: Math.max(48_000, Number(byteThreshold) || DEFAULT_COMPACTION_BYTE_THRESHOLD),
        });
        if (aoRes && Array.isArray(aoRes.contents)) {
            activeCompactionState = aoRes.compactionState || activeCompactionState;
            appendOnlyCacheMetrics = aoRes.cacheMetrics || null;
            appendOnlyHistoryResetReason = aoRes.historyResetReason || null;
            if (aoRes.compacted || aoRes.contents.length !== offloadedMsgs.length || offloadRes.offloadedCount > 0) {
                activeContents = wrapMessagesContainer(aoRes.contents, { isWrapped, container });
                activeSeq = createPersistentSequence(aoRes.contents);
                activeRopeRoot = fromArrayToRope(store, aoRes.contents);
            }
            if (aoRes.compactionSummary) {
                activeSummary = String(aoRes.compactionSummary);
            }
            compacted = Boolean(aoRes.compacted);
            foldedTurnCount = Number(aoRes.foldedTurnCount || 0);
            compactorModel = 'append-only-watermark';
            llmCompactionSkipped = true;
        }
    }
    else if (check.shouldCompact) {
        const keepCount = Math.max(4, Math.min(24, Number(keepRecentTurns) || DEFAULT_COMPACTION_RECENT_TURNS));
        const usePureRecap = mode === 'recap_graph' || mode === 'recap' || (mode === 'auto' && typeof summarizeFn !== 'function');
        if (usePureRecap || mode === 'recap_hybrid') {
            const recapSel = selectContextFromGraph({
                graph: activeRecapGraph,
                contents: offloadedMsgs,
                maxTokens,
                byteThreshold,
                keepRecentTurns: keepCount,
                taskQuery,
                preserveErrorChains: true,
                preserveArtifacts: true,
                includeSummaryAnchor: true,
                previousSummary: activeSummary,
            });
            recapUsed = true;
            preservedErrorChainIds = recapSel.preservedErrorChainIds;
            recapStats = recapSel.stats;
            const droppedTurns = recapSel.droppedIndices.map((idx) => offloadedMsgs[idx]).filter(Boolean);
            const droppedBytes = droppedTurns.reduce((sum, t) => {
                try {
                    return sum + JSON.stringify(t).length;
                }
                catch (err) {
                    logSwallowed('agent-loop:estimateDroppedTurnBytes', err);
                    return sum + 256;
                }
            }, 0);
            let llmAnchorText = '';
            const shouldTryHybridLlm = !usePureRecap &&
                mode === 'recap_hybrid' &&
                typeof summarizeFn === 'function' &&
                droppedTurns.length > 3 &&
                droppedBytes > 2400;
            if (!shouldTryHybridLlm) {
                llmCompactionSkipped = true;
                compactorModel = 'recap-context-graph';
            }
            else {
                summaryThunkKey = computeSummaryThunkKey({
                    previousSummary: activeSummary,
                    middleTurns: droppedTurns,
                });
                const prompt = buildRollingSummaryPrompt({ previousSummary: activeSummary, middleTurns: droppedTurns });
                try {
                    const sumOut = await pool.resolveSummary({
                        summaryKey: summaryThunkKey,
                        creditCost: 1,
                        byteWeight: droppedBytes,
                        quotaSpec: { kind: 'compaction', model: DEFAULT_COMPACTION_MODEL },
                        computeFn: () => runBoundedSummarize(async (signal) => {
                            const res = await summarizeFn({
                                prompt,
                                models: [...FREE_COMPACTION_MODELS],
                                summaryKey: summaryThunkKey,
                                creditKey: `compaction:${summaryThunkKey}`,
                                signal,
                            });
                            if (typeof res === 'string') {
                                const txt = res.trim();
                                return txt ? { text: txt, model: DEFAULT_COMPACTION_MODEL } : null;
                            }
                            if (res && (typeof res.text === 'string' || typeof res.summary === 'string')) {
                                const txt = String(res.text ?? res.summary ?? '').trim();
                                return txt ? { text: txt, model: String(res.model || DEFAULT_COMPACTION_MODEL) } : null;
                            }
                            return null;
                        }, compactionTimeoutMs),
                    });
                    summaryThunkHit = Boolean(sumOut.hit);
                    compactionCreditCharged = Number(sumOut.creditCharged || 0);
                    if (sumOut.value && typeof sumOut.value.text === 'string' && sumOut.value.text.trim()) {
                        llmAnchorText = sumOut.value.text.trim();
                        compactorModel = String(sumOut.value.model || DEFAULT_COMPACTION_MODEL);
                    }
                    else {
                        llmFallbackToRecap = true;
                        compactorModel = 'recap-context-graph';
                    }
                }
                catch (err) {
                    logSwallowed('agent-loop:compactionSummarizeRecap', err);
                    llmFallbackToRecap = true;
                    compactorModel = 'recap-context-graph';
                }
            }
            if (recapSel.compacted) {
                let finalSelectedContents = recapSel.contents;
                let finalSummary = recapSel.anchorSummary;
                if (llmAnchorText) {
                    const normalizedLlm = llmAnchorText.includes('<session-summary>')
                        ? llmAnchorText
                        : `<session-summary>\n${llmAnchorText}\n</session-summary>`;
                    finalSummary = normalizedLlm;
                    finalSelectedContents = replaceSummaryAnchorInTurns(recapSel.contents, normalizedLlm);
                }
                const dtocApplied = await applyDtocFoldCapture(droppedTurns, finalSummary, finalSelectedContents);
                finalSummary = dtocApplied.summary;
                finalSelectedContents = dtocApplied.turns;
                activeContents = wrapMessagesContainer(finalSelectedContents, { isWrapped, container });
                activeSeq = createPersistentSequence(finalSelectedContents);
                activeRopeRoot = fromArrayToRope(store, finalSelectedContents);
                activeSummary = finalSummary;
                compacted = true;
                foldedTurnCount = recapSel.droppedIndices.length;
            }
        }
        else {
            const middleTurns = offloadedMsgs.slice(1, Math.max(1, offloadedMsgs.length - keepCount));
            summaryThunkKey = computeSummaryThunkKey({
                previousSummary: activeSummary,
                middleTurns,
            });
            let summaryText = '';
            if (typeof summarizeFn === 'function' && middleTurns.length > 0) {
                const prompt = buildRollingSummaryPrompt({ previousSummary: activeSummary, middleTurns });
                try {
                    const sumOut = await pool.resolveSummary({
                        summaryKey: summaryThunkKey,
                        creditCost: 1,
                        byteWeight: check.totalBytes,
                        quotaSpec: { kind: 'compaction', model: DEFAULT_COMPACTION_MODEL },
                        computeFn: () => runBoundedSummarize(async (signal) => {
                            const res = await summarizeFn({
                                prompt,
                                models: [...FREE_COMPACTION_MODELS],
                                summaryKey: summaryThunkKey,
                                creditKey: `compaction:${summaryThunkKey}`,
                                signal,
                            });
                            if (typeof res === 'string') {
                                const txt = res.trim();
                                return txt ? { text: txt, model: DEFAULT_COMPACTION_MODEL } : null;
                            }
                            if (res && (typeof res.text === 'string' || typeof res.summary === 'string')) {
                                const txt = String(res.text ?? res.summary ?? '').trim();
                                return txt ? { text: txt, model: String(res.model || DEFAULT_COMPACTION_MODEL) } : null;
                            }
                            return null;
                        }, compactionTimeoutMs),
                    });
                    summaryThunkHit = Boolean(sumOut.hit);
                    compactionCreditCharged = Number(sumOut.creditCharged || 0);
                    if (sumOut.value && typeof sumOut.value.text === 'string' && sumOut.value.text.trim()) {
                        summaryText = sumOut.value.text.trim();
                        compactorModel = String(sumOut.value.model || DEFAULT_COMPACTION_MODEL);
                    }
                    else {
                        llmFallbackToRecap = true;
                    }
                }
                catch (err) {
                    logSwallowed('agent-loop:compactionSummarizeFallback', err);
                    llmFallbackToRecap = true;
                }
            }
            if (!summaryText && llmFallbackToRecap) {
                const recapSel = selectContextFromGraph({
                    graph: activeRecapGraph,
                    contents: offloadedMsgs,
                    maxTokens,
                    byteThreshold,
                    keepRecentTurns: keepCount,
                    taskQuery,
                    preserveErrorChains: true,
                    preserveArtifacts: true,
                    includeSummaryAnchor: true,
                    previousSummary: activeSummary,
                });
                recapUsed = true;
                compactorModel = 'recap-context-graph';
                preservedErrorChainIds = recapSel.preservedErrorChainIds;
                recapStats = recapSel.stats;
                if (recapSel.compacted) {
                    const droppedTurns = recapSel.droppedIndices.map((idx) => offloadedMsgs[idx]).filter(Boolean);
                    const dtocApplied = await applyDtocFoldCapture(droppedTurns, recapSel.anchorSummary, recapSel.contents);
                    activeContents = wrapMessagesContainer(dtocApplied.turns, { isWrapped, container });
                    activeSeq = createPersistentSequence(dtocApplied.turns);
                    activeRopeRoot = fromArrayToRope(store, dtocApplied.turns);
                    activeSummary = dtocApplied.summary;
                    compacted = true;
                    foldedTurnCount = recapSel.droppedIndices.length;
                }
            }
            else {
                const rolled = applyRollingCompaction({
                    contents: activeContents,
                    contentsSeq: activeSeq,
                    previousSummary: activeSummary,
                    summaryText,
                    keepRecentTurns: keepCount,
                    ropeStore: store,
                    ropeRootHash: activeRopeRoot,
                });
                rolledComaStats = rolled.comaStats || null;
                if (rolled.triageStats)
                    triageStats = rolled.triageStats;
                if (rolled.compacted) {
                    const { messages: rolledMsgs } = unwrapMessagesContainer(rolled.contents);
                    const dtocApplied = await applyDtocFoldCapture(middleTurns, rolled.compactionSummary, rolledMsgs);
                    activeContents = wrapMessagesContainer(dtocApplied.turns, { isWrapped, container });
                    activeSummary = dtocApplied.summary;
                    compacted = true;
                    foldedTurnCount = rolled.foldedTurnCount;
                    activeSeq = createPersistentSequence(dtocApplied.turns);
                    activeRopeRoot = fromArrayToRope(store, dtocApplied.turns);
                }
                else {
                    activeContents = rolled.contents;
                    activeSummary = rolled.compactionSummary;
                    compacted = rolled.compacted;
                    foldedTurnCount = rolled.foldedTurnCount;
                    activeRopeRoot = rolled.ropeRootHash;
                    if (rolled.contentsSeq)
                        activeSeq = rolled.contentsSeq;
                }
                if (!compactorModel)
                    compactorModel = 'recap-context-graph';
            }
        }
    }
    const finalPartitionStats = partitionTurnsForCompression(unwrapMessagesContainer(activeContents).messages).stats;
    return {
        contents: activeContents,
        contentsSeq: activeSeq,
        transientStats: activeSeq.getStats(),
        compactionSummary: activeSummary,
        offloadedArtifacts: offloadRes.artifacts,
        dtocFoldedArtifacts,
        dtocState: activeDtocState,
        dtocCompactedPlaceholdersCount,
        dtocManifest,
        offloadedCount: offloadRes.offloadedCount,
        offloadDeduplicatedCount,
        savedBytes: offloadRes.savedBytes,
        compacted,
        foldedTurnCount,
        compactorModel,
        summaryThunkKey,
        summaryThunkHit,
        compactionCreditCharged,
        creditsCharged: offloadCreditsCharged + compactionCreditCharged,
        thunkStats: pool.getStats(),
        ropeStore: store,
        ropeRootHash: activeRopeRoot,
        hashropeStats: computeRopeStats(store, activeRopeRoot, { mode: 'dual_write' }),
        recapGraph: activeRecapGraph,
        recapStats: recapStats || {
            totalNodes: activeRecapGraph.nodes.length,
            keptNodes: activeRecapGraph.nodes.length,
            droppedNodes: 0,
            preservedErrorChains: activeRecapGraph.errorChains.length,
            edgeCount: activeRecapGraph.edges.length,
            llmCalls: compactorModel && compactorModel !== 'recap-context-graph' ? 1 : 0,
        },
        recapUsed,
        llmCompactionSkipped,
        llmFallbackToRecap,
        preservedErrorChainIds,
        comaStats: recapStats?.comaStats || rolledComaStats || { ...finalPartitionStats, isolated: true, policyFloorProtected: true },
        triageStats,
        compactionState: activeCompactionState,
        cacheMetrics: appendOnlyCacheMetrics,
        historyResetReason: appendOnlyHistoryResetReason,
    };
}
/**
 * Hydrate loop contents from a checkpoint envelope.
 */
export function hydrateCheckpointLoopContents(checkpoint = {}, store = null) {
    const cp = asRecord(checkpoint) || {};
    const loopContentsRec = asRecord(cp.loopContents);
    const rawFallback = Array.isArray(loopContentsRec?.messages)
        ? loopContentsRec.messages
        : Array.isArray(cp.loopContents)
            ? cp.loopContents
            : Array.isArray(cp.contents)
                ? cp.contents
                : [];
    const res = hydrateRopeFromSnapshot({
        store,
        rootHash: String(cp.ropeRootHash || ''),
        ropeNodes: cp.ropeNodesDelta || cp.ropeNodes || null,
        fallbackArray: rawFallback,
    });
    return {
        messages: res.items,
        loopContents: res.items,
        ropeRootHash: res.rootHash,
        ropeStore: res.store,
        source: res.source,
        hashropeStats: cp.hashropeStats || res.stats,
        recapGraph: cp.recapGraph ? normalizeContextGraph(cp.recapGraph, String(cp.runId || '')) : null,
        focusState: cp.focusState ? normalizeFocusState(cp.focusState) : null,
        dtocState: cp.dtocState ? normalizeDtocState(cp.dtocState) : null,
        contextIndex: cp.contextIndex ? normalizeContextPilotIndex(cp.contextIndex) : null,
        capabilityVars: cp.capabilityVars && typeof cp.capabilityVars === 'object' && !Array.isArray(cp.capabilityVars)
            ? cp.capabilityVars
            : {},
        ptcState: cp.ptcState && typeof cp.ptcState === 'object' && !Array.isArray(cp.ptcState)
            ? cp.ptcState
            : {},
        ifcState: cp.ifcState ? normalizeRunIfcState(cp.ifcState) : normalizeRunIfcState(null),
        progentPolicy: cp.progentPolicy ? normalizeProgentPolicy(cp.progentPolicy) : null,
        racState: cp.racState
            ? normalizeRacState(cp.racState, {
                runId: String(cp.runId || ''),
                sessionId: String(cp.threadId || ''),
                workspaceId: String(cp.workspaceId || 'default'),
                isAutonomous: Boolean(cp.isAutonomous),
            })
            : null,
        selfHealingState: cp.selfHealingState ? normalizeSelfHealingState(cp.selfHealingState) : null,
        compactionState: cp.compactionState && typeof cp.compactionState === 'object' ? cp.compactionState : null,
    };
}
export function buildLoopCheckpoint({ jobId = '', runId = '', kind = 'chat', threadId = '', targetNodeId = '', model = '', requestedPrimaryModel = '', thinkingLevel = 'HIGH', requestedLevel = 'HIGH', workerOffset = 0, threadRole = 'worker', topicScope = '', filterEnabled = true, enableTools = true, allowedConnectors = [], systemInstruction = '', loopContents = [], compactionSummary = '', citedSources = [], taintedReasons = [], capabilityVars = null, ptcState = null, ifcState = null, progentPolicy = null, racState = null, toolCalls = [], traceSteps = [], addedSources = [], recentCallSignatures = [], loopGuardState = null, workspaceId = 'default', sandboxMode = 'cloud_vm', isAutonomous = false, isBackground = false, round = 0, maxRounds = DEFAULT_MAX_RUN_STEPS, sliceRounds = DEFAULT_WORKER_SLICE_ROUNDS, fallbackModels = [], partialText = '', updatedAt = '', ropeStore = null, ropeRootHash = '', knownRopeHashes = null, includeRopeDelta = undefined, hashropeStats = null, transientStats = null, recapGraph = null, focusState = null, dtocState = null, contextIndex = null, checkpointElision = null, selfHealingState = null, compactionState = null, } = {}) {
    const rawTraceSteps = (isPersistentSequence(traceSteps) || isTransientSequence(traceSteps))
        ? traceSteps.toArray()
        : traceSteps;
    const rawToolCalls = (isPersistentSequence(toolCalls) || isTransientSequence(toolCalls))
        ? toolCalls.toArray()
        : toolCalls;
    const unwrappedLoop = (isPersistentSequence(loopContents) || isTransientSequence(loopContents))
        ? loopContents.toArray()
        : loopContents;
    const compactedLoop = isSmallRawLoopHistory(unwrappedLoop)
        ? unwrappedLoop
        : compactLoopContents(unwrappedLoop);
    const { messages: fallbackMsgs } = unwrapMessagesContainer(compactedLoop);
    const hasRopeStore = Boolean(ropeStore && typeof ropeStore === 'object' && 'get' in ropeStore && 'set' in ropeStore);
    const rootHashStr = typeof ropeRootHash === 'string' ? ropeRootHash : String(ropeRootHash || '');
    const shouldEmitRope = typeof includeRopeDelta === 'boolean'
        ? includeRopeDelta
        : Boolean(hasRopeStore || rootHashStr || knownRopeHashes);
    const store = shouldEmitRope ? ((hasRopeStore ? ropeStore : null) || createRopeStore()) : null;
    let activeRoot = shouldEmitRope && store && rootHashStr && store.get(rootHashStr) ? rootHashStr : '';
    if (shouldEmitRope && store && !activeRoot && fallbackMsgs.length > 0) {
        activeRoot = fromArrayToRope(store, fallbackMsgs);
    }
    const knownList = (knownRopeHashes instanceof Set || Array.isArray(knownRopeHashes))
        ? knownRopeHashes
        : null;
    const exported = shouldEmitRope && store && activeRoot
        ? exportRopeDelta(store, activeRoot, { knownHashes: knownList, includeLeafPayloads: true })
        : { rootHash: rootHashStr, nodes: [] };
    const stats = hashropeStats || (shouldEmitRope && store
        ? computeRopeStats(store, activeRoot, { mode: 'dual_write' })
        : null);
    const normalizedRecap = recapGraph ? normalizeContextGraph(recapGraph, String(runId || '')) : null;
    const normalizedFocus = focusState ? normalizeFocusState(focusState) : null;
    const normalizedDtoc = dtocState ? normalizeDtocState(dtocState) : null;
    const normalizedCtxIndex = contextIndex ? normalizeContextPilotIndex(contextIndex) : null;
    const normalizedLoopGuard = loopGuardState ? normalizeLoopGuardState(loopGuardState) : null;
    const cloneShallowList = (list, sliceCount) => {
        if (!Array.isArray(list))
            return [];
        const sliced = sliceCount < 0 ? list.slice(sliceCount) : list.slice(0, sliceCount);
        return sliced.map((item) => {
            const rec = asRecord(item);
            return rec ? { ...rec } : item;
        });
    };
    const capVarsRec = asRecord(capabilityVars);
    const ptcRec = asRecord(ptcState);
    const transientRec = asRecord(transientStats);
    return {
        version: 2,
        jobId: String(jobId || ''),
        runId: String(runId || ''),
        kind: kind === 'synthesize' ? 'synthesize' : 'chat',
        threadId: String(threadId || ''),
        targetNodeId: String(targetNodeId || ''),
        model: String(model || requestedPrimaryModel || ''),
        requestedPrimaryModel: String(requestedPrimaryModel || model || ''),
        thinkingLevel: String(thinkingLevel || 'HIGH'),
        requestedLevel: String(requestedLevel || thinkingLevel || 'HIGH'),
        workerOffset: Number(workerOffset || 0),
        threadRole: String(threadRole || 'worker'),
        topicScope: String(topicScope || ''),
        filterEnabled: filterEnabled !== false,
        enableTools: enableTools !== false,
        allowedConnectors: Array.isArray(allowedConnectors) ? [...allowedConnectors] : [],
        systemInstruction: boundSystemInstructionPreservingTrustedPolicy({
            systemInstruction: String(systemInstruction || ''),
            maxChars: 60_000,
        }).systemInstruction,
        loopContents: compactedLoop,
        ...(exported.rootHash ? { ropeRootHash: exported.rootHash } : {}),
        ...(shouldEmitRope ? { ropeNodesDelta: exported.nodes } : {}),
        ...(stats ? { hashropeStats: stats } : {}),
        ...(normalizedRecap ? { recapGraph: normalizedRecap } : {}),
        ...(normalizedFocus ? { focusState: normalizedFocus } : {}),
        ...(normalizedDtoc && normalizedDtoc.order.length > 0 ? { dtocState: normalizedDtoc } : {}),
        ...(normalizedCtxIndex ? { contextIndex: normalizedCtxIndex } : {}),
        ...(transientRec ? { transientStats: { ...transientRec } } : {}),
        compactionSummary: String(compactionSummary || '').slice(0, 8000),
        citedSources: cloneShallowList(citedSources, 32),
        taintedReasons: Array.isArray(taintedReasons) ? Array.from(new Set(taintedReasons)).slice(0, 24) : [],
        ...(capVarsRec && Object.keys(capVarsRec).length > 0
            ? {
                capabilityVars: Object.fromEntries(Object.entries(capVarsRec)
                    .filter(([k, v]) => String(k || '').startsWith('$cap_var_') && v && typeof v === 'object')
                    .slice(-48)
                    .map(([k, v]) => [k, { ...v }])),
            }
            : {}),
        ...(ptcRec && Object.keys(ptcRec).length > 0
            ? { ptcState: ptcRec }
            : {}),
        ...(ifcState ? { ifcState: normalizeRunIfcState(ifcState) } : {}),
        ...(progentPolicy ? { progentPolicy: normalizeProgentPolicy(progentPolicy) } : {}),
        ...(racState ? { racState: normalizeRacState(racState, { runId: String(runId || ''), sessionId: String(threadId || ''), workspaceId: String(workspaceId || 'default'), isAutonomous: Boolean(isAutonomous) }) } : {}),
        ...(selfHealingState ? { selfHealingState: normalizeSelfHealingState(selfHealingState) } : {}),
        ...(compactionState && typeof compactionState === 'object' ? { compactionState } : {}),
        toolCalls: cloneShallowList(rawToolCalls, -48),
        traceSteps: cloneShallowList(rawTraceSteps, -60),
        addedSources: cloneShallowList(addedSources, -32),
        recentCallSignatures: normalizeRepeatHistory(Array.isArray(recentCallSignatures) ? recentCallSignatures : []),
        ...(normalizedLoopGuard ? { loopGuardState: normalizedLoopGuard } : {}),
        workspaceId: String(workspaceId || 'default'),
        sandboxMode: String(sandboxMode || 'cloud_vm'),
        isAutonomous: Boolean(isAutonomous),
        isBackground: Boolean(isBackground),
        round: Math.max(0, Math.round(Number(round) || 0)),
        maxRounds: clampMaxRunSteps(maxRounds),
        sliceRounds: clampSliceRounds(sliceRounds, DEFAULT_WORKER_SLICE_ROUNDS),
        ...(checkpointElision && typeof checkpointElision === 'object' ? { checkpointElision } : {}),
        fallbackModels: Array.isArray(fallbackModels) ? [...fallbackModels] : [],
        partialText: String(partialText || '').slice(0, 120_000),
        checkpointedAt: updatedAt || new Date().toISOString(),
    };
}
/**
 * Plan Worker slice execution (defaults to 1-2 rounds per waitUntil slice + 50ms alarm).
 */
export function planWorkerSliceExecution({ round = 0, maxRounds = DEFAULT_MAX_RUN_STEPS, roundsExecutedInSlice = 0, sliceRounds = DEFAULT_WORKER_SLICE_ROUNDS, maxSliceRounds = DEFAULT_WORKER_SLICE_ROUNDS, alarmDelayMs = DEFAULT_WORKER_ALARM_DELAY_MS, nowMs = Date.now(), } = {}) {
    const effectiveMaxSlice = clampSliceRounds(maxSliceRounds, DEFAULT_WORKER_SLICE_ROUNDS);
    const clampedSlice = Math.max(1, Math.min(effectiveMaxSlice, clampSliceRounds(sliceRounds, DEFAULT_WORKER_SLICE_ROUNDS)));
    const plan = planNextRunSlice({
        currentRound: round,
        maxSteps: maxRounds,
        sliceRounds: clampedSlice,
        roundsExecutedInSlice,
    });
    const delay = Math.max(10, Math.min(5000, Number(alarmDelayMs) || DEFAULT_WORKER_ALARM_DELAY_MS));
    return {
        ...plan,
        sliceRounds: clampedSlice,
        alarmDelayMs: delay,
        nextAlarmAtMs: plan.pauseForSlice ? nowMs + delay : 0,
    };
}
//# sourceMappingURL=agent-loop.js.map