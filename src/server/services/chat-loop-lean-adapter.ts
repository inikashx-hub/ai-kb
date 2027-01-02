// Lean coding loop adapter extracted from chat-loop-managed-loop.ts.
import {
    DEFAULT_PRIMARY_TEXT_MODEL,
    isKeyAuthOrDisabledError,
    resolveThinkingLevelForModel,
    shouldRotateGeminiKey,
} from '../../../server-keys.mjs';
import { makeThreadUid } from '../../../web/lib/project-core.mjs';
import { createRepeatCallDetector } from '../../../web/lib/agent-loop-core.mjs';
import { runCodingAgentLoop } from './coding-agent-loop.js';
import { compactGeminiContentsAppendOnly, type AppendOnlyCompactionState } from './append-only-compaction.js';
import type { CodingToolDeclaration } from '../../research/workspace/coding-session.js';
import type { ToolDeclarationLike } from '../../research/agents/gemini-usage.js';
import type { ChatLoopDeps } from './chat-loop-types.js';

interface GeminiPart {
    text?: string;
    functionCall?: { id?: string; name?: string; args?: Record<string, unknown> };
    functionResponse?: { id?: string; name?: string; response?: { result?: Record<string, unknown> } };
    [key: string]: unknown;
}

interface GeminiContent {
    role?: string;
    parts?: GeminiPart[];
    [key: string]: unknown;
}

interface LeanKeyEntry {
    idx: number;
    apiKey: string;
}

interface LeanToolCall {
    id?: string;
    name?: string;
    args?: Record<string, unknown>;
}

interface LeanLoopVars {
    lastMeta: Record<string, unknown>;
    latestCompactionState: AppendOnlyCompactionState | Record<string, unknown> | null | undefined;
    latestCacheMetrics: unknown;
    latestCompactionSummary: string;
    latestFocusState: unknown;
    latestDtocState: unknown;
    latestContextIndex: unknown;
    latestSelfHealingState: unknown;
    pausedResult: {
        paused: boolean;
        pausedForApproval?: boolean;
        pausedForTakeover?: boolean;
        approval?: unknown;
    } | null;
}

interface LeanCodingLoopAdapterParams {
    deps: ChatLoopDeps;
    keys: string[];
    callbacks: {
        onChunk?: (text: string) => void;
        onMeta?: (meta: Record<string, unknown>) => void;
    };
    isAborted: () => boolean;
    src: Record<string, unknown>;
    requestedPrimaryModel: string;
    primaryModel: string;
    requestedLevel: string;
    roleFallbackModels: string[];
    initialContents: GeminiContent[];
    systemInstruction?: string;
    workerOffset: number;
    maxRounds: number;
    wsCooldownTracker: unknown;
    userIntentText: string;
    sharedStepBudget: {
        limit: number;
        consume: (n: number) => { allowed: boolean };
        snapshot: () => unknown;
    };
    toolsEnabled?: boolean;
    planModeActive: boolean;
    toolDecls: CodingToolDeclaration[];
    toolCtx: Record<string, unknown>;
    loopSystemInstruction: string;
    baseLoopParams: Record<string, unknown> & {
        generateRound(params: {
            step: Record<string, unknown>;
            hasMoreModels: boolean;
            primaryTimeoutCount: number;
            effectiveLevel: string;
            contents: GeminiContent[];
            systemInstruction: string;
            toolDeclarations: ToolDeclarationLike[];
        }): Promise<unknown>;
        executeCallBatch(params: {
            calls: LeanToolCall[];
            round: number;
            isFirstResumed?: boolean;
            completedResponseParts?: Record<string, unknown>[];
            forceDecision?: Record<string, unknown> | null;
            activeContents: GeminiContent[];
            compactionSummary?: string;
            focusState?: unknown;
            dtocState?: unknown;
            modelMeta?: { model?: string; thinkingLevel?: string; [key: string]: unknown } | null;
            repeatDetector: { getHistory: () => unknown; exportState?: () => unknown };
            speculativeCache?: unknown;
        }): Promise<unknown>;
        onCodingTurnRouted?: (info: Record<string, unknown>) => void;
    };
    loopVars: LeanLoopVars;
}

export function createRunLeanCodingLoopAdapter({
  deps,
  keys,
  callbacks,
  isAborted,
  src,
  requestedPrimaryModel: _requestedPrimaryModel,
  primaryModel: _primaryModel,
  requestedLevel,
  roleFallbackModels: _roleFallbackModels,
  initialContents,
  systemInstruction: _systemInstruction,
  workerOffset,
  maxRounds,
  wsCooldownTracker,
  userIntentText,
  sharedStepBudget,
  toolsEnabled: _toolsEnabled,
  planModeActive,
  toolDecls,
  toolCtx,
  loopSystemInstruction,
  baseLoopParams,
  loopVars,
}: LeanCodingLoopAdapterParams) {
        const runLeanCodingLoopAdapter = async () => {
            const orderedEntries = deps.getOrderedKeyEntries(keys, workerOffset, wsCooldownTracker) as LeanKeyEntry[];
            if (!orderedEntries.length) {
                throw new Error('No Gemini API keys configured');
            }
            const trackerAny = wsCooldownTracker as {
                clearKeyDisabled?: (idx: number) => void;
                markKeyDisabled?: (idx: number) => void;
                markPairCooldown?: (model: string, idx: number) => void;
                setPreferredKeyIndex?: (idx: number) => void;
                markSuccess?: (idx: number) => void;
            } | null;
            const requestDisabledKeys = new Set<number>();
            const heliumModel = DEFAULT_PRIMARY_TEXT_MODEL;
            const rawGeminiHistory: GeminiContent[] = initialContents.map((m) => ({ ...m }));
            const leanMessages = rawGeminiHistory.map(m => ({
                role: (m?.role === 'model' ? 'assistant' : 'user') as 'assistant' | 'user',
                content: Array.isArray(m?.parts)
                    ? m.parts.map(p => (typeof p?.text === 'string' ? p.text : '')).join('')
                    : '',
            }));
            const leanAbortCtrl = new AbortController();
            let leanModelUsed = heliumModel;
            let leanSharedBudgetExhausted = false;
            let leanRoundCalls: LeanToolCall[] = [];
            let leanRoundResponseParts: GeminiPart[] = [];
            const leanRes = await runCodingAgentLoop({
                systemInstruction: loopSystemInstruction,
                initialMessages: leanMessages,
                tools: toolDecls,
                explicitMaxRounds: maxRounds,
                isAutonomous: Boolean(src.isAutonomous),
                isBackground: Boolean(src.isBackground),
                toolsEnabled: toolDecls.length > 0,
                planMode: Boolean(planModeActive),
                taskText: userIntentText,
                signal: leanAbortCtrl.signal,
                routing: {
                    enabled: false,
                    primaryModel: heliumModel,
                    fastModel: heliumModel,
                    frontierModel: heliumModel,
                    allowCrossProviderToolTurns: false,
                },
                provider: {
                    generate: async ({ systemInstruction: sysInst, tools: decls }) => {
                        if (isAborted()) {
                            leanAbortCtrl.abort(new Error('Aborted'));
                            return { text: '', toolCalls: [], model: leanModelUsed };
                        }
                        if (!sharedStepBudget.consume(1).allowed) {
                            leanSharedBudgetExhausted = true;
                            const note = `\n\nReached the shared run step ceiling (${sharedStepBudget.limit} steps). Stopping exploration with progress collected so far.`;
                            callbacks.onChunk?.(note);
                            return { text: note, toolCalls: [], model: leanModelUsed };
                        }
                        const compacted = compactGeminiContentsAppendOnly(rawGeminiHistory, {
                            state: loopVars.latestCompactionState,
                        });
                        loopVars.latestCompactionState = compacted.compactionState || loopVars.latestCompactionState;
                        if (compacted.cacheMetrics)
                            loopVars.latestCacheMetrics = compacted.cacheMetrics;
                        if (compacted.compactionSummary)
                            loopVars.latestCompactionSummary = compacted.compactionSummary;
                        leanModelUsed = heliumModel;
                        const effectiveEntries = orderedEntries.filter(e => !requestDisabledKeys.has(e.idx));
                        const keyPool = effectiveEntries.length > 0 ? effectiveEntries : orderedEntries;
                        interface LeanGenResult {
                            content?: GeminiContent;
                            text?: string;
                            functionCalls?: LeanToolCall[];
                            usageMetadata?: { promptTokenCount?: number; candidatesTokenCount?: number; totalTokenCount?: number };
                        }
                        let genResult: LeanGenResult | null = null;
                        let lastErr: unknown = null;
                        for (let k = 0; k < keyPool.length; k++) {
                            if (isAborted()) break;
                            const keyEntry = keyPool[k];
                            const step = {
                                idx: keyEntry.idx,
                                apiKey: keyEntry.apiKey,
                                model: heliumModel,
                                provider: 'gemini',
                                isFallbackModel: false,
                            };
                            try {
                                genResult = (await baseLoopParams.generateRound({
                                    step,
                                    hasMoreModels: false,
                                    primaryTimeoutCount: 0,
                                    effectiveLevel: resolveThinkingLevelForModel(requestedLevel, heliumModel),
                                    contents: compacted.contents,
                                    systemInstruction: sysInst,
                                    toolDeclarations: decls,
                                })) as LeanGenResult | null;
                                trackerAny?.clearKeyDisabled?.(keyEntry.idx);
                                trackerAny?.markSuccess?.(keyEntry.idx);
                                trackerAny?.setPreferredKeyIndex?.(keyEntry.idx);
                                lastErr = null;
                                break;
                            } catch (err) {
                                lastErr = err;
                                if (isAborted()) throw err;
                                if (isKeyAuthOrDisabledError(err)) {
                                    requestDisabledKeys.add(keyEntry.idx);
                                    trackerAny?.markKeyDisabled?.(keyEntry.idx);
                                    continue;
                                }
                                if (shouldRotateGeminiKey(err)) {
                                    trackerAny?.markPairCooldown?.(heliumModel, keyEntry.idx);
                                    continue;
                                }
                                throw err;
                            }
                        }
                        const resolvedGen = genResult as LeanGenResult | null;
                        if (lastErr || !resolvedGen) {
                            throw lastErr || new Error('No Gemini API keys available for Gemini Helium');
                        }
                        const rawCalls = Array.isArray(resolvedGen.functionCalls)
                            ? resolvedGen.functionCalls
                            : [];
                        leanRoundCalls = rawCalls;
                        leanRoundResponseParts = [];
                        if (resolvedGen.content) {
                            rawGeminiHistory.push(resolvedGen.content);
                        }
                        else if (resolvedGen.text || rawCalls.length > 0) {
                            rawGeminiHistory.push({
                                role: 'model',
                                parts: [
                                    ...(resolvedGen.text ? [{ text: String(resolvedGen.text) }] : []),
                                    ...rawCalls.map(fc => ({
                                        functionCall: {
                                            ...(fc.id ? { id: fc.id } : {}),
                                            name: fc.name,
                                            args: fc.args || {},
                                        },
                                    })),
                                ],
                            });
                        }
                        if (rawCalls.length === 0 && resolvedGen.text) {
                            callbacks.onChunk?.(String(resolvedGen.text));
                        }
                        loopVars.lastMeta = {
                            ...loopVars.lastMeta,
                            model: heliumModel,
                            fallbackFrom: '',
                            thinkingLevel: resolveThinkingLevelForModel(requestedLevel, heliumModel),
                        };
                        callbacks.onMeta?.(loopVars.lastMeta);
                        return {
                            text: String(resolvedGen.text || ''),
                            toolCalls: rawCalls.map(fc => ({
                                id: String(fc.id || makeThreadUid('tc')),
                                name: String(fc.name || ''),
                                args: fc.args && typeof fc.args === 'object' ? fc.args : {},
                            })),
                            model: heliumModel,
                            usage: resolvedGen.usageMetadata
                                ? {
                                    promptTokens: Number(resolvedGen.usageMetadata.promptTokenCount || 0),
                                    completionTokens: Number(resolvedGen.usageMetadata.candidatesTokenCount || 0),
                                    totalTokens: Number(resolvedGen.usageMetadata.totalTokenCount || 0),
                                }
                                : undefined,
                        };
                    },
                },
                executeTool: async (call, ctx) => {
                    const fc = leanRoundCalls.find(c => (c.id && c.id === call.id) || c.name === call.name) || {
                        id: call.id,
                        name: call.name,
                        args: call.args || {},
                    };
                    const batchRes = (await baseLoopParams.executeCallBatch({
                        calls: [fc],
                        round: ctx.round,
                        isFirstResumed: false,
                        completedResponseParts: [],
                        forceDecision: null,
                        activeContents: rawGeminiHistory,
                        compactionSummary: loopVars.latestCompactionSummary,
                        focusState: loopVars.latestFocusState,
                        dtocState: loopVars.latestDtocState,
                        modelMeta: loopVars.lastMeta,
                        repeatDetector: createRepeatCallDetector(),
                        speculativeCache: toolCtx.speculativeCache,
                    })) as {
                        paused?: boolean;
                        pausedForApproval?: boolean;
                        pausedForTakeover?: boolean;
                        approval?: unknown;
                        responseParts?: GeminiPart[];
                    } | null;
                    if (batchRes?.paused) {
                        loopVars.pausedResult = {
                            paused: true,
                            pausedForApproval: Boolean(batchRes.pausedForApproval),
                            pausedForTakeover: Boolean(batchRes.pausedForTakeover),
                            approval: batchRes.approval || null,
                        };
                        leanAbortCtrl.abort(new Error('paused_for_approval'));
                        return {
                            callId: call.id,
                            name: call.name,
                            ok: false,
                            output: '',
                            error: 'Paused for user approval.',
                        };
                    }
                    const part = Array.isArray(batchRes?.responseParts) ? batchRes.responseParts[0] : null;
                    if (part)
                        leanRoundResponseParts.push(part);
                    const rawPayload = part?.functionResponse?.response?.result ?? part?.functionResponse?.response ?? null;
                    const payload = rawPayload && typeof rawPayload === 'object' ? (rawPayload as Record<string, unknown>) : null;
                    const ok = Boolean(payload && payload.ok !== false && !payload.error && !payload.denied);
                    const serialized = JSON.stringify(payload ?? {});
                    return {
                        callId: call.id,
                        name: call.name,
                        ok,
                        output: serialized,
                        ...(ok ? {} : { error: String(payload?.error || serialized) }),
                    };
                },
                onStep: () => {
                    if (leanRoundResponseParts.length > 0) {
                        rawGeminiHistory.push({ role: 'user', parts: [...leanRoundResponseParts] });
                        leanRoundResponseParts = [];
                    }
                },
            });
            if (leanRes.routingSummary) {
                loopVars.lastMeta = { ...loopVars.lastMeta, codingRoutingSummary: leanRes.routingSummary };
            }
            return {
                completed: leanRes.stopReason === 'completed',
                pausedForApproval: Boolean(loopVars.pausedResult?.pausedForApproval),
                pausedForTakeover: Boolean(loopVars.pausedResult?.pausedForTakeover),
                approval: loopVars.pausedResult?.approval || null,
                round: leanRes.rounds,
                lastErr: null,
                meta: loopVars.lastMeta,
                compactionSummary: loopVars.latestCompactionSummary,
                compactionState: loopVars.latestCompactionState,
                ...(loopVars.latestCacheMetrics ? { cacheMetrics: loopVars.latestCacheMetrics } : {}),
                focusState: loopVars.latestFocusState,
                dtocState: loopVars.latestDtocState,
                contextIndex: loopVars.latestContextIndex,
                selfHealingState: loopVars.latestSelfHealingState,
                sharedBudgetStats: sharedStepBudget.snapshot(),
                ...(leanSharedBudgetExhausted ? { earlyStopReason: 'shared_budget_exhausted' } : {}),
                ...(leanRes.lastPassingVerification ? { lastPassingVerification: leanRes.lastPassingVerification } : {}),
                codingLoopStopReason: leanSharedBudgetExhausted ? 'shared_budget_exhausted' : leanRes.stopReason,
                codingRoutingSummary: leanRes.routingSummary || null,
            };
        };
  return runLeanCodingLoopAdapter;
}
