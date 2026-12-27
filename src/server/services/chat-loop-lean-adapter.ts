// Lean coding loop adapter extracted from chat-loop-managed-loop.ts.
import { resolveThinkingLevelForModel } from '../../../server-keys.mjs';
import { makeThreadUid } from '../../../web/lib/project-core.mjs';
import { createRepeatCallDetector } from '../../../web/lib/agent-loop-core.mjs';
import { runCodingAgentLoop } from './coding-agent-loop.js';
import { compactGeminiContentsAppendOnly, type AppendOnlyCompactionState } from './append-only-compaction.js';
import type { CodingToolDeclaration } from '../../research/workspace/coding-session.js';
import type { ToolDeclarationLike } from '../../research/agents/provider-escalation.js';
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
  requestedPrimaryModel,
  primaryModel,
  requestedLevel,
  roleFallbackModels,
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
            const orderedEntries = deps.getOrderedKeyEntries(keys, workerOffset, wsCooldownTracker);
            const primaryKeyEntry = orderedEntries[0];
            if (!primaryKeyEntry) {
                throw new Error('No Gemini API keys configured');
            }
            const rawGeminiHistory: GeminiContent[] = initialContents.map((m) => ({ ...m }));
            const leanMessages = rawGeminiHistory.map(m => ({
                role: (m?.role === 'model' ? 'assistant' : 'user') as 'assistant' | 'user',
                content: Array.isArray(m?.parts)
                    ? m.parts.map(p => (typeof p?.text === 'string' ? p.text : '')).join('')
                    : '',
            }));
            const leanAbortCtrl = new AbortController();
            let leanModelUsed = primaryModel;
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
                    enabled: src.enableTurnRouting !== false,
                    primaryModel,
                    ...(typeof src.fastModel === 'string' ? { fastModel: src.fastModel } : {}),
                    ...(typeof src.frontierModel === 'string' ? { frontierModel: src.frontierModel } : {}),
                    allowCrossProviderToolTurns: false,
                },
                provider: {
                    generate: async ({ systemInstruction: sysInst, tools: decls, round, routing, }) => {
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
                        const targetModel = routing?.model || primaryModel;
                        leanModelUsed = targetModel;
                        const step = {
                            idx: primaryKeyEntry.idx,
                            apiKey: primaryKeyEntry.apiKey,
                            model: targetModel,
                            provider: routing?.provider || 'gemini',
                            isFallbackModel: targetModel !== primaryModel,
                        };
                        const gen = (await baseLoopParams.generateRound({
                            step,
                            hasMoreModels: roleFallbackModels.length > 0,
                            primaryTimeoutCount: 0,
                            effectiveLevel: resolveThinkingLevelForModel(requestedLevel, targetModel),
                            contents: compacted.contents,
                            systemInstruction: sysInst,
                            toolDeclarations: decls,
                        })) as {
                            content?: GeminiContent;
                            text?: string;
                            functionCalls?: LeanToolCall[];
                            usageMetadata?: { promptTokenCount?: number; candidatesTokenCount?: number; totalTokenCount?: number };
                        } | null;
                        const rawCalls = Array.isArray(gen?.functionCalls)
                            ? gen.functionCalls
                            : [];
                        leanRoundCalls = rawCalls;
                        leanRoundResponseParts = [];
                        if (gen?.content) {
                            rawGeminiHistory.push(gen.content);
                        }
                        else if (gen?.text || rawCalls.length > 0) {
                            rawGeminiHistory.push({
                                role: 'model',
                                parts: [
                                    ...(gen?.text ? [{ text: String(gen.text) }] : []),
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
                        if (rawCalls.length === 0 && gen?.text) {
                            callbacks.onChunk?.(String(gen.text));
                        }
                        if (routing) {
                            baseLoopParams.onCodingTurnRouted?.({
                                round,
                                fromModel: loopVars.lastMeta.model,
                                toModel: targetModel,
                                tier: routing.tier,
                                reason: routing.reason,
                            });
                        }
                        loopVars.lastMeta = {
                            ...loopVars.lastMeta,
                            model: targetModel,
                            fallbackFrom: targetModel !== requestedPrimaryModel ? requestedPrimaryModel : '',
                            thinkingLevel: resolveThinkingLevelForModel(requestedLevel, targetModel),
                        };
                        callbacks.onMeta?.(loopVars.lastMeta);
                        return {
                            text: String(gen?.text || ''),
                            toolCalls: rawCalls.map(fc => ({
                                id: String(fc.id || makeThreadUid('tc')),
                                name: String(fc.name || ''),
                                args: fc.args && typeof fc.args === 'object' ? fc.args : {},
                            })),
                            model: targetModel,
                            usage: gen?.usageMetadata
                                ? {
                                    promptTokens: Number(gen.usageMetadata.promptTokenCount || 0),
                                    completionTokens: Number(gen.usageMetadata.candidatesTokenCount || 0),
                                    totalTokens: Number(gen.usageMetadata.totalTokenCount || 0),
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
