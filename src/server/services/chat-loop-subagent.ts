// Isolated subagent spawner extracted from chat-loop-managed-loop.ts.
import { extractGeminiFunctionCalls, makeThreadUid } from '../../../web/lib/project-core.mjs';
import {
  normalizeSubagentSummary,
  resolveCodeInspectDispatch,
  resolveSubagentModelTier,
  resolveSubagentToolAllowlist,
} from '../../../web/lib/coding-session-core.mjs';
import { runManagedToolLoop } from '../../../web/lib/managed-agent-harness.mjs';
import { DEFAULT_PRIMARY_TEXT_MODEL } from '../../../server-keys.mjs';
import { iterateStreamWithAbort, sleepWithAbort } from './ai-runtime.js';
import { extractSubagentJsonSummary } from './chat-loop-helpers.js';

interface SubagentToolDecl {
    name?: string;
    [key: string]: unknown;
}

interface SubagentArgs {
    sessionId?: string;
    task?: string;
    name?: string;
    model?: string;
    maxRounds?: number;
    isolation?: string;
    acquireLeasePath?: string;
    acquireLeaseSymbol?: string;
}

interface SubagentDefinition {
    name: string;
    description?: string;
    tools?: string[];
    disallowedTools?: string[];
    model?: string;
    modelTier?: string;
    isolation?: string;
    maxRounds?: number;
    instructions?: string;
}

interface SubagentHookResult {
    blocked?: boolean;
    blockingFeedback?: string;
    results?: unknown[];
}

interface SubagentCodingManager {
    getSessionSummary?: (wsId: string, sessionId: string) => { ok?: boolean; session?: { branch?: string; sessionId?: string } } | null;
    resolveSubagentDefinition?: (params: Record<string, unknown>) => { ok?: boolean; status?: number; error?: string; subagent?: SubagentDefinition } | null;
    startSession?: (params: Record<string, unknown>) => Promise<{ ok?: boolean; status?: number; error?: string; session?: { sessionId: string; branch?: string } } | null>;
    acquireTeamLease?: (params: Record<string, unknown>) => { ok?: boolean; status?: number; leaseConflict?: boolean; error?: string; lease?: { id?: string } } | null;
    releaseTeamLease?: (params: Record<string, unknown>) => unknown;
    getDiff?: (params: Record<string, unknown>) => Promise<{ ok?: boolean; files?: Array<{ path?: string }> } | null>;
    runLifecycleHooks?: (params: Record<string, unknown>) => Promise<SubagentHookResult | null>;
}

interface SubagentSpawnParams {
    deps: { readQuotaTodaySnapshot: () => unknown };
    summarizeExpressLoopHistory: (params?: { prompt?: string; models?: string[]; keys?: string[]; isAborted?: () => boolean }) => Promise<unknown>;
    runExpressSingleToolCall: (params: {
        fc: { id?: string; name: string; args?: Record<string, unknown> };
        mcpLookup: Map<string, Record<string, unknown>>;
        toolCtx: Record<string, unknown>;
        callbacks: Record<string, unknown>;
        forceMcpDecision?: Record<string, unknown> | null;
        stepSeq?: number;
        [key: string]: unknown;
    }) => Promise<{
        responsePart?: { functionResponse?: { response?: { result?: Record<string, unknown> } } };
        approval?: unknown;
        takeover?: unknown;
    } | null>;
    keys: string[];
    callbacks: { onToolEvent?: (ev: Record<string, unknown>) => void };
    isAborted: () => boolean;
    localEdge: { getQuotaSummary?: () => unknown } | null;
    primaryModel: string;
    requestedLevel: string;
    threadRole: string;
    roleFallbackModels: string[];
    systemInstruction: string;
    workerOffset: number;
    maxRounds: number;
    wsId: string;
    wsCtx: { getQuotaSummary?: () => unknown } | null;
    wsCooldownTracker: unknown;
    wsPilotRouter: unknown;
    wsCscrRouter: unknown;
    wsThunkPool: unknown;
    chargeCompactionQuotaOnce: (params: { creditKey: string; model?: string }) => void;
    sharedStepBudget: { canConsume: (n: number) => boolean; remaining: () => number };
    mcpBundle: { toolLookup: Map<string, Record<string, unknown>> };
    toolDecls: SubagentToolDecl[];
    toolCtx: Record<string, unknown>;
    compactionMode: string;
    invokeWithClientFallback: (params: {
        step: { idx?: number; apiKey?: string; model?: string; provider?: string; baseUrl?: string; isFallbackModel?: boolean };
        hasMoreModels: boolean;
        primaryTimeoutCount: number;
        effectiveLevel: string;
        fn: (
            client: {
                models: {
                    generateContent: (req: Record<string, unknown>) => Promise<Record<string, unknown>>;
                    generateContentStream: (req: Record<string, unknown>) => Promise<AsyncIterable<Record<string, unknown>>>;
                };
            },
            thinkingLevelEnum: unknown,
            sig: AbortSignal,
            bumpTimer: () => void,
        ) => Promise<unknown>;
    }) => Promise<unknown>;
    codingMgrForSubagents: SubagentCodingManager | null;
    createWorkspaceStateEpochResolver: (getSessionId: () => string, opts?: { includeSandbox?: boolean }) => ((opts?: { refresh?: boolean }) => unknown) | null;
}

export function createSpawnSubagent({
  deps,
  summarizeExpressLoopHistory,
  runExpressSingleToolCall,
  keys,
  callbacks,
  isAborted,
  localEdge,
  primaryModel: _primaryModel,
  requestedLevel,
  threadRole: _threadRole,
  roleFallbackModels: _roleFallbackModels,
  systemInstruction: _systemInstruction,
  workerOffset,
  maxRounds: _maxRounds,
  wsId,
  wsCtx,
  wsCooldownTracker,
  wsPilotRouter: _wsPilotRouter,
  wsCscrRouter: _wsCscrRouter,
  wsThunkPool,
  chargeCompactionQuotaOnce,
  sharedStepBudget,
  mcpBundle,
  toolDecls,
  toolCtx,
  compactionMode,
  invokeWithClientFallback,
  codingMgrForSubagents,
  createWorkspaceStateEpochResolver,
}: SubagentSpawnParams) {
  return             toolCtx.spawnSubagent = async (subArgs: SubagentArgs = {}) => {
                const curDepth = Number(toolCtx.subagentDepth || 0);
                if (curDepth >= 2) {
                    return {
                        ok: false,
                        status: 400,
                        error: 'Maximum subagent nesting depth (2) reached.',
                    };
                }
                if (!sharedStepBudget.canConsume(1)) {
                    return {
                        ok: false,
                        status: 429,
                        error: 'Shared run step ceiling reached; cannot spawn subagent.',
                    };
                }
                const parentSessionId = String(subArgs.sessionId || toolCtx.codingSessionId || '').trim().slice(0, 64);
                const taskPrompt = String(subArgs.task || '').trim().slice(0, 16_000);
                if (!parentSessionId || !taskPrompt) {
                    return {
                        ok: false,
                        status: 400,
                        error: 'code_spawn_subagent requires both sessionId and task.',
                    };
                }
                const parentSum = codingMgrForSubagents?.getSessionSummary?.(wsId, parentSessionId);
                if (!parentSum?.ok || !parentSum.session) {
                    return {
                        ok: false,
                        status: 404,
                        error: `Parent coding session "${parentSessionId}" not found.`,
                    };
                }
                const parentAvailNames = toolDecls.map((d) => String(d?.name || '')).filter(Boolean);
                const requestedName = String(subArgs.name || '').trim();
                let def: SubagentDefinition | null = null;
                if (requestedName) {
                    const resolvedDef = codingMgrForSubagents?.resolveSubagentDefinition?.({
                        workspaceId: wsId,
                        sessionId: parentSessionId,
                        name: requestedName,
                        availableTools: parentAvailNames,
                    });
                    if (!resolvedDef?.ok || !resolvedDef.subagent) {
                        return {
                            ok: false,
                            status: resolvedDef?.status || 404,
                            error: resolvedDef?.error || `Subagent definition "${requestedName}" not found.`,
                        };
                    }
                    def = resolvedDef.subagent;
                }
                else {
                    def = {
                        name: 'ad-hoc',
                        description: 'Focused ad-hoc coding subagent',
                        tools: [
                            'code_glob',
                            'code_grep',
                            'code_read_file',
                            'code_diff',
                            'code_inspect',
                            'code_localize',
                            'code_lsp_symbols',
                            'code_lsp_hover',
                            'code_lsp_definition',
                            'code_lsp_references',
                            'code_diagnostics',
                        ],
                        disallowedTools: ['code_git_pr'],
                        model: '',
                        modelTier: 'balanced',
                        isolation: 'shared',
                        maxRounds: 8,
                        instructions: 'Inspect thoroughly and return concise verified findings without unrelated edits.',
                    };
                }
                const effectiveToolNames = (resolveSubagentToolAllowlist(def as Parameters<typeof resolveSubagentToolAllowlist>[0], parentAvailNames, { allowHitlTools: false }) as string[]).filter((name) => !(curDepth + 1 >= 2 && name === 'code_spawn_subagent'));
                const allowedToolSet = new Set(effectiveToolNames);
                const childToolDecls = toolDecls.filter((d) => allowedToolSet.has(String(d?.name || '')));
                const tier = resolveSubagentModelTier(subArgs.model || def.model || def.modelTier);
                const childPrimaryModel = DEFAULT_PRIMARY_TEXT_MODEL;
                const childMaxRounds = Math.max(1, Math.min(20, Math.min(sharedStepBudget.remaining(), Math.floor(Number(subArgs.maxRounds) || Number(def.maxRounds) || 8))));
                const isolation = subArgs.isolation === 'worktree' || subArgs.isolation === 'shared'
                    ? subArgs.isolation
                    : def.isolation === 'worktree'
                        ? 'worktree'
                        : 'shared';
                const safeSlug = String(def.name || 'worker').replace(/[^a-zA-Z0-9._-]+/g, '-').slice(0, 32) || 'worker';
                const actorOwner = `subagent:${safeSlug}:${makeThreadUid('sa').slice(-6)}`;
                let childSessionId = parentSessionId;
                let childBranch = String(parentSum.session.branch || '');
                if (isolation === 'worktree') {
                    const branchSlug = `${safeSlug}-${Date.now().toString(36).slice(-5)}`;
                    const childStart = await codingMgrForSubagents?.startSession?.({
                        workspaceId: wsId,
                        title: `Subagent [${safeSlug}]: ${taskPrompt.slice(0, 60)}`,
                        branchName: `sub/${branchSlug}`,
                        baseRef: parentSum.session.branch || 'HEAD',
                    });
                    if (!childStart?.ok || !childStart.session) {
                        return {
                            ok: false,
                            status: childStart?.status || 500,
                            error: childStart?.error || 'Failed to provision isolated child git worktree.',
                        };
                    }
                    childSessionId = childStart.session.sessionId;
                    childBranch = String(childStart.session.branch || '');
                }
                let acquiredLeaseId = '';
                if (subArgs.acquireLeasePath) {
                    const acq = codingMgrForSubagents?.acquireTeamLease?.({
                        workspaceId: wsId,
                        owner: actorOwner,
                        sessionId: childSessionId,
                        branch: childBranch,
                        path: String(subArgs.acquireLeasePath),
                        symbol: String(subArgs.acquireLeaseSymbol || ''),
                        reason: `Subagent ${safeSlug}: ${taskPrompt.slice(0, 80)}`,
                    });
                    if (!acq?.ok) {
                        return {
                            ok: false,
                            status: acq?.status || 409,
                            leaseConflict: Boolean(acq?.leaseConflict),
                            error: acq?.error || 'Failed to acquire STORM write lease.',
                        };
                    }
                    acquiredLeaseId = String(acq.lease?.id || '');
                }
                const childChangedSet = new Set<string>();
                const childChecksRun: string[] = [];
                let childVerificationPassed = true;
                let childVerificationRan = false;
                let childRoundsUsed = 0;
                let childFinalText = '';
                const childToolCtx: Record<string, unknown> = {
                    ...toolCtx,
                    codingSessionId: childSessionId,
                    agentName: actorOwner,
                    subagentDepth: curDepth + 1,
                    planMode: Boolean(toolCtx.planMode),
                    citedSources: [],
                    ephemeralArtifacts: new Map(),
                    spawnSubagent: curDepth + 1 < 2 ? toolCtx.spawnSubagent : undefined,
                };
                const childSystemInstruction = [
                    `You are isolated coding subagent "${def.name}" (actor="${actorOwner}", isolation="${isolation}", modelTier="${tier}").`,
                    `Active coding sessionId="${childSessionId}", branch="${childBranch}". Always pass this sessionId to code_* tools.`,
                    def.instructions ? `Role instructions:\n${def.instructions}` : '',
                    `Allowed tools: ${effectiveToolNames.join(', ') || '(none)'}.`,
                    'Work inside your isolated context window. When finished, respond ONLY with a JSON object matching:',
                    '{"status":"completed|failed|blocked","findings":["..."],"changedFiles":["..."],"verification":{"passed":true,"summary":"...","checksRun":["..."]},"confidence":0.85}',
                ]
                    .filter(Boolean)
                    .join('\n\n');
                if (typeof codingMgrForSubagents?.runLifecycleHooks === 'function') {
                    try {
                        const subStartRes = await codingMgrForSubagents.runLifecycleHooks({
                            workspaceId: wsId,
                            sessionId: childSessionId,
                            event: 'SubagentStart',
                            toolName: 'code_spawn_subagent',
                            args: { name: def.name, isolation, modelTier: tier, task: taskPrompt.slice(0, 200) },
                            context: { subagentName: def.name, stage: 'start' },
                        });
                        if (subStartRes?.blocked) {
                            return {
                                ok: false,
                                blocked: true,
                                hookEvent: 'SubagentStart',
                                subagent: def.name,
                                agentName: actorOwner,
                                childSessionId,
                                error: `SubagentStart hook blocked "${def.name}": ${subStartRes.blockingFeedback || 'Blocked by lifecycle hook.'}`,
                            };
                        }
                    }
                    catch (err) {
                        console.warn('[chat-loop] SubagentStart hook execution failed:', err instanceof Error ? err.message : String(err));
                    }
                }
                try {
                    const childLoopRes = await runManagedToolLoop({
                        keys,
                        primaryModel: childPrimaryModel,
                        fallbackModels: [],
                        requestedLevel: tier === 'fast' ? 'LOW' : requestedLevel,
                        workerOffset,
                        cooldownTracker: wsCooldownTracker,
                        contents: [{ role: 'user', parts: [{ text: taskPrompt }] }],
                        systemInstruction: childSystemInstruction,
                        compactionSummary: '',
                        compactionMode,
                        recapGraph: null,
                        focusState: null,
                        dtocState: null,
                        contextIndex: null,
                        enableFocusTools: false,
                        taskQuery: taskPrompt,
                        routingMode: 'deterministic',
                        pinPrimaryModel: true,
                        banditRouter: null,
                        cscrRouter: null,
                        enableStepRoleRouting: false,
                        threadRole: 'side',
                        quotaSummary: wsCtx?.getQuotaSummary?.() || localEdge?.getQuotaSummary?.() || null,
                        quotaToday: deps.readQuotaTodaySnapshot(),
                        toolDeclarations: childToolDecls,
                        resolveToolDeclarations: () => [...childToolDecls],
                        round: 0,
                        maxRounds: childMaxRounds,
                        sharedStepBudget,
                        runId: toolCtx.runId,
                        workspaceId: wsId,
                        thunkPool: wsThunkPool,
                        resolveWorkspaceStateEpoch: createWorkspaceStateEpochResolver(() => String(childSessionId || '')),
                        onQuotaCharge: chargeCompactionQuotaOnce,
                        beforeCompact: typeof codingMgrForSubagents?.runLifecycleHooks === 'function'
                            ? async ({ stage, round, turnCount }: { stage: string; round: number; turnCount: number }) => {
                                try {
                                    const pcRes = await codingMgrForSubagents.runLifecycleHooks?.({
                                        workspaceId: wsId,
                                        sessionId: childSessionId,
                                        event: 'PreCompact',
                                        toolName: 'context_compact',
                                        args: { stage, round, turnCount },
                                        context: { subagentName: def.name, stage },
                                    });
                                    if (pcRes?.blocked) {
                                        return { blocked: true, reason: pcRes.blockingFeedback || 'Blocked by PreCompact hook.' };
                                    }
                                }
                                catch (err) {
                                    console.warn('[chat-loop] subagent PreCompact hook failed:', err instanceof Error ? err.message : String(err));
                                }
                                return { blocked: false };
                            }
                            : null,
                        summarizeHistory: ({ prompt }: { prompt: string; models: string[] }) => summarizeExpressLoopHistory({ prompt, models: [DEFAULT_PRIMARY_TEXT_MODEL], keys, isAborted }),
                        isAborted,
                        sleepFn: sleepWithAbort,
                        generateRound: async ({ step, hasMoreModels, primaryTimeoutCount, effectiveLevel, contents: activeContents, systemInstruction: sysInst, toolDeclarations: decls, }: {
                            step: { model: string; [key: string]: unknown };
                            hasMoreModels: boolean;
                            primaryTimeoutCount: number;
                            effectiveLevel: string;
                            contents: unknown;
                            systemInstruction: string;
                            toolDeclarations: unknown[];
                        }) => {
                            childRoundsUsed += 1;
                            return invokeWithClientFallback({
                                step,
                                hasMoreModels,
                                primaryTimeoutCount,
                                effectiveLevel,
                                fn: async (client, thinkingLevelEnum, sig, bumpTimer) => {
                                    const response = await client.models.generateContent({
                                        model: step.model,
                                        contents: activeContents,
                                        config: {
                                            systemInstruction: sysInst,
                                            thinkingConfig: { thinkingLevel: thinkingLevelEnum },
                                            ...(decls.length ? { tools: [{ functionDeclarations: decls }] } : {}),
                                            abortSignal: sig,
                                        },
                                    });
                                    bumpTimer();
                                    const extracted = extractGeminiFunctionCalls(response);
                                    const text = extracted.text || (!extracted.functionCalls.length && typeof response?.text === 'string' ? response.text : '');
                                    return {
                                        functionCalls: extracted.functionCalls,
                                        text,
                                        content: extracted.content,
                                        usageMetadata: response?.usageMetadata || null,
                                    };
                                },
                            });
                        },
                        streamFinalAnswer: async ({ step, hasMoreModels, primaryTimeoutCount, effectiveLevel, contents: activeContents, systemInstruction: sysInst, }: {
                            step: { model: string; [key: string]: unknown };
                            hasMoreModels: boolean;
                            primaryTimeoutCount: number;
                            effectiveLevel: string;
                            contents: unknown;
                            systemInstruction: string;
                        }) => invokeWithClientFallback({
                            step,
                            hasMoreModels,
                            primaryTimeoutCount,
                            effectiveLevel,
                            fn: async (client, thinkingLevelEnum, sig, bumpTimer) => {
                                const finalStream = await client.models.generateContentStream({
                                    model: step.model,
                                    contents: activeContents,
                                    config: {
                                        systemInstruction: sysInst,
                                        thinkingConfig: { thinkingLevel: thinkingLevelEnum },
                                        abortSignal: sig,
                                    },
                                });
                                let full = '';
                                for await (const chunk of iterateStreamWithAbort(finalStream, sig)) {
                                    if (isAborted())
                                        break;
                                    bumpTimer();
                                    const text = chunk?.text;
                                    if (text)
                                        full += text;
                                }
                                childFinalText = full;
                                return full;
                            },
                        }),
                        executeCallBatch: async ({ calls, round: curRound }: { calls: Array<{ id?: string; name?: string; args?: Record<string, unknown>; fc?: { id?: string; name?: string; args?: Record<string, unknown> } }>; round: number }) => {
                            childToolCtx.currentRound = curRound;
                            const responseParts: Array<Record<string, unknown>> = [];
                            for (let i = 0; i < calls.length; i++) {
                                if (isAborted())
                                    break;
                                const rawEntry = calls[i];
                                const fc = rawEntry?.fc ? rawEntry.fc : rawEntry;
                                if (!allowedToolSet.has(String(fc?.name || ''))) {
                                    responseParts.push({
                                        functionResponse: {
                                            ...(fc?.id ? { id: fc.id } : {}),
                                            name: fc?.name || 'unknown',
                                            response: { result: { ok: false, error: `Tool "${fc?.name}" is not in subagent "${def.name}" allowlist.` } },
                                        },
                                    });
                                    continue;
                                }
                                const singleOut = await runExpressSingleToolCall({
                                    fc: { ...fc, name: String(fc?.name || '') },
                                    mcpLookup: mcpBundle.toolLookup,
                                    toolCtx: childToolCtx,
                                    callbacks: {
                                        onToolEvent: (ev: Record<string, unknown>) => callbacks.onToolEvent?.({
                                            ...ev,
                                            layerLabel: `Subagent(${safeSlug}) · ${String(ev.layerLabel || ev.name || '')}`,
                                        }),
                                    },
                                    stepSeq: Math.max(0, Number(curRound || 0) * 1000 + i),
                                });
                                const resObj = singleOut?.responsePart?.functionResponse?.response?.result;
                                const resolvedSubInspect = fc.name === 'code_inspect' ? resolveCodeInspectDispatch(fc.args || {}) : null;
                                const effSubTool = resolvedSubInspect && resolvedSubInspect.ok ? resolvedSubInspect.targetToolName : fc.name;
                                const effSubArgs = resolvedSubInspect && resolvedSubInspect.ok ? resolvedSubInspect.targetArgs : (fc.args || {});
                                if (resObj?.ok &&
                                    (effSubTool === 'code_write_file' || effSubTool === 'code_edit_file' || effSubTool === 'code_rollback') &&
                                    resObj.path) {
                                    childChangedSet.add(String(resObj.path));
                                }
                                if (effSubTool === 'code_apply_patch' && resObj?.ok && Array.isArray(resObj.appliedFiles)) {
                                    for (const af of resObj.appliedFiles) {
                                        if (af?.path)
                                            childChangedSet.add(String(af.path));
                                    }
                                }
                                if (effSubTool === 'code_diagnostics') {
                                    childVerificationRan = true;
                                    childChecksRun.push('code_diagnostics');
                                    if (!resObj?.ok || Number(resObj?.errorCount || 0) > 0)
                                        childVerificationPassed = false;
                                }
                                else if (effSubTool === 'code_exec') {
                                    childVerificationRan = true;
                                    const cmdLabel = [effSubArgs.command, ...(Array.isArray(effSubArgs.args) ? effSubArgs.args.slice(0, 2) : [])]
                                        .filter(Boolean)
                                        .join(' ');
                                    if (cmdLabel)
                                        childChecksRun.push(cmdLabel);
                                    if (!resObj?.ok)
                                        childVerificationPassed = false;
                                }
                                if (singleOut?.responsePart) {
                                    responseParts.push(singleOut.responsePart);
                                }
                                else {
                                    childVerificationPassed = false;
                                    responseParts.push({
                                        functionResponse: {
                                            ...(fc?.id ? { id: fc.id } : {}),
                                            name: fc?.name || 'unknown',
                                            response: {
                                                result: {
                                                    ok: false,
                                                    blocked: true,
                                                    requiresApproval: Boolean(singleOut?.approval || singleOut?.takeover),
                                                    error: `Tool "${fc?.name}" requires interactive human confirmation and cannot execute autonomously inside a subagent.`,
                                                },
                                            },
                                        },
                                    });
                                }
                            }
                            return { paused: false, responseParts };
                        },
                    });
                    if (isolation === 'worktree') {
                        try {
                            const diffOut = await codingMgrForSubagents?.getDiff?.({ workspaceId: wsId, sessionId: childSessionId });
                            if (diffOut?.ok && Array.isArray(diffOut.files)) {
                                for (const df of diffOut.files) {
                                    if (df?.path)
                                        childChangedSet.add(String(df.path));
                                }
                            }
                        }
                        catch (err) {
                            console.warn('[chat-loop] subagent diff collection failed:', err instanceof Error ? err.message : String(err));
                        }
                    }
                    const parsedJson = extractSubagentJsonSummary(childFinalText);
                    const fallbackFindings = childFinalText
                        ? childFinalText
                            .split('\n')
                            .map(line => line.trim())
                            .filter(Boolean)
                            .slice(0, 8)
                        : [];
                    const normalizedSummary = normalizeSubagentSummary({
                        status: parsedJson?.status || (childLoopRes?.completed ? 'completed' : 'failed'),
                        findings: Array.isArray(parsedJson?.findings) && parsedJson.findings.length ? parsedJson.findings : fallbackFindings,
                        changedFiles: [
                            ...(Array.isArray(parsedJson?.changedFiles) ? parsedJson.changedFiles : []),
                            ...Array.from(childChangedSet),
                        ],
                        branch: childBranch,
                        verification: {
                            passed: parsedJson?.verification?.passed ?? (childVerificationRan ? childVerificationPassed : Boolean(childLoopRes?.completed)),
                            summary: parsedJson?.verification?.summary ||
                                (childVerificationRan
                                    ? `${childChecksRun.length} check(s) ${childVerificationPassed ? 'passed' : 'failed'}`
                                    : 'No verification checks executed'),
                            checksRun: Array.isArray(parsedJson?.verification?.checksRun) && parsedJson.verification.checksRun.length
                                ? parsedJson.verification.checksRun
                                : childChecksRun,
                        },
                        confidence: parsedJson?.confidence,
                    });
                    let subagentStopHooks: SubagentHookResult | null = null;
                    if (typeof codingMgrForSubagents?.runLifecycleHooks === 'function') {
                        try {
                            subagentStopHooks = await codingMgrForSubagents.runLifecycleHooks({
                                workspaceId: wsId,
                                sessionId: childSessionId,
                                event: 'SubagentStop',
                                toolName: 'code_spawn_subagent',
                                args: { name: def.name, status: normalizedSummary.status, changedFiles: normalizedSummary.changedFiles },
                                context: { subagentName: def.name, stage: 'stop' },
                            });
                        }
                        catch (err) {
                            console.warn('[chat-loop] SubagentStop hook failed:', err instanceof Error ? err.message : String(err));
                        }
                    }
                    return {
                        ok: !subagentStopHooks?.blocked,
                        subagent: def.name,
                        agentName: actorOwner,
                        childSessionId,
                        branch: childBranch,
                        isolation,
                        modelTier: tier,
                        model: childPrimaryModel,
                        roundsUsed: childRoundsUsed,
                        allowedTools: effectiveToolNames,
                        summary: normalizedSummary,
                        ...(subagentStopHooks?.blocked
                            ? {
                                stopBlocked: true,
                                hookEvent: 'SubagentStop',
                                hookWarning: subagentStopHooks.blockingFeedback || 'Blocked by SubagentStop lifecycle hook.',
                            }
                            : {}),
                        ...(subagentStopHooks?.results?.length ? { subagentStopHookResults: subagentStopHooks.results } : {}),
                    };
                }
                catch (err) {
                    return {
                        ok: false,
                        subagent: def.name,
                        agentName: actorOwner,
                        childSessionId,
                        branch: childBranch,
                        isolation,
                        modelTier: tier,
                        model: childPrimaryModel,
                        roundsUsed: childRoundsUsed,
                        error: String((err instanceof Error ? err.message : err) || 'Subagent execution failed').slice(0, 300),
                        summary: normalizeSubagentSummary({
                            status: 'failed',
                            findings: [String((err instanceof Error ? err.message : err) || 'Subagent execution failed').slice(0, 300)],
                            changedFiles: Array.from(childChangedSet),
                            branch: childBranch,
                            verification: { passed: false, summary: 'Subagent aborted on error', checksRun: childChecksRun },
                            confidence: 0.1,
                        }),
                    };
                }
                finally {
                    if (acquiredLeaseId) {
                        try {
                            codingMgrForSubagents?.releaseTeamLease?.({
                                workspaceId: wsId,
                                leaseId: acquiredLeaseId,
                                owner: actorOwner,
                            });
                        }
                        catch (err) {
                            console.warn('[chat-loop] workspace lease release failed:', err instanceof Error ? err.message : String(err));
                        }
                    }
                }
            };
}
