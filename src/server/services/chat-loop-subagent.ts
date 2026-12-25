// @ts-nocheck
// Isolated subagent spawner extracted from chat-loop-managed-loop.ts.
import { extractGeminiFunctionCalls, makeThreadUid } from '../../../web/lib/project-core.mjs';
import {
  normalizeSubagentSummary,
  resolveCodeInspectDispatch,
  resolveSubagentModelTier,
  resolveSubagentToolAllowlist,
} from '../../../web/lib/coding-session-core.mjs';
import { runManagedToolLoop } from '../../../web/lib/managed-agent-harness.mjs';
import { iterateStreamWithAbort, sleepWithAbort } from './ai-runtime.js';
import { extractSubagentJsonSummary, pickSubagentModelForTier } from './chat-loop-helpers.js';

export function createSpawnSubagent({
  deps,
  summarizeExpressLoopHistory,
  runExpressSingleToolCall,
  keys,
  callbacks,
  isAborted,
  localEdge,
  primaryModel,
  requestedLevel,
  threadRole,
  roleFallbackModels,
  systemInstruction,
  workerOffset,
  maxRounds,
  wsId,
  wsCtx,
  wsCooldownTracker,
  wsPilotRouter,
  wsCscrRouter,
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
}) {
  return             toolCtx.spawnSubagent = async (subArgs = {}) => {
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
                const parentSum = codingMgrForSubagents.getSessionSummary?.(wsId, parentSessionId);
                if (!parentSum?.ok || !parentSum.session) {
                    return {
                        ok: false,
                        status: 404,
                        error: `Parent coding session "${parentSessionId}" not found.`,
                    };
                }
                const parentAvailNames = toolDecls.map((d) => String(d?.name || '')).filter(Boolean);
                const requestedName = String(subArgs.name || '').trim();
                let def = null;
                if (requestedName) {
                    const resolvedDef = codingMgrForSubagents.resolveSubagentDefinition?.({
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
                const effectiveToolNames = resolveSubagentToolAllowlist(def, parentAvailNames, { allowHitlTools: false }).filter((name) => !(curDepth + 1 >= 2 && name === 'code_spawn_subagent'));
                const allowedToolSet = new Set(effectiveToolNames);
                const childToolDecls = toolDecls.filter((d) => allowedToolSet.has(String(d?.name || '')));
                const tier = resolveSubagentModelTier(subArgs.model || def.model || def.modelTier);
                const childPrimaryModel = pickSubagentModelForTier(tier, primaryModel, roleFallbackModels);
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
                    const childStart = await codingMgrForSubagents.startSession?.({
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
                    const acq = codingMgrForSubagents.acquireTeamLease?.({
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
                const childChangedSet = new Set();
                const childChecksRun = [];
                let childVerificationPassed = true;
                let childVerificationRan = false;
                let childRoundsUsed = 0;
                let childFinalText = '';
                const childToolCtx = {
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
                        fallbackModels: roleFallbackModels.filter((m) => m !== childPrimaryModel),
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
                        banditRouter: wsPilotRouter,
                        cscrRouter: wsCscrRouter,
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
                            ? async ({ stage, round, turnCount }) => {
                                try {
                                    const pcRes = await codingMgrForSubagents.runLifecycleHooks({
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
                        summarizeHistory: ({ prompt, models }) => summarizeExpressLoopHistory({ prompt, models, keys, isAborted }),
                        isAborted,
                        sleepFn: sleepWithAbort,
                        generateRound: async ({ step, hasMoreModels, primaryTimeoutCount, effectiveLevel, contents: activeContents, systemInstruction: sysInst, toolDeclarations: decls, }) => {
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
                        streamFinalAnswer: async ({ step, hasMoreModels, primaryTimeoutCount, effectiveLevel, contents: activeContents, systemInstruction: sysInst, }) => invokeWithClientFallback({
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
                        executeCallBatch: async ({ calls, round: curRound }) => {
                            childToolCtx.currentRound = curRound;
                            const responseParts = [];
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
                                    fc,
                                    mcpLookup: mcpBundle.toolLookup,
                                    toolCtx: childToolCtx,
                                    callbacks: {
                                        onToolEvent: (ev) => callbacks.onToolEvent?.({
                                            ...ev,
                                            layerLabel: `Subagent(${safeSlug}) · ${ev.layerLabel || ev.name}`,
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
                            const diffOut = await codingMgrForSubagents.getDiff?.({ workspaceId: wsId, sessionId: childSessionId });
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
                    let subagentStopHooks = null;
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
                        error: String(err?.message || err || 'Subagent execution failed').slice(0, 300),
                        summary: normalizeSubagentSummary({
                            status: 'failed',
                            findings: [String(err?.message || err || 'Subagent execution failed').slice(0, 300)],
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
                            codingMgrForSubagents.releaseTeamLease?.({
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
