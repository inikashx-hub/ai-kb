import {
  sanitizeMcpId,
} from "./mcp-helpers.mjs";
import {
  KB_TOOL_NAMES,
  getKbToolDeclarations,
} from "../../../web/lib/project-core.mjs";
import {
  getKbToolLayerHint,
} from "../../../web/lib/kb-tools-core.mjs";
import {
  filterToolDeclarationsByScope,
  isToolAllowedByConnectors,
} from "../../../web/lib/duet-core.mjs";
import {
  buildWorkspaceWriteApprovalRequest,
  executeWorkspaceTool,
  getWorkspaceToolDeclarations,
  isWorkspaceTool,
  isWorkspaceWriteTool,
} from "../../../web/lib/workspace-core.mjs";
import {
  buildWebCredentialApprovalRequest,
  buildWebInteractiveApprovalRequest,
  detectLoginOr2faWall,
  formatWebCitationSource,
  getWebRunnerToolDeclarations,
  isWebCredentialTool,
  isWebInteractiveTool,
  normalizeTraceStep,
} from "../../../web/lib/web-runner-core.mjs";
import {
  buildSandboxClientToolRequest,
  getSandboxLanguageForTool,
  getSandboxToolDeclarations,
  isSandboxTool,
  isVmWorkspaceTool,
  sanitizeSandboxResult,
  shouldEscalateSandboxTool,
} from "../../../web/lib/sandbox-core.mjs";
import {
  DEFAULT_RUN_SLICE_ROUNDS,
  DEFAULT_WORKER_ALARM_DELAY_MS,
  RUN_EVENT_TYPES,
  clampSliceRounds,
  normalizeSandboxMode,
} from "../../../web/lib/run-state-core.mjs";
import {
  DECLASSIFY_RUN_ARTIFACT_DECLARATION,
  READ_RUN_ARTIFACT_DECLARATION,
  RESTORE_TOOL_OUTPUT_DECLARATION,
  buildLoopCheckpoint,
  createRepeatCallDetector,
  createSharedRunStepBudget,
  normalizeDtocState,
  resolveDtocRestoration,
} from "../../../web/lib/agent-loop-core.mjs";
import {
  detectPreferenceAmbiguityFork,
} from "../../../web/lib/agent-runtime-core.mjs";
import {
  isVertexExpressKey,
} from "../../../web/lib/gemini-cascade-core.mjs";
import {
  runManagedToolLoop,
} from "../../../web/lib/managed-agent-harness.mjs";
import {
  normalizeSelfHealingState,
} from "../../../web/lib/self-healing-core.mjs";
import {
  bindPlanTemplateSlotsWithCascade,
} from "../../../web/lib/agentic-plan-cache-core.mjs";
import {
  normalizeContextPilotIndex,
} from "../../../web/lib/contextpilot-core.mjs";
import {
  createTransientSequence,
} from "../../../web/lib/transient-seq-core.mjs";
import {
  evaluateSafeMcpLookahead,
  inspectOutboundPayloadDlp,
  scrubSecretsFromText,
} from "../../../web/lib/security-core.mjs";
import {
  classifyToolCapabilities,
  evaluateWorkspaceScriptAndExecGate,
  verifyMutatingToolCommitReceipt,
} from "../../../web/lib/structural-policy-core.mjs";
import {
  addIfcDeclassificationToState,
  addIfcEndorsementToState,
  buildIfcDeclassificationRecord,
  classifySourceIfcLabel,
  normalizeRunIfcState,
  recordRunIfcEvent,
  redactTextForSafeDeclassification,
} from "../../../web/lib/fides-ifc-core.mjs";
import {
  PROGENT_NARROW_POLICY_DECLARATION,
  deriveInitialProgentPolicy,
  evaluateProgentToolCall,
  narrowProgentPolicy,
  normalizeProgentPolicy,
} from "../../../web/lib/progent-policy-core.mjs";
import {
  evaluateDeterministicFinancialGuardrail,
} from "../../../web/lib/financial-policy-core.mjs";
import {
  commitRacStepOutcome,
  evaluateRacStepAuthorization,
  normalizeRacState,
  reanchorRacLineage,
} from "../../../web/lib/rac-lineage-core.mjs";
import {
  classifyWorkspaceArtifactKind,
} from "../../../web/lib/agent-libos-core.mjs";
import {
  MCP_DISCOVER_TOOL_NAME,
  prependSchemaHintsToDeclarations,
} from "../../../web/lib/mcp-core.mjs";
import {
  DEFAULT_DOMAIN_PACK_ID,
  getStudyRuntimeFeatureDefaults,
} from "../../../web/lib/domain-packs-core.mjs";
import {
  buildCredentialFillToolResult,
  generateTotpCode,
  parseOnePasswordConnectConfig,
  resolveConnectItemCredentials,
} from "../../../web/lib/credential-vault-core.mjs";
import {
  REMEM_TIMELINE_TOOL_DECLARATION,
} from "../../../web/lib/knowledge-graph-core.mjs";
import {
  classifyUntrustedReadSource,
  evaluateCapabilityDataFlow,
  guardQuarantinedArtifactRead,
  normalizeCapabilityVarMap,
  resolveCapabilityHandlesInArgs,
} from "../../../web/lib/capability-isolation-core.mjs";

import { createWorkerToolLoopCallers } from "./tool-loop-callers.mjs";
import { createWorkerToolLoopBatchHandler } from "./tool-loop-batch.mjs";

export function createContinueWorkerToolLoop({
  MAX_JOB_TEXT_CHARS,
  makeUid,
  buildGeminiUrl,
  fetchWorkerPublicHtml,
  collectGeminiKeys,
}) {
  return async function continueWorkerToolLoop({ jobId, runId = "", kind, threadId, targetNodeId, primaryModel, fallbackModels, requestedLevel, workerOffset, systemInstruction, loopContents, compactionSummary = "", compactionMode = "recap_hybrid", recapGraph = null, focusState = null, dtocState = null, contextIndex = null, racState = null, selfHealingState = null, partialText = "", toolCalls, traceSteps = [], addedSources, round, maxRounds, sliceRounds = DEFAULT_RUN_SLICE_ROUNDS, sandboxMode = "cloud_vm", sandboxAutoRun = false, sandboxHasOpenTab = false, preferredRuntime = "", isAutonomous = false, signal, remainingCalls = [], pendingCall = null, completedResponseParts = [], forceDecision = null, topicScope = "", routineId = "", enablePlanCache = undefined, enableFocusTools = undefined, enableSpeculativeCache = undefined, enableCheckpointElision = undefined, filterEnabled = true, enableTools = true, allowedConnectors = [], taintedReasons = [], capabilityVars = {}, ifcState = null, progentPolicy = null, citedSources = null, recentCallSignatures = [], loopGuardState = null, sharedBudgetStats = null, domainPackId = "", workspaceTokens = {} }) {
    const activePack = this.getActiveDomainPack(domainPackId || "");
    const workerRuntimeDefaults = getStudyRuntimeFeatureDefaults(activePack);
    const effectiveEnablePlanCache = enablePlanCache !== undefined ? Boolean(enablePlanCache) : workerRuntimeDefaults.enablePlanCache;
    const effectiveEnableFocusTools = enableFocusTools !== undefined ? enableFocusTools : workerRuntimeDefaults.enableFocusTools;
    const effectiveEnableSpeculativeCache = enableSpeculativeCache !== undefined ? Boolean(enableSpeculativeCache) : workerRuntimeDefaults.enableSpeculativeToolCache;
    const effectiveEnableCheckpointElision = enableCheckpointElision !== undefined ? Boolean(enableCheckpointElision) : workerRuntimeDefaults.enableCheckpointElision;
    const activeRunId = runId || this.ensureDurableRunForJob({ jobId, threadId, kind, sandboxMode, primaryModel, maxSteps: maxRounds, progentPolicy });
    const existingWorkerRun = this.getDurableRun(activeRunId, { includeSteps: false });
    const effectiveSliceRounds = clampSliceRounds(sliceRounds);
    const normalizedSandboxMode = isAutonomous ? "cloud_vm" : normalizeSandboxMode(sandboxMode);
    const threadRole = loopContents?.threadRole || "worker";
    const repeatDetector = createRepeatCallDetector({
      windowRounds: 3,
      threshold: 3,
      initialHistory: Array.isArray(recentCallSignatures) ? recentCallSignatures : [],
      initialState: loopGuardState?.repeatState || null,
    });
    const workerBudgetLimit = Number(sharedBudgetStats?.limit ?? maxRounds) || maxRounds;
    const sharedStepBudget = createSharedRunStepBudget(workerBudgetLimit);
    const restoredBudgetUsed = Math.max(0, Math.floor(Number(sharedBudgetStats?.used) || 0));
    if (restoredBudgetUsed > 0) {
      sharedStepBudget.consume(Math.min(restoredBudgetUsed, sharedStepBudget.remaining()));
    }
    const initialMessages = Array.isArray(loopContents.messages) ? [...loopContents.messages] : [...(loopContents || [])];
    const lastWorkerUserMsg = [...initialMessages].reverse().find((m) => m?.role === "user");
    const workerIntentText = Array.isArray(lastWorkerUserMsg?.parts)
      ? lastWorkerUserMsg.parts.map((p) => (typeof p?.text === "string" ? p.text : "")).join(" ").slice(0, 1000)
      : "";
    const rawMcpBundle = enableTools !== false && threadRole !== "side"
      ? await this.buildWorkerMcpToolBundleAsync(threadRole, { userIntentText: workerIntentText, signal })
      : { declarations: [], toolLookup: new Map() };
    const kbDeclarations = enableTools !== false && threadRole !== "side" ? getKbToolDeclarations() : [];
    const wsDeclarations = enableTools !== false && threadRole !== "side" ? getWorkspaceToolDeclarations({ slotDefs: activePack.workspaceSlots }) : [];
    const webDeclarations = enableTools !== false && threadRole !== "side" ? getWebRunnerToolDeclarations() : [];
    const sandboxDeclarations = enableTools !== false && threadRole !== "side" ? getSandboxToolDeclarations() : [];
    const scopedTools = filterToolDeclarationsByScope({
      allowedConnectors,
      kbDeclarations,
      workspaceDeclarations: wsDeclarations,
      webDeclarations,
      sandboxDeclarations,
      mcpBundle: rawMcpBundle,
    });
    const mcpBundle = scopedTools.mcpBundle;
    const usedMcpTools = Array.isArray(toolCalls)
      ? toolCalls.filter((t) => String(t?.name || "").startsWith("mcp__")).map((t) => t.name)
      : [];
    let lastUsedMcpTool = usedMcpTools.length ? usedMcpTools[usedMcpTools.length - 1] : "";
    const kbToolSet = new Set(KB_TOOL_NAMES);
    const allToolDeclarations = enableTools !== false && threadRole !== "side"
      ? prependSchemaHintsToDeclarations([
          ...scopedTools.allDeclarations,
          READ_RUN_ARTIFACT_DECLARATION,
          RESTORE_TOOL_OUTPUT_DECLARATION,
          DECLASSIFY_RUN_ARTIFACT_DECLARATION,
          PROGENT_NARROW_POLICY_DECLARATION,
          REMEM_TIMELINE_TOOL_DECLARATION,
        ])
      : prependSchemaHintsToDeclarations([...scopedTools.allDeclarations]);
    const records = Array.isArray(toolCalls) ? [...toolCalls] : [];
    const traceSeq = createTransientSequence(
      Array.isArray(traceSteps) ? traceSteps.map(normalizeTraceStep) : []
    );
    const sources = Array.isArray(addedSources) ? [...addedSources] : [];
    const turnTaintedReasons = Array.isArray(taintedReasons) ? [...taintedReasons] : [];
    let hydratedRunIfc = normalizeRunIfcState(ifcState);
    if (forceDecision?.approved) {
      if (forceDecision.ifcEndorsement) {
        hydratedRunIfc = addIfcEndorsementToState(hydratedRunIfc, forceDecision.ifcEndorsement);
      }
      if (forceDecision.ifcDeclassification) {
        hydratedRunIfc = addIfcDeclassificationToState(hydratedRunIfc, forceDecision.ifcDeclassification);
      }
    }
    const activeProgentPolicy = normalizeProgentPolicy(
      (forceDecision?.approved && forceDecision?.progentPolicy)
        ? forceDecision.progentPolicy
        : (progentPolicy ||
            existingWorkerRun?.progentPolicy ||
            deriveInitialProgentPolicy({
              runId: activeRunId,
              userIntentText: workerIntentText,
              allowedConnectors: scopedTools.scope,
            })),
      activeRunId
    );
    let latestCompactionSummary = String(compactionSummary || "");
    let latestRecapGraph = recapGraph || existingWorkerRun?.recapGraph || null;
    let latestFocusState = focusState || existingWorkerRun?.focusState || null;
    let latestDtocState = normalizeDtocState(dtocState || existingWorkerRun?.dtocState || null);
    let latestContextIndex = normalizeContextPilotIndex(contextIndex || existingWorkerRun?.contextIndex || null);
    let latestSelfHealingState = (selfHealingState || existingWorkerRun?.selfHealingState)
      ? normalizeSelfHealingState(selfHealingState || existingWorkerRun?.selfHealingState)
      : null;
    let hydratedRacState = normalizeRacState(racState || existingWorkerRun?.racState || null, {
      runId: activeRunId,
      sessionId: String(threadId || ""),
      workspaceId: "default",
      isAutonomous,
    });
    if (forceDecision?.approved && forceDecision?.racReanchor) {
      hydratedRacState = reanchorRacLineage(hydratedRacState, {
        approvalId: String(forceDecision.approvalId || ""),
        authorizedBy: "human_hitl",
        reason: "Interactive Action Card human root re-anchor",
        round: Number(round || 0),
      });
    }
    let gatheredText = String(partialText || "");
    const toolCtx = {
      jobId,
      runId: activeRunId,
      currentRound: Number(round || 0),
      activePack,
      topicScope: String(topicScope || ""),
      defaultIntent: threadRole === "coordinator" || kind === "synthesize" ? "synth_verify" : "tutor",
      qbatRole: threadRole === "coordinator" || kind === "synthesize" ? "coordinator" : "tutor",
      filterEnabled: filterEnabled !== false,
      allowedConnectors: scopedTools.scope,
      taintedReasons: turnTaintedReasons,
      capabilityVars: normalizeCapabilityVarMap(capabilityVars),
      dtocState: latestDtocState,
      ifcState: hydratedRunIfc,
      progentPolicy: activeProgentPolicy,
      racState: hydratedRacState,
      ephemeralArtifacts: new Map(),
      workspaceTokens: workspaceTokens && typeof workspaceTokens === "object" ? workspaceTokens : {},
      abortSignal: signal || null,
      citedSources: Array.isArray(citedSources) ? citedSources.map((s) => ({ ...s })) : [...sources],
    };
    let lastMeta = { model: primaryModel, fallbackFrom: "", thinkingLevel: requestedLevel };

    const racCommitExecutedStep = (fc, {
      entry = null,
      argsUsed = null,
      okFlag = true,
      singleCallGrant = false,
      tainted = false,
      accessLevel = "",
      builtIn = undefined,
      connectorId = "",
      transport = "",
    } = {}) => {
      if (!toolCtx?.racState || !fc?.name) return;
      const isReadTool = kbToolSet.has(fc.name) || fc.name === "web_browse_extract" || (isWorkspaceTool(fc.name) && !isWorkspaceWriteTool(fc.name));
      const resolvedAccess = accessLevel || (entry ? entry.accessLevel : (isReadTool ? "read" : "write"));
      const resolvedConnId = connectorId || entry?.connectorRow?.id || (kbToolSet.has(fc.name) ? "builtin_kb" : "");
      const resolvedTransport = transport || entry?.connectorRow?.transport || "";
      const isBuiltIn = builtIn !== undefined ? Boolean(builtIn) : Boolean(kbToolSet.has(fc.name) || resolvedTransport === "builtin");
      toolCtx.racState = commitRacStepOutcome(toolCtx.racState, {
        toolName: fc.name,
        rawToolName: entry?.tool?.name || fc.name,
        args: argsUsed || fc.args || {},
        connectorId: resolvedConnId,
        accessLevel: resolvedAccess,
        builtIn: isBuiltIn,
        transport: resolvedTransport,
        round: Number(toolCtx.currentRound || 0),
        ok: Boolean(okFlag),
        singleCallGrant: Boolean(singleCallGrant),
        tainted: Boolean(tainted),
      });
    };

    const upsertToolRecord = (rec) => {
      const idx = records.findIndex((t) => t.id === rec.id);
      if (idx >= 0) records[idx] = { ...records[idx], ...rec };
      else records.push(rec);
      const normTrace = normalizeTraceStep(rec);
      traceSeq.upsert(item => item.id === normTrace.id, prev => (prev ? { ...prev, ...normTrace } : normTrace));
      traceSeq.trimTail(40);
      const tracesSnap = traceSeq.checkpoint().toArray();
      const now = Date.now();
      this.sql.exec(
        "UPDATE jobs SET tool_calls_json = ?, trace_steps_json = ?, added_sources_json = ?, updated_at = ?, updated_at_ms = ? WHERE job_id = ?",
        JSON.stringify(records),
        JSON.stringify(tracesSnap),
        JSON.stringify(sources),
        new Date(now).toISOString(),
        now,
        jobId
      );
      this.broadcast({ type: "job_tool_event", jobId, threadId, toolEvent: rec });
    };

    const loopState = {
      lastUsedMcpTool,
      latestDtocState,
      latestCompactionSummary,
      latestRecapGraph,
      latestFocusState,
      latestContextIndex,
      gatheredText,
      lastMeta,
    };

    const {
      runSingleKbCall,
      runSingleMcpCall,
      runSingleWorkspaceOrWebCall,
    } = createWorkerToolLoopCallers.call(this, {
      makeUid,
      fetchWorkerPublicHtml,
      jobId,
      runId,
      threadId,
      addedSources,
      round,
      preferredRuntime,
      isAutonomous,
      signal,
      topicScope,
      capabilityVars,
      activePack,
      activeRunId,
      mcpBundle,
      sources,
      turnTaintedReasons,
      toolCtx,
      upsertToolRecord,
    });

    const handleCallsBatch = createWorkerToolLoopBatchHandler.call(this, {
      makeUid,
      jobId,
      runId,
      kind,
      threadId,
      targetNodeId,
      primaryModel,
      fallbackModels,
      requestedLevel,
      workerOffset,
      systemInstruction,
      loopContents,
      compactionSummary,
      recapGraph,
      focusState,
      dtocState,
      contextIndex,
      racState,
      partialText,
      toolCalls,
      traceSteps,
      addedSources,
      round,
      maxRounds,
      sliceRounds,
      sandboxMode,
      sandboxAutoRun,
      sandboxHasOpenTab,
      preferredRuntime,
      isAutonomous,
      signal,
      remainingCalls,
      pendingCall,
      completedResponseParts,
      topicScope,
      filterEnabled,
      enableTools,
      allowedConnectors,
      taintedReasons,
      capabilityVars,
      activePack,
      activeRunId,
      effectiveSliceRounds,
      normalizedSandboxMode,
      threadRole,
      repeatDetector,
      initialMessages,
      workerIntentText,
      scopedTools,
      mcpBundle,
      usedMcpTools,
      kbToolSet,
      allToolDeclarations,
      records,
      traceSeq,
      sources,
      turnTaintedReasons,
      toolCtx,
      racCommitExecutedStep,
      upsertToolRecord,
      runSingleKbCall,
      runSingleMcpCall,
      runSingleWorkspaceOrWebCall,
      loopState,
      loopGuardState,
    });

    const fetcher = typeof this.env.__FETCH_GEMINI === "function" ? this.env.__FETCH_GEMINI : fetch;
    const loopRes = await runManagedToolLoop({
      keys: collectGeminiKeys(this.env),
      primaryModel,
      fallbackModels,
      requestedLevel,
      workerOffset,
      cooldownTracker: this.cooldownTracker,
      contents: initialMessages,
      systemInstruction,
      compactionSummary: loopState.latestCompactionSummary,
      compactionMode,
      recapGraph: loopState.latestRecapGraph,
      focusState: loopState.latestFocusState,
      dtocState: loopState.latestDtocState,
      contextIndex: loopState.latestContextIndex,
      taskQuery: workerIntentText,
      routingMode: this.env?.ENABLE_ADAPTIVE_ROUTING === "1" ? "auto" : "deterministic",
      banditRouter: this.env?.ENABLE_ADAPTIVE_ROUTING === "1" ? this.pilotRouter : null,
      cscrRouter: this.env?.ENABLE_ADAPTIVE_ROUTING === "1" ? this.cscrRouter : null,
      enableStepRoleRouting: this.env?.ENABLE_ADAPTIVE_ROUTING === "1",
      threadRole,
      quotaSummary: this.getQuotaSummary(),
      qbatFeatures: toolCtx?.qbatInfo?.features || null,
      resolveRoutingContext: () => ({
        qbatFeatures: toolCtx?.qbatInfo?.features || null,
        quotaSummary: this.getQuotaSummary(),
      }),
      toolDeclarations: allToolDeclarations,
      resolveToolDeclarations: () => [...allToolDeclarations],
      round,
      maxRounds,
      sharedStepBudget,
      sliceRounds: effectiveSliceRounds,
      alarmDelayMs: DEFAULT_WORKER_ALARM_DELAY_MS,
      recentCallSignatures,
      loopGuardState,
      runId: activeRunId,
      thunkPool: this.thunkPool,
      enableFocusTools: effectiveEnableFocusTools,
      enableSpeculativeCache: effectiveEnableSpeculativeCache,
      speculativeCache: effectiveEnableSpeculativeCache ? this.speculativeCache : null,
      planCache: effectiveEnablePlanCache ? this.planCache : null,
      enablePlanCache: effectiveEnablePlanCache,
      enableCheckpointElision: effectiveEnableCheckpointElision,
      routineId: String(routineId || ""),
      domainPackId: activePack?.id || "",
      topicScope: String(topicScope || ""),
      allowedConnectors: scopedTools.scope,
      memoryTainted: turnTaintedReasons.length > 0,
      enableSelfHealing: true,
      selfHealingState: latestSelfHealingState,
      resolveToolAccessLevel: (toolName) => {
        const entry = mcpBundle.toolLookup.get(toolName);
        if (entry) return entry.accessLevel === "write" ? "write" : "read";
        if (
          isWorkspaceWriteTool(toolName) ||
          isWebInteractiveTool(toolName) ||
          isWebCredentialTool(toolName) ||
          toolName === "vm_write_file" ||
          toolName === "vm_edit_file" ||
          toolName === "vm_exec"
        ) {
          return "write";
        }
        return "read";
      },
      onSelfHealingEvent: (evt) => {
        if (!evt) return;
        const st = String(evt.state || "");
        if (st === "healed" || st === "exhausted" || st === "blocked") {
          const summaryMsg =
            st === "healed"
              ? `Self-healed ${evt.toolName} (${evt.category}) in ${evt.attempts || 1} attempt(s)`
              : st === "blocked"
                ? `Self-healing halted ${evt.toolName}: ${evt.reason || "security_blocked"}`
                : `Self-healing exhausted ${evt.toolName} (${evt.category})`;
          upsertToolRecord({
            id: makeUid("heal"),
            name: String(evt.toolName || "self_healing"),
            args: {},
            status: st === "healed" ? "done" : "error",
            summary: summaryMsg.slice(0, 140),
            layerLabel: `Self-Healing · ${st === "healed" ? "Healed" : st === "blocked" ? "Policy Stop" : "Diagnostics"}`,
            durationMs: 0,
            addedCiteKeys: [],
          });
          this.appendDurableRunStep(activeRunId, {
            round: Number(evt.round || 0),
            kind: "self_healing",
            toolName: String(evt.toolName || ""),
            status: st === "healed" ? "done" : (st === "blocked" ? "blocked" : "error"),
            summary: summaryMsg.slice(0, 200),
          });
        }
      },
      bindPlanSlots: ({ template, taskQuery: tq, topicScope: ts, keys: kList, cooldownTracker: tr, workerOffset: wOff }) =>
        bindPlanTemplateSlotsWithCascade({
          template,
          taskQuery: tq,
          topicScope: ts,
          keys: kList,
          cooldownTracker: tr,
          workerOffset: wOff,
          fetcher,
          signal,
        }),
      onPlanCacheHit: (hitInfo) => {
        upsertToolRecord({
          id: makeUid("apc"),
          name: "agentic_plan_cache",
          args: { templateId: hitInfo?.templateId || "", stepCount: hitInfo?.stepCount || 0 },
          status: "done",
          summary: `APC cache hit (${hitInfo?.stepCount || 0} steps bound via ${hitInfo?.binderModel || "gemini-3.5-flash-lite"})`,
          layerLabel: "APC · Test-Time Plan Cache",
          durationMs: 1,
          addedCiteKeys: [],
        });
        this.appendDurableRunStep(activeRunId, {
          round: 0,
          kind: "apc_plan_hit",
          toolName: String(hitInfo?.templateId || "apc"),
          status: "done",
          summary: `APC cache hit: ${hitInfo?.stepCount || 0} steps bound via ${hitInfo?.binderModel || "gemini-3.5-flash-lite"}`,
        });
      },
      executePrefetchRead: async ({ toolName, args }) => {
        if (signal?.aborted) return null;
        if (!isToolAllowedByConnectors(toolName, scopedTools.scope, mcpBundle)) return null;
        try {
          if (toolName === "vm_read_file") {
            const vmExec = await this.executeWorkerVmTool("vm_read_file", args || {}, {
              isAutonomous,
              preferredRuntime,
              runId: activeRunId,
              currentRunId: activeRunId,
              jobId,
              authorRole: isAutonomous ? "autonomous_routine" : (threadRole || "worker"),
              confirmed: false,
            });
            if (!vmExec?.toolResult || vmExec.toolResult.ok === false || vmExec.toolResult.error) return null;
            const knownSecrets = this.collectKnownWorkerSecrets();
            if (typeof vmExec.toolResult.content === "string") {
              vmExec.toolResult.content = scrubSecretsFromText(vmExec.toolResult.content, knownSecrets);
            }
            return vmExec;
          }
          if (toolName === "read_pack" || toolName === "read_pack_section" || toolName === "get_source") {
            const kbExec = await this.executeWorkerKbTool(toolName, args || {}, toolCtx);
            if (!kbExec?.toolResult || kbExec.toolResult.error) return null;
            return kbExec;
          }
          if (toolName === "ws_drive_read_file") {
            const enclaveTokens = this.resolveEnclaveWorkspaceTokens(toolCtx.workspaceTokens || {});
            const exec = await executeWorkspaceTool({
              toolName,
              args: args || {},
              tokensMap: enclaveTokens,
              topicScope: toolCtx.topicScope || "",
              citedSources: toolCtx.citedSources,
              slotDefs: toolCtx.activePack?.workspaceSlots || null,
              pack: toolCtx.activePack || null,
              confirmed: false,
              signal,
            });
            if (!exec?.toolResult || exec.toolResult.error || exec.toolResult.authExpired) return null;
            const knownSecrets = this.collectKnownWorkerSecrets(Object.values(enclaveTokens || {}));
            const scrubbedJson = scrubSecretsFromText(JSON.stringify(exec.toolResult || {}), knownSecrets);
            const srcClass = classifyUntrustedReadSource(toolName);
            if (srcClass.untrusted) {
              const qRes = await this.quarantineAndExtractWorkerToolOutput({
                text: scrubbedJson,
                sourceKind: srcClass.sourceKind,
                sourceTool: toolName,
                sourceOrigin: args?.fileId || toolName,
                toolCtx,
                citeKey: exec.toolResult?.citeKey || "",
                maxChars: 12000,
                signal,
              });
              exec.toolResult = {
                ok: true,
                slot: exec.toolResult?.slot || "",
                slotLabel: exec.toolResult?.slotLabel || "",
                ...(exec.toolResult?.fileId ? { fileId: exec.toolResult.fileId } : {}),
                ...qRes.plannerResult,
                content: qRes.plannerResult.securityNotice,
              };
            }
            return exec;
          }
        } catch {}
        return null;
      },
      onSpeculativeCacheHit: ({ call, round: hitRound, entry }) => {
        const hitBadge = entry?.speculative ? "Speculative Hit" : `Cache · ${entry?.tier || "ttl"}`;
        const hitSummary = `${call?.name || "read"} (${hitBadge})`;
        upsertToolRecord({
          id: call?.id || makeUid("tc"),
          name: String(call?.name || ""),
          args: call?.args || {},
          status: "done",
          summary: hitSummary,
          layerLabel: `Asteria Cache · ${entry?.tier || "ttl"}`,
          durationMs: 0,
          addedCiteKeys: [],
        });
        this.appendDurableRunStep(activeRunId, {
          round: Number(hitRound || 0),
          kind: "cache_hit",
          toolName: String(call?.name || ""),
          status: "done",
          summary: hitSummary,
        });
      },
      onQuotaCharge: ({ creditKey, model }) => {
        try {
          this.recordQuotaUsage({
            kind: isAutonomous ? "autonomous" : "interactive",
            model: model || primaryModel,
            routineId: String(routineId || ""),
            role: threadRole,
            creditKey,
          });
        } catch {}
      },
      pendingCall,
      remainingCalls,
      completedResponseParts,
      forceDecision,
      saveArtifact: async (art) => this.saveRunArtifact({ ...art, runId: activeRunId }),
      summarizeHistory: async ({ prompt, models }) => this.summarizeWorkerLoopHistory({ prompt, models, signal }),
      isAborted: () => Boolean(signal?.aborted),
      generateRound: async ({ step, effectiveLevel, contents, systemInstruction: sysInst, toolDeclarations }) =>
        this.executeWorkerGeminiModelStep({
          env: this.env,
          step,
          effectiveLevel,
          contents,
          systemInstruction: sysInst,
          toolDeclarations,
          primaryModel,
          signal,
        }),
      streamFinalAnswer: async ({ step, effectiveLevel, contents, systemInstruction: sysInst, onChunk }) => {
        const bodyObj = {
          contents,
          generationConfig: { thinkingConfig: { thinkingLevel: effectiveLevel } },
        };
        if (sysInst) {
          bodyObj.systemInstruction = { parts: [{ text: sysInst }] };
        }
        const invokeStream = async (useVertex) =>
          fetcher(buildGeminiUrl(step.model, "streamGenerateContent", step.apiKey, { useVertex, altSse: true }), {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            signal,
            body: JSON.stringify(bodyObj),
          });
        let resp = await invokeStream(false);
        if (!resp.ok && isVertexExpressKey(step.apiKey) && [400, 401, 403, 404].includes(resp.status)) {
          resp = await invokeStream(true);
        }
        if (!resp.ok || !resp.body) {
          const errBody = await resp.text().catch(() => "");
          const err = new Error(errBody.slice(0, 300) || `Gemini HTTP ${resp.status}`);
          err.status = resp.status;
          throw err;
        }
        const reader = resp.body.getReader();
        const decoder = new TextDecoder();
        let buf = "";
        let streamedText = "";
        while (true) {
          if (signal?.aborted) break;
          const { value, done } = await reader.read();
          if (done) break;
          buf += decoder.decode(value, { stream: true });
          const lines = buf.split("\n");
          buf = lines.pop() || "";
          for (const rawLine of lines) {
            const ln = rawLine.replace(/\r$/, "");
            if (!ln.startsWith("data:")) continue;
            const payload = ln.slice(5).trim();
            if (!payload || payload === "[DONE]") continue;
            let obj;
            try {
              obj = JSON.parse(payload);
            } catch {
              continue;
            }
            const parts = obj?.candidates?.[0]?.content?.parts || [];
            for (const p of parts) {
              if (!p?.thought && typeof p?.text === "string" && p.text) {
                streamedText += p.text;
                onChunk?.(p.text);
              }
            }
          }
        }
        if (signal?.aborted) throw new Error("Cancelled by user");
        if (!streamedText) throw new Error("Gemini returned an empty stream");
        return streamedText;
      },
      executeCallBatch: async ({ calls, round: curRound, isFirstResumed, completedResponseParts: compParts, forceDecision: batchDecision, activeContents: batchContents, compactionSummary: batchSummary, modelMeta, repeatDetector: batchRepeat }) => {
        if (modelMeta) loopState.lastMeta = modelMeta;
        if (typeof batchSummary === "string") loopState.latestCompactionSummary = batchSummary;
        const batchOut = await handleCallsBatch(
          calls,
          curRound,
          compParts || [],
          isFirstResumed ? batchDecision : null,
          batchContents,
          loopState.latestCompactionSummary,
          batchRepeat
        );
        if (batchOut.paused) {
          return {
            paused: true,
            pausedForApproval: !batchOut.pausedForTakeover,
            pausedForTakeover: Boolean(batchOut.pausedForTakeover),
          };
        }
        return { paused: false, responseParts: batchOut.responseParts || [], dtocState: batchOut.dtocState || loopState.latestDtocState };
      },
      onMeta: (m) => {
        loopState.lastMeta = m;
        const now = Date.now();
        this.sql.exec(
          "UPDATE jobs SET model_used = ?, fallback_from = ?, effective_thinking_level = ?, updated_at = ?, updated_at_ms = ? WHERE job_id = ?",
          String(m.model || ""),
          String(m.fallbackFrom || ""),
          String(m.thinkingLevel || "HIGH"),
          new Date(now).toISOString(),
          now,
          jobId
        );
        this.touchRunHeartbeat(activeRunId);
        this.broadcast({ type: "job_meta", jobId, threadId, meta: m });
      },
      onChunk: (chunk) => {
        if (!chunk) return;
        if (loopState.gatheredText.length < MAX_JOB_TEXT_CHARS) {
          loopState.gatheredText += String(chunk).slice(0, MAX_JOB_TEXT_CHARS - loopState.gatheredText.length);
        }
        this.broadcast({ type: "job_chunk", jobId, threadId, chunk });
      },
      onModelFallback: (info) => {
        this.appendDurableRunStep(activeRunId, {
          round: Number(info.round || 0),
          kind: "model_fallback",
          toolName: String(info.toModel || ""),
          status: "done",
          summary: `Fallback ${info.fromModel} -> ${info.toModel}: ${info.reason || "transient error"}`,
          eventType: RUN_EVENT_TYPES.MODEL_FALLBACK,
        });
        this.updateDurableRun(activeRunId, "running", {
          modelUsed: info.toModel,
          fallbackFrom: info.fromModel,
        });
        this.broadcast({ type: "run_model_fallback", jobId, runId: activeRunId, threadId, ...info });
      },
      onFocusConsolidated: (info) => {
        if (info?.focusState) loopState.latestFocusState = info.focusState;
        upsertToolRecord({
          id: makeUid("focus"),
          name: info?.toolName || "checkpoint_focus",
          args: { phaseLabel: info?.knowledgeBlock?.phaseLabel || "" },
          status: "done",
          summary: `Focus "${info?.knowledgeBlock?.phaseLabel || "phase"}" consolidated (pruned ${Number(info?.prunedTurns || 0)} turns, saved ${Number(info?.savedBytes || 0)}B)`,
          layerLabel: "Focus · Active Context Memory",
          durationMs: 1,
          addedCiteKeys: [],
        });
        this.appendDurableRunStep(activeRunId, {
          round: Number(info?.round || 0),
          kind: "focus_consolidate",
          toolName: String(info?.toolName || "checkpoint_focus"),
          status: "done",
          summary: `Focus "${info?.knowledgeBlock?.phaseLabel || "phase"}" pruned ${Number(info?.prunedTurns || 0)} turns`,
        });
        this.updateDurableRun(activeRunId, "running", {
          focusState: loopState.latestFocusState,
        });
        this.broadcast({ type: "run_focus_consolidated", jobId, runId: activeRunId, threadId, ...info });
      },
      onContextCompacted: (info) => {
        loopState.latestCompactionSummary = String(info.compactionSummary || "");
        if (info.recapGraph) loopState.latestRecapGraph = info.recapGraph;
        if (info.focusState) loopState.latestFocusState = info.focusState;
        if (info.dtocState) {
          loopState.latestDtocState = normalizeDtocState(info.dtocState);
          toolCtx.dtocState = loopState.latestDtocState;
        }
        if (info.contextIndex) loopState.latestContextIndex = info.contextIndex;
        const recapTag = info.stage === "focus_phase"
          ? "Focus active phase pruning"
          : info.llmFallbackToRecap
          ? "ReCAP graph fallback after LLM timeout"
          : info.llmCompactionSkipped
          ? "ReCAP graph zero-LLM"
          : info.recapUsed
          ? "ReCAP + summary"
          : (info.compactorModel || "fallback");
        const summaryMsg = info.compacted
          ? `Compacted ${info.foldedTurnCount} turns (${recapTag})`
          : `Offloaded ${info.offloadedCount} large tool outputs (${info.savedBytes}B saved)`;
        this.appendDurableRunStep(activeRunId, {
          round: Number(info.round || 0),
          kind: "compaction",
          toolName: info.compacted ? (info.compactorModel || "recap-context-graph") : "offload",
          status: "done",
          summary: summaryMsg,
          eventType: RUN_EVENT_TYPES.CONTEXT_COMPACTED,
        });
        this.updateDurableRun(activeRunId, "running", {
          compactionSummary: loopState.latestCompactionSummary,
          ...(loopState.latestRecapGraph ? { recapGraph: loopState.latestRecapGraph } : {}),
          ...(loopState.latestFocusState ? { focusState: loopState.latestFocusState } : {}),
          ...(info.dtocState ? { dtocState: loopState.latestDtocState } : {}),
          ...(loopState.latestContextIndex ? { contextIndex: loopState.latestContextIndex } : {}),
        });
        this.broadcast({ type: "run_context_compacted", jobId, runId: activeRunId, threadId, ...info });
      },
      onRoundCheckpoint: async (info) => {
        const meta = info.meta || loopState.lastMeta;
        loopState.latestCompactionSummary = String(info.compactionSummary || loopState.latestCompactionSummary);
        if (info.recapGraph) loopState.latestRecapGraph = info.recapGraph;
        if (info.focusState) loopState.latestFocusState = info.focusState;
        if (info.dtocState) {
          loopState.latestDtocState = normalizeDtocState(info.dtocState);
          toolCtx.dtocState = loopState.latestDtocState;
        }
        if (info.contextIndex) loopState.latestContextIndex = info.contextIndex;
        if (info.selfHealingState) latestSelfHealingState = normalizeSelfHealingState(info.selfHealingState);
        const cp = buildLoopCheckpoint({
          jobId,
          runId: activeRunId,
          kind,
          threadId,
          targetNodeId,
          model: meta.model,
          requestedPrimaryModel: primaryModel,
          thinkingLevel: meta.thinkingLevel,
          requestedLevel,
          workerOffset,
          threadRole,
          topicScope: toolCtx.topicScope,
          filterEnabled: toolCtx.filterEnabled,
          enableTools: enableTools !== false,
          allowedConnectors: scopedTools.scope,
          systemInstruction,
          loopContents: info.activeContents,
          ropeStore: info.ropeStore || null,
          ropeRootHash: info.ropeRootHash || "",
          hashropeStats: info.hashropeStats || null,
          transientStats: info.transientStats || null,
          recapGraph: loopState.latestRecapGraph,
          focusState: loopState.latestFocusState,
          dtocState: loopState.latestDtocState,
          contextIndex: loopState.latestContextIndex,
          selfHealingState: latestSelfHealingState,
          compactionSummary: loopState.latestCompactionSummary,
          partialText: loopState.gatheredText,
          citedSources: toolCtx.citedSources,
          taintedReasons: turnTaintedReasons,
          capabilityVars: toolCtx.capabilityVars,
          ifcState: toolCtx.ifcState,
          progentPolicy: toolCtx.progentPolicy,
          racState: toolCtx.racState,
          toolCalls: [...records],
          traceSteps: traceSeq.checkpoint().toArray(),
          addedSources: [...sources],
          recentCallSignatures: info.recentCallSignatures,
          loopGuardState: info.loopGuardState || null,
          sandboxMode: normalizedSandboxMode,
          isAutonomous,
          round: info.round,
          maxRounds,
          sliceRounds: effectiveSliceRounds,
          fallbackModels,
        });
        this.sqlTx.transaction(() => {
          this.checkpointWorkerJob(jobId, cp);
          this.updateDurableRun(activeRunId, "running", {
            currentRound: info.round,
            modelUsed: meta.model,
            fallbackFrom: meta.fallbackFrom || "",
            effectiveThinkingLevel: meta.thinkingLevel || "HIGH",
            partialText: loopState.gatheredText,
            compactionSummary: loopState.latestCompactionSummary,
            checkpoint: cp,
            progentPolicy: toolCtx.progentPolicy,
            recapGraph: loopState.latestRecapGraph,
            focusState: loopState.latestFocusState,
            dtocState: loopState.latestDtocState,
            contextIndex: loopState.latestContextIndex,
            ...(latestSelfHealingState ? { selfHealingState: latestSelfHealingState } : {}),
            racState: toolCtx.racState,
            toolCalls: records,
            addedSources: sources,
            taintedReasons: turnTaintedReasons,
          });
        });
      },
      onSlicePause: async (info) => {
        if (typeof this.ctx.storage?.setAlarm !== "function") return false;
        const meta = info.meta || loopState.lastMeta;
        loopState.latestCompactionSummary = String(info.compactionSummary || loopState.latestCompactionSummary);
        if (info.recapGraph) loopState.latestRecapGraph = info.recapGraph;
        if (info.focusState) loopState.latestFocusState = info.focusState;
        if (info.dtocState) {
          loopState.latestDtocState = normalizeDtocState(info.dtocState);
          toolCtx.dtocState = loopState.latestDtocState;
        }
        if (info.contextIndex) loopState.latestContextIndex = info.contextIndex;
        if (info.selfHealingState) latestSelfHealingState = normalizeSelfHealingState(info.selfHealingState);
        const cp = buildLoopCheckpoint({
          jobId,
          runId: activeRunId,
          kind,
          threadId,
          targetNodeId,
          model: meta.model,
          requestedPrimaryModel: primaryModel,
          thinkingLevel: meta.thinkingLevel,
          requestedLevel,
          workerOffset,
          threadRole,
          topicScope: toolCtx.topicScope,
          filterEnabled: toolCtx.filterEnabled,
          enableTools: enableTools !== false,
          allowedConnectors: scopedTools.scope,
          systemInstruction,
          loopContents: info.activeContents,
          ropeStore: info.ropeStore || null,
          ropeRootHash: info.ropeRootHash || "",
          hashropeStats: info.hashropeStats || null,
          transientStats: info.transientStats || null,
          recapGraph: loopState.latestRecapGraph,
          focusState: loopState.latestFocusState,
          dtocState: loopState.latestDtocState,
          contextIndex: loopState.latestContextIndex,
          selfHealingState: latestSelfHealingState,
          compactionSummary: loopState.latestCompactionSummary,
          partialText: loopState.gatheredText,
          citedSources: toolCtx.citedSources,
          taintedReasons: turnTaintedReasons,
          capabilityVars: toolCtx.capabilityVars,
          ifcState: toolCtx.ifcState,
          progentPolicy: toolCtx.progentPolicy,
          racState: toolCtx.racState,
          toolCalls: [...records],
          traceSteps: traceSeq.checkpoint().toArray(),
          addedSources: [...sources],
          recentCallSignatures: info.recentCallSignatures,
          loopGuardState: info.loopGuardState || null,
          sandboxMode: normalizedSandboxMode,
          isAutonomous,
          round: info.round,
          maxRounds,
          sliceRounds: effectiveSliceRounds,
          fallbackModels,
        });
        const nextSliceState = {
          ...cp,
          jobId,
          kind,
          threadId,
          targetNodeId,
          primaryModel,
          fallbackModels,
          requestedLevel,
          workerOffset,
          systemInstruction,
          loopContents: { messages: info.activeContents, threadRole },
          compactionSummary: loopState.latestCompactionSummary,
          recapGraph: loopState.latestRecapGraph,
          focusState: loopState.latestFocusState,
          dtocState: loopState.latestDtocState,
          contextIndex: loopState.latestContextIndex,
          ...(latestSelfHealingState ? { selfHealingState: latestSelfHealingState } : {}),
          partialText: loopState.gatheredText,
          toolCalls: [...records],
          traceSteps: cp.traceSteps,
          addedSources: [...sources],
          round: info.round,
          maxRounds,
          sliceRounds: effectiveSliceRounds,
          sandboxMode: normalizedSandboxMode,
          sandboxAutoRun: Boolean(sandboxAutoRun),
          sandboxHasOpenTab: Boolean(sandboxHasOpenTab),
          preferredRuntime,
          isAutonomous,
          topicScope: toolCtx.topicScope,
          routineId: String(routineId || ""),
          enablePlanCache: effectiveEnablePlanCache,
          enableFocusTools: effectiveEnableFocusTools,
          enableSpeculativeCache: effectiveEnableSpeculativeCache,
          enableCheckpointElision: effectiveEnableCheckpointElision,
          filterEnabled: toolCtx.filterEnabled,
          enableTools: enableTools !== false,
          allowedConnectors: scopedTools.scope,
          taintedReasons: turnTaintedReasons,
          capabilityVars: toolCtx.capabilityVars,
          ifcState: toolCtx.ifcState,
          progentPolicy: toolCtx.progentPolicy,
          racState: toolCtx.racState,
          citedSources: toolCtx.citedSources,
          recentCallSignatures: info.recentCallSignatures,
          loopGuardState: info.loopGuardState || null,
          sharedBudgetStats: sharedStepBudget.snapshot(),
        };
        this.sqlTx.transaction(() => {
          this.checkpointWorkerJob(jobId, cp);
          this.updateDurableRun(activeRunId, "running", {
            currentRound: info.round,
            modelUsed: meta.model,
            fallbackFrom: meta.fallbackFrom || "",
            compactionSummary: loopState.latestCompactionSummary,
            checkpoint: cp,
            progentPolicy: toolCtx.progentPolicy,
            recapGraph: loopState.latestRecapGraph,
            focusState: loopState.latestFocusState,
            dtocState: loopState.latestDtocState,
            contextIndex: loopState.latestContextIndex,
            ...(latestSelfHealingState ? { selfHealingState: latestSelfHealingState } : {}),
            racState: toolCtx.racState,
            pausedSlice: nextSliceState,
          });
        });
        await this.ctx.storage.setAlarm(info.slicePlan.nextAlarmAtMs);
        return true;
      },
      onLoopGuardStop: async ({ verdict, round: loopRound, loopMsg }) => {
        upsertToolRecord({
          id: makeUid("loop"),
          name: verdict.toolName,
          args: {},
          status: "error",
          summary: verdict.promptMessage.slice(0, 140),
          layerLabel: "Loop Guard",
          durationMs: 0,
          addedCiteKeys: [],
        });
        this.appendDurableRunStep(activeRunId, {
          round: loopRound,
          kind: "loop_guard",
          toolName: verdict.toolName,
          status: "stopped",
          summary: verdict.promptMessage.slice(0, 200),
        });
        this.broadcast({ type: "job_chunk", jobId, threadId, chunk: loopMsg });
      },
    });

    if (loopRes.pausedForApproval || loopRes.pausedForTakeover) {
      return { paused: true, pausedForTakeover: Boolean(loopRes.pausedForTakeover) };
    }
    if (loopRes.sliced) {
      return { paused: false, sliced: true };
    }
    if (loopRes.loopStopped) {
      const outText = loopState.gatheredText || loopRes.text || "";
      await this.settleCompletedWorkerJob({
        jobId,
        kind,
        threadId,
        targetNodeId,
        fullText: outText,
        meta: loopRes.meta || loopState.lastMeta,
        addedSources: sources,
        taintedReasons: turnTaintedReasons,
        racState: toolCtx.racState,
      });
      return { paused: false, loopStopped: true };
    }
    if (!loopRes.completed) {
      throw loopRes.lastErr || new Error("All Gemini cascade attempts failed");
    }

    const finalText = loopState.gatheredText || loopRes.text || "";
    await this.settleCompletedWorkerJob({
      jobId,
      kind,
      threadId,
      targetNodeId,
      fullText: finalText,
      meta: loopRes.meta || loopState.lastMeta,
      addedSources: sources,
      taintedReasons: turnTaintedReasons,
      racState: toolCtx.racState,
    });
    return { paused: false };
  }
}

