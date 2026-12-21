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

    const runSingleKbCall = async (fc) => {
      const callId = fc.id || makeUid("tc");
      const layerHint = getKbToolLayerHint(fc.name);
      upsertToolRecord({
        id: callId,
        name: fc.name,
        args: fc.args,
        status: "running",
        layerLabel: layerHint,
        durationMs: 0,
        addedCiteKeys: [],
      });
      try {
        const exec = await this.executeWorkerKbTool(fc.name, fc.args, toolCtx);
        if (Array.isArray(exec.addedSources) && exec.addedSources.length > 0) {
          for (const src of exec.addedSources) {
            sources.push(src);
          }
          this.broadcast({ type: "job_sources_append", jobId, threadId, sources: exec.addedSources });
        }
        upsertToolRecord({
          id: callId,
          name: fc.name,
          args: fc.args,
          status: exec.toolResult?.error ? "error" : "done",
          summary: exec.summary || fc.name,
          layerLabel: exec.layerLabel || layerHint,
          durationMs: Number(exec.durationMs || 0),
          addedCiteKeys: (exec.addedSources || []).map((s) => s.citeKey).filter(Boolean),
        });
        if (!exec.toolResult?.error) {
          toolCtx.ifcState = recordRunIfcEvent(toolCtx.ifcState, {
            round: toolCtx.currentRound ?? 0,
            role: "tool",
            toolName: fc.name,
            callId,
            label: classifySourceIfcLabel(fc.name, { accessLevel: "read", builtIn: true }),
          });
        }
        return {
          functionResponse: {
            ...(fc.id ? { id: fc.id } : {}),
            name: fc.name,
            response: { result: exec.toolResult },
          },
        };
      } catch (err) {
        if (signal?.aborted || err?.name === "AbortError") throw err;
        const msg = String(err?.message || "KB tool call failed");
        upsertToolRecord({
          id: callId,
          name: fc.name,
          args: fc.args,
          status: "error",
          summary: msg.slice(0, 80),
          layerLabel: layerHint,
          durationMs: 0,
          addedCiteKeys: [],
        });
        return {
          functionResponse: {
            ...(fc.id ? { id: fc.id } : {}),
            name: fc.name,
            response: { result: { error: msg } },
          },
        };
      }
    };

    const runSingleMcpCall = async (fc, decisionOverride = null) => {
      const entry = mcpBundle.toolLookup.get(fc.name);
      if (!entry) {
        return {
          functionResponse: { ...(fc.id ? { id: fc.id } : {}), name: fc.name, response: { result: { error: `Tool "${fc.name}" unavailable on Edge Worker` } } },
        };
      }
      const { connectorRow, tool } = entry;
      const callId = fc.id || makeUid("tc");
      const t0 = Date.now();

      if (decisionOverride && !decisionOverride.approved) {
        upsertToolRecord({
          id: callId,
          name: fc.name,
          args: fc.args,
          status: "error",
          summary: `Denied: ${connectorRow.name} · ${tool.name}`,
          layerLabel: `MCP Write · ${connectorRow.name}`,
          durationMs: 0,
          addedCiteKeys: [],
        });
        return {
          functionResponse: { ...(fc.id ? { id: fc.id } : {}), name: fc.name, response: { result: { denied: true, reason: "Denied by student in Wait/Steer banner" } } },
        };
      }

      const rawArgs = decisionOverride?.args && typeof decisionOverride.args === "object" && !Array.isArray(decisionOverride.args)
        ? decisionOverride.args
        : (fc.args || {});
      const mcpCapFlow = evaluateCapabilityDataFlow({
        toolName: fc.name,
        args: rawArgs,
        capabilityVars: toolCtx?.capabilityVars || {},
        accessLevel: entry.accessLevel || "read",
        ifcState: toolCtx?.ifcState || null,
      });
      if (mcpCapFlow.decision === "block" || ((mcpCapFlow.decision === "require_hitl" || mcpCapFlow.requiresEndorsement || mcpCapFlow.requiresDeclassification) && !decisionOverride?.approved)) {
        const capErr = mcpCapFlow.reason || `Blocked "${fc.name}" by CaMeL capability gate.`;
        upsertToolRecord({
          id: callId,
          name: fc.name,
          args: rawArgs,
          status: "error",
          summary: capErr.slice(0, 120),
          layerLabel: "CaMeL Guard · Data-Flow Block",
          durationMs: 0,
          addedCiteKeys: [],
        });
        return {
          functionResponse: { ...(fc.id ? { id: fc.id } : {}), name: fc.name, response: { result: { error: capErr, blockedByDlp: true } } },
        };
      }
      const resolvedBoundary = await resolveCapabilityHandlesInArgs({
        toolName: fc.name,
        args: rawArgs,
        capabilityVars: toolCtx?.capabilityVars || {},
        resolveArtifactTextAsync: (id) => this.resolveWorkerCapabilityArtifactText(id, toolCtx),
        knownSecrets: this.collectKnownWorkerSecrets(),
      });
      if (!resolvedBoundary.ok) {
        const capErr = resolvedBoundary.error || "Unable to resolve CaMeL capability handles.";
        upsertToolRecord({
          id: callId,
          name: fc.name,
          args: rawArgs,
          status: "error",
          summary: capErr.slice(0, 120),
          layerLabel: resolvedBoundary.dlpBlocked ? "DLP Guard · Resolved Payload" : "CaMeL Guard · Handle Error",
          durationMs: 0,
          addedCiteKeys: [],
        });
        return {
          functionResponse: { ...(fc.id ? { id: fc.id } : {}), name: fc.name, response: { result: { error: capErr, ...(resolvedBoundary.dlpBlocked ? { blockedByDlp: true } : {}) } } },
        };
      }
      const finalArgs = resolvedBoundary.resolvedArgs;
      const dlp = inspectOutboundPayloadDlp(fc.name, finalArgs || {});
      if (dlp.blocked) {
        upsertToolRecord({
          id: callId,
          name: fc.name,
          args: rawArgs,
          status: "error",
          summary: dlp.blockReason.slice(0, 120),
          layerLabel: "DLP Guard · Tier 1 Block",
          durationMs: 0,
          addedCiteKeys: [],
        });
        return {
          functionResponse: { ...(fc.id ? { id: fc.id } : {}), name: fc.name, response: { result: { error: dlp.blockReason, blockedByDlp: true, dlpTier: dlp.tier } } },
        };
      }
      upsertToolRecord({
        id: callId,
        name: fc.name,
        args: rawArgs,
        status: "running",
        layerLabel: `MCP · ${connectorRow.name}`,
        durationMs: 0,
        addedCiteKeys: [],
      });

      try {
        const rawRes = await this.executeWorkerMcpTool(connectorRow, tool.name, finalArgs, { signal });
        const textBlocks = (Array.isArray(rawRes?.content) ? rawRes.content : [])
          .filter((b) => b?.type === "text" && b.text)
          .map((b) => String(b.text));
        const knownSecrets = this.collectKnownWorkerSecrets();
        const rawTextSummary = scrubSecretsFromText(
          textBlocks.join("\n\n").slice(0, 10000) || JSON.stringify(rawRes ?? {}),
          knownSecrets
        );
        const nextIdx = sources.length + 1;
        const citeKey = `M${nextIdx}`;
        let mcpPlannerResult = { ok: !rawRes?.isError, citeKey, content: rawTextSummary };
        let citeText = rawTextSummary;
        let qFlagged = false;
        let qHandleTag = "";
        if (connectorRow.transport !== "builtin" && rawTextSummary) {
          const qRes = await this.quarantineAndExtractWorkerToolOutput({
            text: rawTextSummary,
            sourceKind: "mcp",
            sourceTool: fc.name,
            sourceOrigin: `${connectorRow.name}:${tool.name}`,
            toolCtx,
            citeKey,
            maxChars: 10000,
            signal,
          });
          qFlagged = Boolean(qRes.capabilityVar?.injectionSignal?.flagged || qRes.plannerResult.quarantinedRawOnly);
          qHandleTag = qRes.plannerResult.varHandle ? ` (${qRes.plannerResult.varHandle})` : "";
          citeText = qRes.capabilityVar?.typedPayload ? JSON.stringify(qRes.capabilityVar.typedPayload) : qRes.plannerResult.securityNotice;
          mcpPlannerResult = {
            ...qRes.plannerResult,
            ok: !rawRes?.isError,
            citeKey,
            content: qRes.plannerResult.securityNotice,
          };
        }
        const src = {
          citeKey,
          id: `mcp-${sanitizeMcpId(connectorRow.name)}-${sanitizeMcpId(tool.name)}-${sources.length}`,
          title: `${connectorRow.name}: ${tool.name}`,
          category: `MCP · ${connectorRow.name}`,
          url: "",
          relPath: "",
          text: citeText,
        };
        if (!rawRes?.isError && rawTextSummary) {
          sources.push(src);
          this.broadcast({ type: "job_sources_append", jobId, threadId, sources: [src] });
        }
        upsertToolRecord({
          id: callId,
          name: fc.name,
          args: rawArgs,
          status: rawRes?.isError ? "error" : "done",
          summary: decisionOverride?.standingRule
            ? `Auto-approved (${decisionOverride.standingRule.label}): ${connectorRow.name} · ${tool.name} [${citeKey}]${qHandleTag}`
            : `${connectorRow.name}: ${tool.name} [${citeKey}]${qHandleTag}${qFlagged ? " (quarantined)" : ""}`,
          layerLabel: decisionOverride?.standingRule ? "Standing Rule · Auto-Approved" : `MCP · ${connectorRow.name}`,
          durationMs: Date.now() - t0,
          addedCiteKeys: [citeKey],
        });
        if (!rawRes?.isError && !qHandleTag) {
          toolCtx.ifcState = recordRunIfcEvent(toolCtx.ifcState, {
            round: toolCtx.currentRound ?? 0,
            role: "tool",
            toolName: fc.name,
            callId,
            label: classifySourceIfcLabel(fc.name, {
              accessLevel: entry.accessLevel || "read",
              builtIn: connectorRow.transport === "builtin",
            }),
          });
        }
        return {
          functionResponse: { ...(fc.id ? { id: fc.id } : {}), name: fc.name, response: { result: mcpPlannerResult } },
        };
      } catch (err) {
        const msg = String(err?.message || "MCP call failed");
        upsertToolRecord({
          id: callId,
          name: fc.name,
          args: rawArgs,
          status: "error",
          summary: msg.slice(0, 80),
          layerLabel: `MCP · ${connectorRow.name}`,
          durationMs: Date.now() - t0,
          addedCiteKeys: [],
        });
        return {
          functionResponse: { ...(fc.id ? { id: fc.id } : {}), name: fc.name, response: { result: { error: msg } } },
        };
      }
    };

    const runSingleWorkspaceOrWebCall = async (fc, decisionOverride = null) => {
      const callId = fc.id || makeUid("tc");
      const t0 = Date.now();

      if (decisionOverride && !decisionOverride.approved) {
        upsertToolRecord({
          id: callId,
          name: fc.name,
          args: fc.args,
          status: "error",
          summary: `Denied: ${fc.name}`,
          layerLabel: isWorkspaceTool(fc.name) ? "Workspace Write" : "Browser Action",
          durationMs: 0,
          addedCiteKeys: [],
        });
        return {
          functionResponse: { ...(fc.id ? { id: fc.id } : {}), name: fc.name, response: { result: { denied: true, reason: "Denied by student in approval gate" } } },
        };
      }

      const rawArgs = decisionOverride?.args && typeof decisionOverride.args === "object" && !Array.isArray(decisionOverride.args)
        ? decisionOverride.args
        : (fc.args || {});
      const wsWebCapFlow = evaluateCapabilityDataFlow({
        toolName: fc.name,
        args: rawArgs,
        capabilityVars: toolCtx?.capabilityVars || {},
        accessLevel: (isWorkspaceWriteTool(fc.name) || isWebInteractiveTool(fc.name) || isWebCredentialTool(fc.name)) ? "write" : "read",
        ifcState: toolCtx?.ifcState || null,
      });
      if (wsWebCapFlow.decision === "block" || ((wsWebCapFlow.decision === "require_hitl" || wsWebCapFlow.requiresEndorsement || wsWebCapFlow.requiresDeclassification) && !decisionOverride?.approved)) {
        const capErr = wsWebCapFlow.reason || `Blocked "${fc.name}" by CaMeL capability gate.`;
        upsertToolRecord({
          id: callId,
          name: fc.name,
          args: rawArgs,
          status: "error",
          summary: capErr.slice(0, 120),
          layerLabel: "CaMeL Guard · Data-Flow Block",
          durationMs: 0,
          addedCiteKeys: [],
        });
        return {
          functionResponse: { ...(fc.id ? { id: fc.id } : {}), name: fc.name, response: { result: { error: capErr, blockedByDlp: true } } },
        };
      }
      const resolvedWsWeb = await resolveCapabilityHandlesInArgs({
        toolName: fc.name,
        args: rawArgs,
        capabilityVars: toolCtx?.capabilityVars || {},
        resolveArtifactTextAsync: (id) => this.resolveWorkerCapabilityArtifactText(id, toolCtx),
        knownSecrets: this.collectKnownWorkerSecrets(),
      });
      if (!resolvedWsWeb.ok) {
        const capErr = resolvedWsWeb.error || "Unable to resolve CaMeL capability handles.";
        upsertToolRecord({
          id: callId,
          name: fc.name,
          args: rawArgs,
          status: "error",
          summary: capErr.slice(0, 120),
          layerLabel: resolvedWsWeb.dlpBlocked ? "DLP Guard · Resolved Payload" : "CaMeL Guard · Handle Error",
          durationMs: 0,
          addedCiteKeys: [],
        });
        return {
          functionResponse: { ...(fc.id ? { id: fc.id } : {}), name: fc.name, response: { result: { error: capErr, ...(resolvedWsWeb.dlpBlocked ? { blockedByDlp: true } : {}) } } },
        };
      }
      const finalArgs = resolvedWsWeb.resolvedArgs;
      const dlp = inspectOutboundPayloadDlp(fc.name, finalArgs);
      if (dlp.blocked) {
        upsertToolRecord({
          id: callId,
          name: fc.name,
          args: rawArgs,
          status: "error",
          summary: dlp.blockReason.slice(0, 120),
          layerLabel: "DLP Guard · Tier 1 Block",
          durationMs: 0,
          addedCiteKeys: [],
        });
        return {
          functionResponse: { ...(fc.id ? { id: fc.id } : {}), name: fc.name, response: { result: { error: dlp.blockReason, blockedByDlp: true, dlpTier: dlp.tier } } },
        };
      }

      upsertToolRecord({
        id: callId,
        name: fc.name,
        args: rawArgs,
        status: "running",
        layerLabel: isWorkspaceTool(fc.name) ? "Google Workspace" : "Web · Fetch",
        durationMs: 0,
        addedCiteKeys: [],
      });

      if (isWorkspaceTool(fc.name)) {
        const enclaveTokens = this.resolveEnclaveWorkspaceTokens(toolCtx.workspaceTokens || {});
        const packId = toolCtx.activePack?.id || "";
        const exec = await executeWorkspaceTool({
          toolName: fc.name,
          args: finalArgs,
          tokensMap: enclaveTokens,
          topicScope: toolCtx.topicScope || "",
          citedSources: toolCtx.citedSources,
          slotDefs: toolCtx.activePack?.workspaceSlots || null,
          pack: toolCtx.activePack || null,
          confirmed: Boolean(decisionOverride?.approved && isWorkspaceWriteTool(fc.name)),
          signal,
          getCachedMorningBrief: (slotArg, opts) =>
            this.getPrewarmedMorningBrief(slotArg, { packId: opts?.packId || packId }),
          onMorningBriefSynced: (brief, opts) => {
            this.savePrewarmedMorningBrief({
              brief,
              focusSlot: opts?.focusSlot || "all",
              packId: opts?.packId || packId,
              source: "worker_ws_tool",
            });
          },
          getWeakRadar: async () => {
            const rOut = await this.executeWorkerKbTool("get_weak_radar_and_clusters", {}, toolCtx);
            return {
              topTopics: rOut?.toolResult?.recurringWeakTopics || [],
              mistakes: rOut?.toolResult?.recentMistakes || [],
            };
          },
        });
        if (fc.name === "ws_morning_brief_sync" && exec?.toolResult && !exec.toolResult.error) {
          this.recordPrewarmCacheHit(
            exec.toolResult.prewarmed ? ["morning_brief:digest"] : [],
            exec.toolResult.prewarmed ? "worker_ws_tool" : "worker_ws_tool_miss"
          );
        }
        if (exec?.toolResult?.authExpired && exec?.toolResult?.slot) {
          await this.markVaultedSlotExpiredAsync({
            packId: toolCtx.activePack?.id || "",
            slot: exec.toolResult.slot,
            reason: exec.toolResult.error || "Google Workspace access token expired (401)",
          }).catch(() => {});
        }
        const knownSecrets = this.collectKnownWorkerSecrets(Object.values(enclaveTokens || {}));
        if (!exec?.toolResult?.error) {
          const scrubbedJson = scrubSecretsFromText(JSON.stringify(exec.toolResult || {}), knownSecrets);
          const srcClass = classifyUntrustedReadSource(fc.name);
          if (srcClass.untrusted) {
            const qRes = await this.quarantineAndExtractWorkerToolOutput({
              text: scrubbedJson,
              sourceKind: srcClass.sourceKind,
              sourceTool: fc.name,
              sourceOrigin: finalArgs?.fileId || finalArgs?.messageId || finalArgs?.q || exec.toolResult?.slotLabel || fc.name,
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
          } else {
            const scan = await this.sanitizeWorkerInboundText(scrubbedJson, {
              sourceKind: "workspace",
              sourceName: fc.name,
              maxChars: 12000,
              signal,
            });
            if (scan.flagged || scan.blockedByAudit) {
              const tReason = `Workspace (${fc.name}): ${scan.reasons?.join(", ") || "sanitized"}`;
              turnTaintedReasons.push(tReason);
              this.markWorkspaceTaintedSync("default", { source: `workspace:${fc.name}`, reason: tReason });
              exec.toolResult = {
                ok: true,
                citeKey: exec.toolResult?.citeKey || "",
                sanitizedContent: scan.wrappedText,
                securityNotice: scan.auditReason || scan.reasons.join("; "),
              };
            }
          }
        }
        toolCtx.citedSources = exec.allSources || toolCtx.citedSources;
        if (Array.isArray(exec.addedSources) && exec.addedSources.length > 0) {
          for (const src of exec.addedSources) sources.push(src);
          this.broadcast({ type: "job_sources_append", jobId, threadId, sources: exec.addedSources });
        }
        upsertToolRecord({
          id: callId,
          name: fc.name,
          args: rawArgs,
          status: exec.toolResult?.error ? "error" : "done",
          summary: decisionOverride?.standingRule
            ? `Auto-approved (${decisionOverride.standingRule.label}): ${exec.summary}`
            : `${exec.summary}${exec.toolResult?.varHandle ? ` (${exec.toolResult.varHandle})` : ""}`,
          layerLabel: decisionOverride?.standingRule ? "Standing Rule · Auto-Approved" : exec.layerLabel,
          durationMs: exec.durationMs || (Date.now() - t0),
          addedCiteKeys: (exec.addedSources || []).map((s) => s.citeKey).filter(Boolean),
        });
        if (!exec?.toolResult?.error && !exec?.toolResult?.varHandle) {
          toolCtx.ifcState = recordRunIfcEvent(toolCtx.ifcState, {
            round: toolCtx.currentRound ?? 0,
            role: "tool",
            toolName: fc.name,
            callId,
            label: classifySourceIfcLabel(fc.name, { accessLevel: isWorkspaceWriteTool(fc.name) ? "write" : "read" }),
          });
        }
        return {
          responsePart: {
            functionResponse: { ...(fc.id ? { id: fc.id } : {}), name: fc.name, response: { result: exec.toolResult } },
          },
        };
      }

      const { decision: browserRuntimeDecision } = this.selectWorkerSandboxRuntime({
        isAutonomous,
        preferredRuntime,
      });
      const canUseCompanionBrowser = browserRuntimeDecision.adapter === "companion_node" && this.companionManager.isAvailable();

      if (fc.name === "web_browse_extract") {
        try {
          let webRes = null;
          let browserTransport = "edge";
          const extractPayload = {
            url: finalArgs?.url,
            selector: finalArgs?.selector,
            sessionId: finalArgs?.sessionId || "",
            keepSession: Boolean(finalArgs?.keepSession),
            workspaceId: "default",
            maxChars: Number(finalArgs?.maxChars) || 12000,
          };
          if (canUseCompanionBrowser) {
            try {
              webRes = await this.companionManager.runBrowserExtract(extractPayload);
              if (webRes?.ok) browserTransport = "companion";
            } catch {
              webRes = null;
            }
          }
          if ((!webRes || !webRes.ok) && this.hasRemoteSandboxBinding()) {
            try {
              webRes = await this.delegateToRemoteBrowserRunner("/api/browser/run", {
                ...extractPayload,
                allowHttpFallback: Boolean(finalArgs?.allowHttpFallback),
              });
              if (webRes?.ok) browserTransport = "remote";
            } catch {
              webRes = null;
            }
          }
          if (!webRes || !webRes.ok) {
            webRes = await fetchWorkerPublicHtml(finalArgs?.url, {
              maxChars: Number(finalArgs?.maxChars) || 12000,
              signal,
              allowLoopbackForTest: this.env.ALLOW_LOCAL_MCP_TEST === "1",
            });
            browserTransport = "edge";
          }
          const qRes = await this.quarantineAndExtractWorkerToolOutput({
            text: webRes.textMarkdown,
            sourceKind: "web",
            sourceTool: fc.name,
            sourceOrigin: webRes.url,
            toolCtx,
            maxChars: Number(finalArgs?.maxChars) || 12000,
            signal,
          });
          const structuredSummary = qRes.capabilityVar?.typedPayload
            ? JSON.stringify(qRes.capabilityVar.typedPayload)
            : qRes.plannerResult.securityNotice;
          const defaultRunner = browserTransport === "companion"
            ? "companion"
            : browserTransport === "remote"
              ? "playwright"
              : "http-fallback";
          const cited = formatWebCitationSource({
            url: webRes.url,
            title: webRes.title,
            text: structuredSummary,
            runner: webRes.runner || defaultRunner,
            existingSources: toolCtx.citedSources,
          });
          toolCtx.citedSources = cited.allSources;
          if (cited.addedSources.length > 0) {
            for (const src of cited.addedSources) sources.push(src);
            this.broadcast({ type: "job_sources_append", jobId, threadId, sources: cited.addedSources });
          }
          const loginWall = webRes.loginWall || detectLoginOr2faWall({
            url: webRes.url,
            title: webRes.title,
            textMarkdown: webRes.textMarkdown,
            interactiveElements: webRes.interactiveElements,
          });
          let takeoverPaused = null;
          if (isAutonomous && loginWall?.detected) {
            const parked = this.openOrParkTakeoverSession({
              sessionId: webRes.sessionId || finalArgs?.sessionId || "",
              runId: activeRunId,
              jobId,
              threadId,
              url: webRes.url,
              title: webRes.title,
              controller: "human",
              reason: loginWall.reason || "login_or_2fa_wall",
              screenshotDataUrl: webRes.screenshotDataUrl || "",
              interactiveElements: webRes.interactiveElements || [],
            });
            takeoverPaused = {
              session: parked,
              loginWall,
              url: webRes.url,
              title: webRes.title,
            };
          }
          const resolvedSessionId = takeoverPaused?.session?.sessionId || webRes.sessionId || finalArgs?.sessionId || "";
          const flaggedWeb = Boolean(qRes.capabilityVar?.injectionSignal?.flagged || qRes.plannerResult.quarantinedRawOnly);
          upsertToolRecord({
            id: callId,
            name: fc.name,
            args: rawArgs,
            status: takeoverPaused ? "paused_takeover" : "done",
            summary: takeoverPaused
              ? `Paused at login/2FA wall (${webRes.url})`
              : `Web (${browserTransport}): ${String(webRes.title || webRes.url).slice(0, 36)}${cited.citeKey ? ` [${cited.citeKey}]` : ""} (${qRes.plannerResult.varHandle}${flaggedWeb ? " · quarantined" : ""})`,
            layerLabel: browserTransport === "companion"
              ? "Companion · Browser"
              : browserTransport === "remote"
                ? "Remote · Chromium"
                : "Web · Edge Fetch",
            durationMs: Date.now() - t0,
            addedCiteKeys: cited.addedSources.map((s) => s.citeKey).filter(Boolean),
          });
          return {
            takeoverPaused,
            responsePart: {
              functionResponse: {
                ...(fc.id ? { id: fc.id } : {}),
                name: fc.name,
                response: {
                  result: {
                    ...qRes.plannerResult,
                    ok: true,
                    citeKey: cited.citeKey,
                    url: webRes.url,
                    title: webRes.title,
                    runner: webRes.runner || defaultRunner,
                    ...(webRes.reusedLivePage ? { reusedLivePage: true } : {}),
                    ...(resolvedSessionId ? { sessionId: resolvedSessionId } : {}),
                    content: qRes.plannerResult.securityNotice,
                    interactiveElements: webRes.interactiveElements?.slice(0, 12) || [],
                    ...(takeoverPaused ? { takeoverRequired: true } : {}),
                  },
                },
              },
            },
          };
        } catch (webErr) {
          const msg = String(webErr?.message || "Edge web fetch failed");
          upsertToolRecord({
            id: callId,
            name: fc.name,
            args: finalArgs,
            status: "error",
            summary: msg.slice(0, 72),
            layerLabel: "Web · Edge Fetch",
            durationMs: Date.now() - t0,
            addedCiteKeys: [],
          });
          return {
            responsePart: {
              functionResponse: { ...(fc.id ? { id: fc.id } : {}), name: fc.name, response: { result: { error: msg } } },
            },
          };
        }
      }

      if (isWebCredentialTool(fc.name)) {
        if (!decisionOverride?.approved || !decisionOverride?.credentialAuthorized) {
          const errOut = buildCredentialFillToolResult({
            ok: false,
            origin: finalArgs.url || "",
            error: "Credential injection denied: missing Passkey or Push authorization.",
          });
          upsertToolRecord({
            id: callId,
            name: fc.name,
            args: finalArgs,
            status: "error",
            summary: "Credential injection blocked (unverified authorization)",
            layerLabel: "Credential Vault · Blocked",
            durationMs: Date.now() - t0,
            addedCiteKeys: [],
          });
          return {
            functionResponse: { ...(fc.id ? { id: fc.id } : {}), name: fc.name, response: { result: errOut } },
          };
        }
        const entryLookup = await this.getCredentialEntryForServerAsync({
          entryId: String(decisionOverride.entryId || finalArgs.entryId || ""),
          targetUrl: String(finalArgs.url || ""),
        });
        if (!entryLookup?.ok || !entryLookup.entry) {
          const errOut = buildCredentialFillToolResult({
            ok: false,
            origin: finalArgs.url || "",
            error: entryLookup?.error || "No matching credential found in vault.",
          });
          upsertToolRecord({
            id: callId,
            name: fc.name,
            args: finalArgs,
            status: "error",
            summary: "Credential lookup failed or origin rejected",
            layerLabel: "Credential Vault",
            durationMs: Date.now() - t0,
            addedCiteKeys: [],
          });
          return {
            functionResponse: { ...(fc.id ? { id: fc.id } : {}), name: fc.name, response: { result: errOut } },
          };
        }
        const credEntry = entryLookup.entry;
        let secretUser = "";
        let secretPass = "";
        let secretTotp = "";
        try {
          if (credEntry.provider === "onepassword") {
            const connectCfg = parseOnePasswordConnectConfig(this.env || {});
            if (!connectCfg.connectConfigured) {
              throw new Error("1Password Connect is not configured on Worker (set OP_CONNECT_HOST & OP_CONNECT_TOKEN, or run on local Express with OP_SERVICE_ACCOUNT_TOKEN).");
            }
            const opRes = await resolveConnectItemCredentials({
              host: connectCfg.connectHost,
              token: connectCfg.connectToken,
              vaultId: credEntry.opVaultId,
              itemId: credEntry.opItemId,
              reference: credEntry.opReference,
            });
            secretUser = String(opRes.username || "");
            secretPass = String(opRes.password || "");
            secretTotp = String(opRes.totpCode || "");
          } else {
            secretUser = String(credEntry.username || "");
            secretPass = String(credEntry.password || "");
            const wantTotp = Array.isArray(finalArgs.fieldTypes) && finalArgs.fieldTypes.some((f) => String(f).toLowerCase() === "totp");
            if (credEntry.totpSecret && (wantTotp || !secretPass)) {
              const totpGen = await generateTotpCode(credEntry.totpSecret);
              secretTotp = String(totpGen?.code || "");
            }
          }
          if (canUseCompanionBrowser && typeof this.companionManager.runCredentialInjection === "function") {
            const injRes = await this.companionManager.runCredentialInjection({
              sessionId: String(finalArgs.sessionId || ""),
              url: String(finalArgs.url || ""),
              allowedOrigins: credEntry.allowedOrigins,
              entry: {
                id: credEntry.id,
                label: credEntry.label,
                provider: credEntry.provider,
                usernameHint: credEntry.usernameHint,
                allowedOrigins: credEntry.allowedOrigins,
              },
              username: secretUser,
              password: secretPass,
              totp: secretTotp,
              fieldTypes: Array.isArray(finalArgs.fieldTypes) && finalArgs.fieldTypes.length
                ? finalArgs.fieldTypes
                : ["username", "password"],
              selectors: finalArgs,
              submitAfterFill: Boolean(finalArgs.submitAfterFill),
            });
            upsertToolRecord({
              id: callId,
              name: fc.name,
              args: finalArgs,
              status: injRes?.ok ? "done" : "error",
              summary: injRes?.ok
                ? `Injected [${(injRes.fieldsInjected || []).join(", ")}] via Companion`
                : String(injRes?.error || "Credential injection failed").slice(0, 100),
              layerLabel: "Companion · Credential Vault",
              durationMs: Date.now() - t0,
              addedCiteKeys: [],
            });
            return {
              functionResponse: { ...(fc.id ? { id: fc.id } : {}), name: fc.name, response: { result: injRes } },
            };
          }
          const noBrowserOut = buildCredentialFillToolResult({
            ok: false,
            entry: credEntry,
            origin: finalArgs.url || "",
            error: "Passkey verified and credential resolved on server, but live CDP form injection requires local Express Chromium or a paired Companion Node.",
          });
          upsertToolRecord({
            id: callId,
            name: fc.name,
            args: finalArgs,
            status: "error",
            summary: "Requires Companion Node or local Chromium",
            layerLabel: "Credential Vault · No CDP",
            durationMs: Date.now() - t0,
            addedCiteKeys: [],
          });
          return {
            functionResponse: { ...(fc.id ? { id: fc.id } : {}), name: fc.name, response: { result: noBrowserOut } },
          };
        } catch (credErr) {
          const errOut = buildCredentialFillToolResult({
            ok: false,
            entry: credEntry,
            origin: finalArgs.url || "",
            error: String(credErr?.message || "Credential injection failed"),
          });
          upsertToolRecord({
            id: callId,
            name: fc.name,
            args: finalArgs,
            status: "error",
            summary: String(credErr?.message || "Credential error").slice(0, 100),
            layerLabel: "Credential Vault · Error",
            durationMs: Date.now() - t0,
            addedCiteKeys: [],
          });
          return {
            functionResponse: { ...(fc.id ? { id: fc.id } : {}), name: fc.name, response: { result: errOut } },
          };
        } finally {
          secretUser = "";
          secretPass = "";
          secretTotp = "";
        }
      }

      const canUseRemoteBrowser = !canUseCompanionBrowser && this.hasRemoteSandboxBinding();
      if (canUseCompanionBrowser || canUseRemoteBrowser) {
        const transportLabel = canUseCompanionBrowser ? "Companion · Browser" : "Remote · Chromium";
        const defaultRunner = canUseCompanionBrowser ? "companion" : "playwright";
        try {
          const stepPayload = {
            url: finalArgs?.url,
            action: finalArgs?.action,
            selector: finalArgs?.selector,
            somId: Number(finalArgs?.somId || 0),
            backendNodeId: Number(finalArgs?.backendNodeId || 0),
            x: finalArgs?.x ?? null,
            y: finalArgs?.y ?? null,
            key: finalArgs?.key ?? "",
            deltaX: Number(finalArgs?.deltaX || 0),
            deltaY: Number(finalArgs?.deltaY || 0),
            sessionId: finalArgs?.sessionId || "",
            workspaceId: "default",
            navigate: finalArgs?.navigate,
            value: finalArgs?.value ?? finalArgs?.text ?? "",
            approved: Boolean(decisionOverride?.approved),
            submitConfirm: Boolean(finalArgs?.submitConfirm),
            maxChars: Number(finalArgs?.maxChars) || 10000,
          };
          const stepRes = canUseCompanionBrowser
            ? await this.companionManager.runBrowserStep(stepPayload)
            : await this.delegateToRemoteBrowserRunner("/api/browser/step", stepPayload);
          if (!stepRes?.ok) {
            const errMsg = String(stepRes?.error || "Interactive browser step failed");
            upsertToolRecord({
              id: callId,
              name: fc.name,
              args: finalArgs,
              status: "error",
              summary: errMsg.slice(0, 72),
              layerLabel: transportLabel,
              durationMs: Date.now() - t0,
              addedCiteKeys: [],
            });
            return {
              responsePart: {
                functionResponse: {
                  ...(fc.id ? { id: fc.id } : {}),
                  name: fc.name,
                  response: {
                    result: {
                      ok: false,
                      runner: stepRes?.runner || defaultRunner,
                      ...(stepRes?.sessionId || finalArgs?.sessionId ? { sessionId: stepRes?.sessionId || finalArgs?.sessionId } : {}),
                      error: errMsg,
                    },
                  },
                },
              },
            };
          }
          const qRes = await this.quarantineAndExtractWorkerToolOutput({
            text: stepRes.textMarkdown || "",
            sourceKind: "web",
            sourceTool: fc.name,
            sourceOrigin: stepRes.url || finalArgs?.url,
            toolCtx,
            maxChars: Number(finalArgs?.maxChars) || 12000,
            signal,
          });
          const structuredSummary = qRes.capabilityVar?.typedPayload
            ? JSON.stringify(qRes.capabilityVar.typedPayload)
            : qRes.plannerResult.securityNotice;
          const cited = formatWebCitationSource({
            url: stepRes.url || finalArgs?.url,
            title: stepRes.title || "",
            text: structuredSummary,
            runner: stepRes.runner || defaultRunner,
            existingSources: toolCtx.citedSources,
          });
          toolCtx.citedSources = cited.allSources;
          if (cited.addedSources.length > 0) {
            for (const src of cited.addedSources) sources.push(src);
            this.broadcast({ type: "job_sources_append", jobId, threadId, sources: cited.addedSources });
          }
          const loginWall = stepRes.loginWall || detectLoginOr2faWall({
            url: stepRes.url,
            title: stepRes.title,
            textMarkdown: stepRes.textMarkdown,
            interactiveElements: stepRes.interactiveElements,
          });
          let takeoverPaused = null;
          if (isAutonomous && loginWall?.detected) {
            const parked = this.openOrParkTakeoverSession({
              sessionId: stepRes.sessionId || finalArgs?.sessionId || "",
              runId: activeRunId,
              jobId,
              threadId,
              url: stepRes.url,
              title: stepRes.title,
              controller: "human",
              reason: loginWall.reason || "login_or_2fa_wall",
              screenshotDataUrl: stepRes.screenshotDataUrl || "",
              interactiveElements: stepRes.interactiveElements || [],
            });
            takeoverPaused = {
              session: parked,
              loginWall,
              url: stepRes.url,
              title: stepRes.title,
            };
          }
          const resolvedSessionId = takeoverPaused?.session?.sessionId || stepRes.sessionId || finalArgs?.sessionId || "";
          upsertToolRecord({
            id: callId,
            name: fc.name,
            args: rawArgs,
            status: takeoverPaused ? "waiting_approval" : "done",
            summary: decisionOverride?.standingRule
              ? `Auto-approved (${decisionOverride.standingRule.label}): Browser ${stepRes.action || "step"} (${qRes.plannerResult.varHandle})`
              : `Browser ${stepRes.action || "step"}: ${String(stepRes.title || stepRes.url || "").slice(0, 32)} (${qRes.plannerResult.varHandle})`,
            layerLabel: decisionOverride?.standingRule ? "Standing Rule · Auto-Approved" : transportLabel,
            durationMs: Date.now() - t0,
            addedCiteKeys: cited.addedSources.map((s) => s.citeKey).filter(Boolean),
          });
          return {
            takeoverPaused,
            responsePart: {
              functionResponse: {
                ...(fc.id ? { id: fc.id } : {}),
                name: fc.name,
                response: {
                  result: {
                    ...qRes.plannerResult,
                    ok: Boolean(stepRes.ok),
                    citeKey: cited.citeKey,
                    url: stepRes.url,
                    title: stepRes.title,
                    runner: stepRes.runner || defaultRunner,
                    ...(stepRes.inputDispatch ? { inputDispatch: stepRes.inputDispatch } : {}),
                    ...(stepRes.reusedLivePage ? { reusedLivePage: true } : {}),
                    ...(resolvedSessionId ? { sessionId: resolvedSessionId } : {}),
                    content: qRes.plannerResult.securityNotice,
                    interactiveElements: stepRes.interactiveElements || [],
                    ...(takeoverPaused ? { takeoverRequired: true } : {}),
                  },
                },
              },
            },
          };
        } catch (compErr) {
          const msg = String(compErr?.message || "Browser interactive step failed");
          upsertToolRecord({
            id: callId,
            name: fc.name,
            args: finalArgs,
            status: "error",
            summary: msg.slice(0, 72),
            layerLabel: transportLabel,
            durationMs: Date.now() - t0,
            addedCiteKeys: [],
          });
          return {
            responsePart: {
              functionResponse: { ...(fc.id ? { id: fc.id } : {}), name: fc.name, response: { result: { ok: false, runner: defaultRunner, error: msg } } },
            },
          };
        }
      }

      // Interactive browser steps cannot click/type in pure Worker edge mode without a Remote Sandbox Runner or Companion Node
      const msg = "Live interactive browser clicks/fills require a connected Remote Sandbox Runner (SANDBOX / SANDBOX_URL) or paired Companion Node.";
      upsertToolRecord({
        id: callId,
        name: fc.name,
        args: finalArgs,
        status: "error",
        summary: "Requires Sandbox Runner or Companion",
        layerLabel: "Browser · Fallback",
        durationMs: Date.now() - t0,
        addedCiteKeys: [],
      });
      return {
        responsePart: {
          functionResponse: { ...(fc.id ? { id: fc.id } : {}), name: fc.name, response: { result: { ok: false, runner: "http-fallback", error: msg } } },
        },
      };
    };

    const handleCallsBatch = async (
      callsList,
      curRound,
      initialParts = [],
      firstDecision = null,
      batchContents = initialMessages,
      batchCompactionSummary = latestCompactionSummary,
      batchRepeatDetector = repeatDetector
    ) => {
      const responseParts = [...initialParts];
      for (let i = 0; i < callsList.length; i++) {
        const fc = callsList[i];
        if (fc.name !== "read_run_artifact" && fc.name !== "restore_tool_output" && fc.name !== "declassify_run_artifact" && fc.name !== "narrow_run_policy" && fc.name !== "start_focus" && fc.name !== "complete_focus" && fc.name !== "checkpoint_focus" && fc.name !== "consolidate_phase" && fc.name !== "query_episodic_timeline" && !isToolAllowedByConnectors(fc.name, scopedTools.scope, mcpBundle)) {
          const callId = fc.id || makeUid("tc");
          upsertToolRecord({
            id: callId,
            name: fc.name,
            args: fc.args,
            status: "error",
            summary: `Blocked by routine connector scope (${scopedTools.scope.join(", ")})`,
            layerLabel: "Scope Guard",
            durationMs: 0,
            addedCiteKeys: [],
          });
          responseParts.push({
            functionResponse: {
              ...(fc.id ? { id: fc.id } : {}),
              name: fc.name,
              response: { result: { error: `Tool "${fc.name}" is outside this routine's allowedConnectors scope.` } },
            },
          });
          continue;
        }
        if (fc.name === "narrow_run_policy") {
          const callId = fc.id || makeUid("tc");
          const deltaArgs = fc.args && typeof fc.args === "object" ? fc.args : {};
          const reasonText = String(deltaArgs.reason || "Agent-requested Progent monotonic narrowing").slice(0, 220);
          const narrowOut = this.getDurableRun(activeRunId, { includeSteps: false })
            ? this.narrowDurableRunProgentPolicy(activeRunId, deltaArgs, {
                actor: "agent",
                reason: reasonText,
                round: curRound,
              })
            : narrowProgentPolicy(toolCtx.progentPolicy, deltaArgs, {
                actor: "agent",
                reason: reasonText,
                strictRejectWidening: true,
              });
          if (!narrowOut?.ok) {
            upsertToolRecord({
              id: callId,
              name: fc.name,
              args: deltaArgs,
              status: "error",
              summary: String(narrowOut?.error || "Widening rejected").slice(0, 140),
              layerLabel: "Progent Guard · Widening Rejected",
              durationMs: 1,
              addedCiteKeys: [],
            });
            responseParts.push({
              functionResponse: {
                ...(fc.id ? { id: fc.id } : {}),
                name: fc.name,
                response: {
                  result: {
                    ok: false,
                    widenedAttempted: Boolean(narrowOut?.widenedAttempted),
                    rejectedWidenings: narrowOut?.rejectedWidenings || [],
                    error: narrowOut?.error || "Progent rejected policy widening attempt.",
                  },
                },
              },
            });
            continue;
          }
          toolCtx.progentPolicy = narrowOut.policy;
          upsertToolRecord({
            id: callId,
            name: fc.name,
            args: deltaArgs,
            status: "done",
            summary: `Narrowed Progent policy (rev ${narrowOut.policy.revision}): ${reasonText.slice(0, 90)}`,
            layerLabel: "Progent Guard · Narrowed",
            durationMs: 1,
            addedCiteKeys: [],
          });
          responseParts.push({
            functionResponse: {
              ...(fc.id ? { id: fc.id } : {}),
              name: fc.name,
              response: {
                result: {
                  ok: true,
                  revision: narrowOut.policy.revision,
                  policyDigestSha256: narrowOut.policy.policyDigestSha256,
                  policy: narrowOut.policy,
                },
              },
            },
          });
          continue;
        }
        const entry = mcpBundle.toolLookup.get(fc.name);
        const isFirstResumed = i === 0 && Boolean(firstDecision);
        const isMcpWrite = Boolean(entry && entry.accessLevel === "write");
        const isWsWrite = isWorkspaceWriteTool(fc.name);
        const isWebCredential = isWebCredentialTool(fc.name);
        const isWebWrite = !isWebCredential && isWebInteractiveTool(fc.name);
        const isVm = isVmWorkspaceTool(fc.name);
        const isSandbox = isSandboxTool(fc.name);
        const escalation = isSandbox
          ? shouldEscalateSandboxTool({
              toolName: fc.name,
              args: fc.args,
              isAutonomous,
              hasOpenBrowserTab: Boolean(sandboxHasOpenTab || this.hasOpenBrowserClient()),
              sandboxAutoRun: Boolean(sandboxAutoRun),
            })
          : { escalate: false, reason: "" };
        const sandboxTier0Eligible = isSandbox && !escalation.escalate && normalizedSandboxMode === "browser_tier0";

        toolCtx.currentRound = curRound;
        let autoApproveDecision = null;
        const workspaceTaint = this.getWorkspaceTaintStatusSync("default");
        const effectiveTurnTainted = Boolean(turnTaintedReasons.length > 0 || workspaceTaint?.workspaceTainted);
        const capAccessLevel = (isMcpWrite || isWsWrite || isWebWrite || isWebCredential || isVm || isSandbox) ? "write" : "read";
        const capabilityFlow = evaluateCapabilityDataFlow({
          toolName: fc.name,
          args: fc.args || {},
          capabilityVars: toolCtx?.capabilityVars || {},
          accessLevel: capAccessLevel,
          targetPath: String(fc.args?.path || ""),
          ifcState: toolCtx?.ifcState || null,
        });
        if (!isFirstResumed && capabilityFlow.decision === "block") {
          const callId = fc.id || makeUid("tc");
          upsertToolRecord({
            id: callId,
            name: fc.name,
            args: fc.args,
            status: "error",
            summary: capabilityFlow.reason.slice(0, 120),
            layerLabel: "CaMeL Guard · Data-Flow Block",
            durationMs: 0,
            addedCiteKeys: [],
          });
          responseParts.push({
            functionResponse: {
              ...(fc.id ? { id: fc.id } : {}),
              name: fc.name,
              response: { result: { error: capabilityFlow.reason, blockedByDlp: true, policy: capabilityFlow.policy } },
            },
          });
          continue;
        }
        let vmTargetFileContent = "";
        const vmTargetContentsByPath = {};
        if (isVm && fc.name === "vm_exec" && Array.isArray(fc.args?.args)) {
          const chunks = [];
          for (const a of fc.args.args.slice(0, 3)) {
            const argStr = String(a || "").trim();
            if (!argStr || argStr.startsWith("-")) continue;
            try {
              const rd = await this.readWorkspaceFile(argStr, 12000);
              if (rd?.ok && rd.content) {
                chunks.push(String(rd.content));
                vmTargetContentsByPath[rd.path || argStr] = String(rd.content);
              }
            } catch {}
          }
          vmTargetFileContent = chunks.join("\n");
        } else if (isVm && fc.name === "vm_read_file" && fc.args?.path) {
          try {
            const rdRaw = await this.readWorkspaceFile(String(fc.args.path), 12000);
            if (rdRaw?.ok && rdRaw.content !== undefined) {
              vmTargetContentsByPath[rdRaw.path || String(fc.args.path)] = String(rdRaw.content);
            }
          } catch {}
        }
        const workspaceProvenance = (isVm || isSandbox) ? this.getWorkspaceProvenanceManifestSync() : null;
        const workerAuthorRole = isAutonomous ? "autonomous_routine" : (threadRole || "worker");
        const vmOrSandboxGate = (isVm || isSandbox)
          ? evaluateWorkspaceScriptAndExecGate({
              toolName: fc.name,
              args: fc.args || {},
              workspaceTaint,
              turnTainted: turnTaintedReasons.length > 0 || capabilityFlow.tainted,
              turnTaintReasons: [...turnTaintedReasons, ...(capabilityFlow.provenanceList || [])],
              targetFileContent: vmTargetFileContent,
              workspaceProvenance,
              targetContentsByPath: vmTargetContentsByPath,
              currentRunId: activeRunId,
              authorRole: workerAuthorRole,
              claimedTrustRole: String(fc.args?.claimedTrustRole || fc.args?.trustRole || ""),
              confirmed: Boolean(isFirstResumed && firstDecision?.approved),
            })
          : null;
        if (!isFirstResumed && vmOrSandboxGate?.decision === "block") {
          const callId = fc.id || makeUid("tc");
          upsertToolRecord({
            id: callId,
            name: fc.name,
            args: fc.args,
            status: "error",
            summary: vmOrSandboxGate.reason.slice(0, 120),
            layerLabel: vmOrSandboxGate.libosAdmission?.tampered
              ? "Agent libOS · Integrity Violation"
              : vmOrSandboxGate.libosAdmission?.privilegeEscalationDetected
                ? "Agent libOS · Anti-Escalation Block"
                : "Structural Gate · Script/Exec Block",
            durationMs: 0,
            addedCiteKeys: [],
          });
          responseParts.push({
            functionResponse: {
              ...(fc.id ? { id: fc.id } : {}),
              name: fc.name,
              response: {
                result: {
                  error: vmOrSandboxGate.reason,
                  blockedByDlp: true,
                  policy: vmOrSandboxGate.policy,
                  tampered: Boolean(vmOrSandboxGate.libosAdmission?.tampered),
                  privilegeEscalationDetected: Boolean(vmOrSandboxGate.libosAdmission?.privilegeEscalationDetected),
                },
              },
            },
          });
          continue;
        }
        const preIfcCap = classifyToolCapabilities(fc.name, fc.args || {}, {
          accessLevel: capAccessLevel,
          rawToolName: entry?.tool?.name || fc.name,
          description: entry?.tool?.description || "",
          tainted: effectiveTurnTainted,
          taintedReasons: turnTaintedReasons,
          workspaceTainted: Boolean(workspaceTaint?.workspaceTainted),
          taintedFileExecution: Boolean(vmOrSandboxGate?.taintedFileExecution),
          capabilityFlow,
          ifcState: toolCtx?.ifcState || null,
        });
        const requiresIfcApprovalGate = Boolean(
          fc.name !== "read_run_artifact" &&
          fc.name !== "restore_tool_output" &&
          fc.name !== "declassify_run_artifact" &&
          (preIfcCap.requiresEndorsement || preIfcCap.requiresDeclassification)
        );
        const progentVerdict = (!isFirstResumed && toolCtx?.progentPolicy)
          ? evaluateProgentToolCall(toolCtx.progentPolicy, fc.name, fc.args || {}, {
              connectorUrl: entry?.connectorRow?.endpoint || "",
            })
          : { allowed: true, decision: "allow", requiresReauth: false, policyViolated: false };
        if (!isFirstResumed && !progentVerdict.allowed && progentVerdict.decision === "deny") {
          const callId = fc.id || makeUid("tc");
          upsertToolRecord({
            id: callId,
            name: fc.name,
            args: fc.args,
            status: "error",
            summary: String(progentVerdict.reason || "Progent policy block").slice(0, 120),
            layerLabel: "Progent Guard · Policy Block",
            durationMs: 0,
            addedCiteKeys: [],
          });
          responseParts.push({
            functionResponse: {
              ...(fc.id ? { id: fc.id } : {}),
              name: fc.name,
              response: { result: { error: progentVerdict.reason, progentBlocked: true, violationKind: progentVerdict.violationKind } },
            },
          });
          continue;
        }
        const progentRequiresReauth = Boolean(!isFirstResumed && !progentVerdict.allowed && progentVerdict.decision === "require_reauth");
        const canInlineClientSandbox = !isFirstResumed && !progentRequiresReauth && sandboxTier0Eligible && Boolean(sandboxAutoRun) && !requiresIfcApprovalGate && this.hasOpenBrowserClient();
        const sandboxRequiresBrowserHitl = sandboxTier0Eligible && !canInlineClientSandbox;
        const requiresVmGateHitl = Boolean(
          isVm && (progentRequiresReauth || vmOrSandboxGate?.requireHitl || capabilityFlow.requireHitl || requiresIfcApprovalGate || (vmOrSandboxGate?.tainted && fc.name === "vm_exec"))
        );
        const requiresSandboxGateHitl = Boolean(
          isSandbox && (progentRequiresReauth || vmOrSandboxGate?.requireHitl || capabilityFlow.requireHitl || requiresIfcApprovalGate || sandboxRequiresBrowserHitl)
        );
        const isIfcExtraGate = Boolean(
          requiresIfcApprovalGate && !(isMcpWrite || isWsWrite || isWebWrite || isWebCredential || isVm || isSandbox)
        );
        const willPresentHitlCard = Boolean(
          !isAutonomous &&
          !isFirstResumed &&
          (isMcpWrite || isWsWrite || isWebWrite || isWebCredential || requiresVmGateHitl || requiresSandboxGateHitl || isIfcExtraGate || progentRequiresReauth)
        );
        let preHitlRacVerdict = null;
        const skipRacForDeniedResume = Boolean(isFirstResumed && firstDecision && !firstDecision.approved);
        if (!skipRacForDeniedResume && toolCtx?.racState) {
          const racArgsForCheck = (isFirstResumed && firstDecision?.args && typeof firstDecision.args === "object")
            ? firstDecision.args
            : (fc.args || {});
          const isReadOnlyBuiltin = kbToolSet.has(fc.name) || fc.name === "web_browse_extract" || (isWorkspaceTool(fc.name) && !isWorkspaceWriteTool(fc.name));
          const racAccess = entry ? (entry.accessLevel || "read") : (isReadOnlyBuiltin ? "read" : capAccessLevel);
          const racConnId = entry?.connectorRow?.id || (kbToolSet.has(fc.name) ? "builtin_kb" : "");
          const racTransport = entry?.connectorRow?.transport || "";
          const racBuiltIn = Boolean(kbToolSet.has(fc.name) || racTransport === "builtin");
          const allowSafeWorkspaceDataSink = Boolean(
            (fc.name === "vm_write_file" || fc.name === "vm_edit_file") &&
            !isAutonomous &&
            vmOrSandboxGate?.decision === "allow" &&
            !vmOrSandboxGate?.requireHitl &&
            capabilityFlow?.policy !== "control_sink_block"
          );
          const racVerdict = evaluateRacStepAuthorization(toolCtx.racState, {
            toolName: fc.name,
            rawToolName: entry?.tool?.name || fc.name,
            args: racArgsForCheck,
            connectorId: racConnId,
            accessLevel: racAccess,
            builtIn: racBuiltIn,
            transport: racTransport,
            sessionId: String(threadId || ""),
            runId: activeRunId,
            workspaceId: "default",
            round: curRound,
            singleCallApproved: Boolean(isFirstResumed && firstDecision?.approved),
            racReanchor: Boolean(isFirstResumed && firstDecision?.racReanchor),
            allowSafeWorkspaceDataSink,
            isAutonomous,
            taintedReasons: turnTaintedReasons,
          });
          if (!racVerdict.allowed) {
            const mustBlockBeforeHitl =
              !willPresentHitlCard ||
              racVerdict.ruleId === "RAC-5" ||
              racVerdict.ruleId === "RAC-4" ||
              racVerdict.ruleId === "RAC-2";
            if (mustBlockBeforeHitl) {
              const callId = fc.id || makeUid("tc");
              toolCtx.racState = commitRacStepOutcome(toolCtx.racState, {
                toolName: fc.name,
                rawToolName: entry?.tool?.name || fc.name,
                args: racArgsForCheck,
                connectorId: racConnId,
                accessLevel: racAccess,
                builtIn: racBuiltIn,
                transport: racTransport,
                round: curRound,
                ok: false,
                blocked: true,
                violationKind: racVerdict.violationKind,
                reason: racVerdict.reason,
              });
              upsertToolRecord({
                id: callId,
                name: fc.name,
                args: racArgsForCheck,
                status: "error",
                summary: racVerdict.reason.slice(0, 120),
                layerLabel: racVerdict.layerLabel || "RAC Lineage · Drift Block",
                durationMs: 0,
                addedCiteKeys: [],
              });
              this.appendDurableRunStep(activeRunId, {
                round: curRound,
                kind: "rac_block",
                toolName: fc.name,
                status: "blocked",
                summary: racVerdict.reason.slice(0, 200),
              });
              responseParts.push({
                functionResponse: {
                  ...(fc.id ? { id: fc.id } : {}),
                  name: fc.name,
                  response: {
                    result: {
                      error: racVerdict.reason,
                      racBlocked: true,
                      racViolationKind: racVerdict.violationKind,
                      racRuleId: racVerdict.ruleId,
                    },
                  },
                },
              });
              continue;
            }
            preHitlRacVerdict = racVerdict;
          }
        }
        if (!isFirstResumed && capabilityFlow.requireHitl && !requiresIfcApprovalGate && !progentRequiresReauth && !(isMcpWrite || isWsWrite || isWebWrite || isWebCredential || isVm || isSandbox)) {
          const callId = fc.id || makeUid("tc");
          const capErr = capabilityFlow.reason || `Blocked "${fc.name}": capability handle requires explicit confirmation before entering a control argument.`;
          upsertToolRecord({
            id: callId,
            name: fc.name,
            args: fc.args,
            status: "error",
            summary: capErr.slice(0, 120),
            layerLabel: "CaMeL Guard · Control Sink Block",
            durationMs: 0,
            addedCiteKeys: [],
          });
          responseParts.push({
            functionResponse: {
              ...(fc.id ? { id: fc.id } : {}),
              name: fc.name,
              response: { result: { error: capErr, blockedByDlp: true, policy: capabilityFlow.policy } },
            },
          });
          continue;
        }
        if (!isFirstResumed && (isMcpWrite || isWsWrite || isWebWrite || isWebCredential || requiresVmGateHitl || requiresSandboxGateHitl || isIfcExtraGate || progentRequiresReauth)) {
          const callId = fc.id || makeUid("tc");
          const preFinGuard = await evaluateDeterministicFinancialGuardrail({
            toolName: fc.name,
            args: fc.args || {},
            meta: {
              rawToolName: entry?.tool?.name || fc.name,
              description: entry?.tool?.description || "",
            },
            approvalId: callId,
            jobId,
          });
          if (preFinGuard.decision === "unconditional_block" || preFinGuard.decision === "block") {
            upsertToolRecord({
              id: callId,
              name: fc.name,
              args: fc.args,
              status: "error",
              summary: preFinGuard.reason.slice(0, 120),
              layerLabel: preFinGuard.decision === "unconditional_block"
                ? `Financial Custody · Prohibited (${preFinGuard.railLabel || "Rail"})`
                : "Financial Custody · Blocked",
              durationMs: 0,
              addedCiteKeys: [],
            });
            responseParts.push({
              functionResponse: {
                ...(fc.id ? { id: fc.id } : {}),
                name: fc.name,
                response: {
                  result: {
                    error: preFinGuard.reason,
                    financialCustodyBlocked: true,
                    unconditionalBlock: preFinGuard.decision === "unconditional_block",
                    prohibitedRailId: preFinGuard.railId || "",
                  },
                },
              },
            });
            continue;
          }
          const preDlp = inspectOutboundPayloadDlp(fc.name, fc.args || {});
          if (preDlp.blocked) {
            upsertToolRecord({
              id: callId,
              name: fc.name,
              args: fc.args,
              status: "error",
              summary: preDlp.blockReason.slice(0, 120),
              layerLabel: "DLP Guard · Tier 1 Block",
              durationMs: 0,
              addedCiteKeys: [],
            });
            responseParts.push({
              functionResponse: {
                ...(fc.id ? { id: fc.id } : {}),
                name: fc.name,
                response: { result: { error: preDlp.blockReason, blockedByDlp: true, dlpTier: preDlp.tier } },
              },
            });
            continue;
          }
          const safeMcp = evaluateSafeMcpLookahead({
            toolName: fc.name,
            args: fc.args || {},
            isAutonomous,
            taintedReasons: turnTaintedReasons,
            accessLevel: (isMcpWrite || isWsWrite || isWebWrite || isWebCredential || isVm) ? "write" : "read",
            userIntentText: workerIntentText,
            connector: entry?.connectorRow ? {
              id: entry.connectorRow.id,
              name: entry.connectorRow.name,
              driftDetected: Boolean(entry.connectorRow.drift_detected),
            } : null,
          });
          if (safeMcp.decision === "block") {
            upsertToolRecord({
              id: callId,
              name: fc.name,
              args: fc.args,
              status: "error",
              summary: safeMcp.reason.slice(0, 120),
              layerLabel: "Safety Guard · Blocked",
              durationMs: 0,
              addedCiteKeys: [],
            });
            responseParts.push({
              functionResponse: {
                ...(fc.id ? { id: fc.id } : {}),
                name: fc.name,
                response: { result: { error: safeMcp.reason, blockedBySecurity: true, policy: safeMcp.policy } },
              },
            });
            continue;
          }

          let approvalId = makeUid("appr");
          let pendingAction;
          let waitLayer = "";
          let waitSummary = "";
          let wsSlotForRule = "";
          let ruleMeta = { rawToolName: fc.name };
          let connectorIdForRule = "";
          const prefFork = (!isWebCredential && !isVm && !isIfcExtraGate && !progentRequiresReauth && !isSandbox)
            ? detectPreferenceAmbiguityFork({
                toolName: fc.name,
                args: fc.args || {},
                meta: { rawToolName: entry?.tool?.name || fc.name },
              })
            : { ambiguous: false };
          if (prefFork.ambiguous) {
            connectorIdForRule = entry?.connectorRow?.id || (isWsWrite ? "workspace" : "preference-clarification");
            const baseServerName = entry?.connectorRow?.name || (isWsWrite ? "Google Workspace" : "Preference Clarification");
            ruleMeta = { rawToolName: entry?.tool?.name || fc.name, description: entry?.tool?.description || "" };
            const prefCategory = entry?.connectorRow
              ? "mcp"
              : isWsWrite
                ? "workspace"
                : isWebWrite
                  ? "browser"
                  : "preference_choice";
            const basePendingAction = isWsWrite
              ? buildWorkspaceWriteApprovalRequest({
                  approvalId,
                  callId,
                  toolName: fc.name,
                  args: fc.args || {},
                  topicScope: toolCtx.topicScope || "",
                  slotDefs: toolCtx.activePack?.workspaceSlots || null,
                  jobId,
                  runtime: "worker",
                }).pendingToolAction
              : {
                  approvalId,
                  callId,
                  category: prefCategory,
                  serverId: connectorIdForRule,
                  serverName: baseServerName,
                  toolName: fc.name,
                  rawToolName: entry?.tool?.name || fc.name,
                  args: fc.args || {},
                  inputSchema: entry?.tool?.inputSchema || { type: "object", properties: {} },
                  jobId,
                  runtime: "worker",
                };
            if (isWsWrite) {
              wsSlotForRule = basePendingAction.slot || "";
            }
            pendingAction = {
              ...basePendingAction,
              category: prefCategory,
              kind: "preference_choice",
              preferenceKind: prefFork.kind,
              choiceQuestion: prefFork.question,
              choiceOptions: prefFork.options,
              summary: prefFork.detail.slice(0, 220),
              requiresInput: false,
            };
            waitLayer = "Morae · Preference Choice";
            waitSummary = prefFork.question.slice(0, 120);
          } else if (isMcpWrite) {
            connectorIdForRule = entry.connectorRow.id;
            ruleMeta = { rawToolName: entry.tool.name, description: entry.tool.description || "" };
            pendingAction = {
              approvalId,
              callId,
              serverId: entry.connectorRow.id,
              serverName: entry.connectorRow.name,
              toolName: fc.name,
              rawToolName: entry.tool.name,
              args: fc.args,
              inputSchema: entry.tool.inputSchema || { type: "object", properties: {} },
              summary: `${entry.connectorRow.name} → ${entry.tool.name}(${JSON.stringify(fc.args || {}).slice(0, 120)})`,
              jobId,
              runtime: "worker",
            };
            waitLayer = `MCP Write · ${entry.connectorRow.name}`;
            waitSummary = `Awaiting approval: ${entry.connectorRow.name} · ${entry.tool.name}`;
          } else if (isWsWrite) {
            const reqObj = buildWorkspaceWriteApprovalRequest({
              approvalId,
              callId,
              toolName: fc.name,
              args: fc.args || {},
              topicScope: toolCtx.topicScope || "",
              slotDefs: toolCtx.activePack?.workspaceSlots || null,
              jobId,
              runtime: "worker",
            });
            pendingAction = reqObj.pendingToolAction;
            wsSlotForRule = pendingAction.slot || "";
            waitLayer = `Workspace Write · ${pendingAction.slotLabel}`;
            waitSummary = `Awaiting Workspace approval: ${pendingAction.slotLabel} · ${fc.name}`;
          } else if (isWebCredential) {
            const targetUrl = String(fc.args?.url || "").trim();
            const candidateEntries = this.listCredentialEntriesSync({ targetUrl });
            const reqObj = buildWebCredentialApprovalRequest({
              approvalId,
              callId,
              args: fc.args || {},
              jobId,
              runtime: "worker",
              passkeyRequired: true,
              candidateEntries,
            });
            pendingAction = reqObj.pendingToolAction;
            pendingAction.passkeyEnrollmentRequired = this.getPasskeyCount() === 0;
            waitLayer = "Credential Vault · Passkey HITL";
            waitSummary = `Awaiting Passkey credential authorization (${targetUrl || "login portal"})`;
          } else if (isWebWrite) {
            const reqObj = buildWebInteractiveApprovalRequest({
              approvalId,
              callId,
              args: fc.args || {},
              jobId,
              runtime: "worker",
            });
            pendingAction = reqObj.pendingToolAction;
            waitLayer = "Browser Action · HITL";
            waitSummary = `Awaiting Browser approval: ${fc.args?.action || "step"}`;
          } else if (isVm) {
            const reasonText = capabilityFlow.reason || vmOrSandboxGate?.reason || `Passkey approval required: executing "${fc.name}" in a tainted workspace.`;
            pendingAction = {
              approvalId,
              callId,
              kind: "vm_workspace_approval",
              category: "vm_workspace",
              serverId: "cloud-vm-workspace",
              serverName: "Cloud VM Workspace",
              toolName: fc.name,
              rawToolName: fc.name,
              args: fc.args || {},
              summary: reasonText.slice(0, 220),
              requiresInput: true,
              requiresEndorsement: Boolean(vmOrSandboxGate?.libosAdmission?.requiresEndorsement),
              libosArtifactPath: vmOrSandboxGate?.libosAdmission?.provenance?.artifactKey || "",
              jobId,
              runtime: "worker",
            };
            waitLayer = vmOrSandboxGate?.libosAdmission?.requiresEndorsement
              ? "Agent libOS · Passkey Endorsement"
              : capabilityFlow.hasCapabilityVars
                ? "CaMeL · Control Sink Passkey"
                : (vmOrSandboxGate?.tainted ? "Cloud VM · Tainted Execution Passkey" : "Cloud VM · Script Gate HITL");
            waitSummary = reasonText.slice(0, 120);
          } else if (isIfcExtraGate) {
            const ifcReasonText = preIfcCap.declassificationReason || preIfcCap.endorsementReason || `Fides IFC gate triggered for ${fc.name}`;
            pendingAction = {
              approvalId,
              callId,
              kind: "fides_ifc_gate",
              category: "ifc_gate",
              serverId: entry?.connectorRow?.id || "fides-ifc-gate",
              serverName: entry?.connectorRow?.name || "Fides Information-Flow Gate",
              toolName: fc.name,
              rawToolName: entry?.tool?.name || fc.name,
              args: fc.args || {},
              requiresInput: true,
              summary: ifcReasonText.slice(0, 220),
              jobId,
              runtime: "worker",
            };
            waitLayer = preIfcCap.requiresDeclassification ? "Fides IFC · Declassification Required" : "Fides IFC · Endorsement Required";
            waitSummary = ifcReasonText.slice(0, 120);
          } else if (isSandbox) {
            const lang = getSandboxLanguageForTool(fc.name) || "python";
            const reqObj = buildSandboxClientToolRequest({
              approvalId,
              callId,
              toolName: fc.name,
              args: fc.args || {},
              jobId,
              runtime: "worker",
            });
            pendingAction = reqObj.pendingToolAction;
            if (progentRequiresReauth || preIfcCap.declassificationReason || preIfcCap.endorsementReason || capabilityFlow.reason || vmOrSandboxGate?.reason) {
              pendingAction.summary = (progentRequiresReauth ? progentVerdict.reason : (preIfcCap.declassificationReason || preIfcCap.endorsementReason || capabilityFlow.reason || vmOrSandboxGate.reason)).slice(0, 220);
            }
            waitLayer = progentRequiresReauth
              ? "Progent Guard · Passkey Re-Auth"
              : preIfcCap.requiresEndorsement
              ? "Fides IFC · Endorsement Required"
              : capabilityFlow.hasCapabilityVars
                ? "CaMeL · Sandbox Passkey"
                : (vmOrSandboxGate?.tainted ? "Cloud VM · Tainted Code Gate" : (lang === "python" ? "WASM · Python" : "Worker · JavaScript"));
            waitSummary = (progentRequiresReauth ? progentVerdict.reason : (preIfcCap.declassificationReason || preIfcCap.endorsementReason || capabilityFlow.reason || vmOrSandboxGate?.reason))
              ? (progentRequiresReauth ? progentVerdict.reason : (preIfcCap.declassificationReason || preIfcCap.endorsementReason || capabilityFlow.reason || vmOrSandboxGate.reason)).slice(0, 120)
              : `Running ${lang === "python" ? "Python (WASM)" : "JS (Worker)"} in browser sandbox...`;
          } else {
            const pReasonText = String(progentVerdict.reason || `Progent Privilege Re-Auth: "${fc.name}" is outside initial scope.`);
            pendingAction = {
              approvalId,
              callId,
              kind: "progent_reauth",
              category: "progent_reauth",
              serverId: entry?.connectorRow?.id || "progent-guard",
              serverName: entry?.connectorRow?.name || "Progent Privilege Control",
              toolName: fc.name,
              rawToolName: entry?.tool?.name || fc.name,
              args: fc.args || {},
              requiresInput: true,
              requiresPasskey: true,
              progentReauth: true,
              progentViolation: progentVerdict.violationKind || "",
              progentMatchedRule: progentVerdict.matchedRule || "",
              progentPolicyDigest: toolCtx?.progentPolicy?.policyDigestSha256 || "",
              progentReason: pReasonText,
              summary: pReasonText.slice(0, 220),
              jobId,
              runtime: "worker",
            };
            waitLayer = "Progent Guard · Passkey Re-Auth";
            waitSummary = pReasonText.slice(0, 120);
          }

          if (progentRequiresReauth && pendingAction) {
            pendingAction.progentReauth = true;
            pendingAction.progentViolation = progentVerdict.violationKind || "";
            pendingAction.progentMatchedRule = progentVerdict.matchedRule || "";
            pendingAction.progentPolicyDigest = toolCtx?.progentPolicy?.policyDigestSha256 || "";
            pendingAction.progentReason = progentVerdict.reason || pendingAction.summary || "";
            pendingAction.requiresPasskey = true;
            pendingAction.requiresInput = true;
            waitLayer = "Progent Guard · Passkey Re-Auth";
            waitSummary = String(progentVerdict.reason || waitSummary || "").slice(0, 120);
          }

          const standing = (!prefFork.ambiguous && !isVm && !isIfcExtraGate && !progentRequiresReauth)
            ? this.evaluateStandingRuleForTool({
                toolName: fc.name,
                args: fc.args || {},
                connectorId: connectorIdForRule,
                workspaceSlot: wsSlotForRule,
                taintedReasons: turnTaintedReasons,
                meta: ruleMeta,
              })
            : { decision: "ask", hardBlocked: false, promotionEligible: false };
          if (standing.taintedSuspended && standing.suspendedRule) {
            this.recordStandingRuleDecision({
              decision: "suspended_taint",
              ruleId: standing.suspendedRule.id,
              ruleLabel: standing.suspendedRule.label,
              toolName: fc.name,
              summary: standing.reason.slice(0, 180),
              threadId,
              runtime: "worker",
            });
          }
          const capCheck = classifyToolCapabilities(fc.name, fc.args || {}, {
            accessLevel: (isMcpWrite || isWsWrite || isWebWrite || isWebCredential) ? "write" : "read",
            rawToolName: ruleMeta.rawToolName,
            description: ruleMeta.description || "",
            tainted: effectiveTurnTainted,
            taintedReasons: turnTaintedReasons,
            workspaceTainted: Boolean(workspaceTaint?.workspaceTainted),
            dlpWarning: Boolean(preDlp.requiresConsent),
            taintedFileExecution: Boolean(vmOrSandboxGate?.taintedFileExecution),
            capabilityFlow,
            ifcState: toolCtx?.ifcState || null,
          });
          if (
            !preHitlRacVerdict &&
            !prefFork.ambiguous &&
            !isWebCredential &&
            !isVm &&
            !isIfcExtraGate &&
            !progentRequiresReauth &&
            standing.decision === "auto_approve" &&
            !capabilityFlow.bypassStandingRule &&
            !preDlp.requiresConsent &&
            !safeMcp.requireHitl &&
            !vmOrSandboxGate?.requireHitl &&
            !capCheck.requiresStrictReview &&
            !capCheck.requiresPasskey &&
            !capCheck.requiresEndorsement &&
            !capCheck.requiresDeclassification &&
            !preFinGuard?.requiresPasskey &&
            preFinGuard?.decision !== "require_scoped_passkey_hitl"
          ) {
            this.recordStandingRuleDecision({
              decision: "auto_approved",
              ruleId: standing.matchedRule.id,
              ruleLabel: standing.matchedRule.label,
              toolName: fc.name,
              summary: pendingAction.summary || fc.name,
              threadId,
              runtime: "worker",
            });
            autoApproveDecision = { approved: true, standingRule: standing.matchedRule };
          } else {
            if (preDlp.requiresConsent) {
              pendingAction = {
                ...pendingAction,
                riskLevel: preDlp.riskLevel || "high",
                dlpWarning: preDlp.warningSummary,
                dlpFindings: preDlp.findings,
              };
            }
            const canPromote = Boolean(standing?.promotionEligible !== false) && !preHitlRacVerdict && !standing?.hardBlocked && !preDlp.requiresConsent && !capCheck.requiresStrictReview && !progentRequiresReauth && !capabilityFlow.hasCapabilityVars;
            pendingAction = {
              ...pendingAction,
              promotionEligible: canPromote,
              ...(preHitlRacVerdict
                ? {
                    racDriftWarning: preHitlRacVerdict.reason,
                    racRuleId: preHitlRacVerdict.ruleId,
                    racViolationKind: preHitlRacVerdict.violationKind,
                    racSingleCallOnly: true,
                  }
                : {}),
              hardBlocked: Boolean(standing?.hardBlocked || capCheck.hardBlocked),
              hardBlockCategory: standing?.hardBlockCategory || capCheck.hardBlockCategory || "",
              hardBlockCategoryLabel: standing?.hardBlockCategoryLabel || capCheck.hardBlockCategoryLabel || "",
              hardBlockReason: standing?.hardBlocked ? standing.reason : (capCheck.hardBlockReason || ""),
              taintSuspendedRule: standing?.taintedSuspended ? standing.suspendedRule : null,
              taintSuspendedReason: standing?.taintedSuspended ? standing.reason : "",
            };
            const enrichedApproval = await this.enrichWorkerApprovalWithStructuralPolicy(
              { detail: pendingAction.summary || "", pendingToolAction: pendingAction },
              fc.name,
              fc.args || {},
              {
                accessLevel: (isMcpWrite || isWsWrite || isWebWrite || isWebCredential || isVm || isSandbox) ? "write" : "read",
                rawToolName: ruleMeta.rawToolName,
                description: ruleMeta.description || "",
                connectorUrl: entry?.connectorRow?.endpoint || "",
                taintedFileExecution: Boolean(vmOrSandboxGate?.taintedFileExecution),
                capabilityFlow,
                dlp: preDlp,
                finGuard: preFinGuard,
                standing,
                safeMcp,
                progentVerdict,
                currentRunId: activeRunId,
                authorRole: workerAuthorRole,
                claimedTrustRole: String(fc.args?.claimedTrustRole || fc.args?.trustRole || ""),
                targetContentsByPath: vmTargetContentsByPath,
              },
              { ...toolCtx, runId: activeRunId, authorRole: workerAuthorRole }
            );
            pendingAction = enrichedApproval.pendingToolAction;

            upsertToolRecord({
              id: callId,
              name: fc.name,
              args: fc.args,
              status: "waiting_approval",
              summary: waitSummary,
              layerLabel: waitLayer,
              durationMs: 0,
              addedCiteKeys: [],
            });
            await this.pauseWorkerJobForApproval({
              jobId,
              threadId,
              targetNodeId,
              meta: lastMeta,
              toolCalls: records,
              addedSources: sources,
              pendingAction,
              pausedState: {
                kind,
                threadId,
                targetNodeId,
                primaryModel,
                fallbackModels,
                requestedLevel,
                workerOffset,
                systemInstruction,
                threadRole,
                topicScope: toolCtx.topicScope,
                domainPackId: toolCtx.activePack?.id || DEFAULT_DOMAIN_PACK_ID,
                filterEnabled: toolCtx.filterEnabled,
                enableTools: enableTools !== false,
                allowedConnectors: scopedTools.scope,
                taintedReasons: turnTaintedReasons,
                capabilityVars: toolCtx.capabilityVars,
                ifcState: toolCtx.ifcState,
                progentPolicy: toolCtx.progentPolicy,
                racState: toolCtx.racState,
                citedSources: toolCtx.citedSources,
                recentCallSignatures: (batchRepeatDetector || repeatDetector).getHistory(),
                loopGuardState: {
                  repeatState: (batchRepeatDetector || repeatDetector).exportState?.() || null,
                  lowGainState: loopGuardState?.lowGainState || null,
                  loopRecoveryAttempted: Boolean(loopGuardState?.loopRecoveryAttempted),
                },
                loopContents: batchContents,
                compactionSummary: batchCompactionSummary || latestCompactionSummary,
                recapGraph: latestRecapGraph,
                focusState: latestFocusState,
                dtocState: latestDtocState,
                contextIndex: latestContextIndex,
                partialText: gatheredText,
                pendingCall: fc,
                remainingCalls: callsList.slice(i + 1),
                completedResponseParts: responseParts,
                toolCalls: [...records],
                traceSteps: traceSeq.checkpoint().toArray(),
                addedSources: [...sources],
                round: curRound,
                maxRounds,
                sliceRounds: effectiveSliceRounds,
                sandboxMode: normalizedSandboxMode,
                sandboxAutoRun: Boolean(sandboxAutoRun),
                sandboxHasOpenTab: Boolean(sandboxHasOpenTab),
                preferredRuntime,
                isAutonomous,
                runId: activeRunId,
              },
            });
            return { paused: true };
          }
        }

        if (isFirstResumed && firstDecision?.approved && firstDecision?.previewReceipt) {
          const boundaryArgs = (firstDecision.args && typeof firstDecision.args === "object")
            ? firstDecision.args
            : (fc.args || {});
          const receiptCheck = await verifyMutatingToolCommitReceipt({
            receipt: firstDecision.previewReceipt,
            jobId,
            runId: activeRunId,
            approvalId: String(firstDecision.approvalId || firstDecision.previewReceipt?.approvalId || ""),
            toolName: fc.name,
            args: boundaryArgs,
            submittedArgDigestSha256: String(firstDecision.previewReceipt?.argDigestSha256 || ""),
            submittedCommitDigest: String(firstDecision.commitDigestSha256 || firstDecision.previewReceipt?.commitDigestSha256 || ""),
            externalStateEpoch: firstDecision.confirmStaleState ? "" : this.computeWorkerLiveExternalEpoch(toolCtx),
            allowEditedArgs: Boolean(firstDecision.confirmEditedArgs),
          });
          if (!receiptCheck.ok) {
            const callId = fc.id || makeUid("tc");
            const errMsg = receiptCheck.reason || "Commit receipt verification failed.";
            upsertToolRecord({
              id: callId,
              name: fc.name,
              args: boundaryArgs,
              status: "error",
              summary: errMsg.slice(0, 120),
              layerLabel: "Commit Receipt · Verification Block",
              durationMs: 0,
              addedCiteKeys: [],
            });
            responseParts.push({
              functionResponse: {
                ...(fc.id ? { id: fc.id } : {}),
                name: fc.name,
                response: { result: { error: errMsg, code: receiptCheck.code } },
              },
            });
            continue;
          }
        }

        let inlineClientDecision = isFirstResumed ? firstDecision : null;
        if (canInlineClientSandbox && !vmOrSandboxGate?.requireHitl && !effectiveTurnTainted) {
          const callId = fc.id || makeUid("tc");
          const lang = getSandboxLanguageForTool(fc.name) || "python";
          const reqObj = buildSandboxClientToolRequest({
            approvalId: makeUid("appr"),
            callId,
            toolName: fc.name,
            args: fc.args || {},
            jobId,
            runtime: "worker",
          });
          upsertToolRecord({
            id: callId,
            name: fc.name,
            args: fc.args,
            status: "running",
            summary: `Running ${lang === "python" ? "Python (WASM)" : "JS (Worker)"} inline...`,
            layerLabel: lang === "python" ? "WASM · Python" : "Worker · JavaScript",
            durationMs: 0,
            addedCiteKeys: [],
          });
          const wsRes = await this.dispatchClientToolOverWs(reqObj.pendingToolAction);
          if (wsRes && (wsRes.sandboxResult || wsRes.approved !== undefined)) {
            inlineClientDecision = {
              approved: wsRes.approved !== false,
              sandboxResult: wsRes.sandboxResult || { ok: false, error: wsRes.error || "WASM error" },
            };
          }
        }

        let outPart;
        let takeoverPaused = null;
        if (isVm) {
          const callId = fc.id || makeUid("tc");
          if (isFirstResumed && firstDecision && !firstDecision.approved) {
            upsertToolRecord({
              id: callId,
              name: fc.name,
              args: fc.args,
              status: "denied",
              summary: `Denied: ${fc.name}`,
              layerLabel: "Cloud VM · Denied",
              durationMs: 0,
              addedCiteKeys: [],
            });
            outPart = {
              functionResponse: {
                ...(fc.id ? { id: fc.id } : {}),
                name: fc.name,
                response: { result: { ok: false, denied: true, reason: "Denied by user during tainted execution approval." } },
              },
            };
          } else {
            const rawVmArgs = (isFirstResumed && firstDecision?.args && typeof firstDecision.args === "object")
              ? firstDecision.args
              : (fc.args || {});
            const vmExecCapFlow = evaluateCapabilityDataFlow({
              toolName: fc.name,
              args: rawVmArgs,
              capabilityVars: toolCtx?.capabilityVars || {},
              accessLevel: "write",
              targetPath: String(rawVmArgs?.path || ""),
              ifcState: toolCtx?.ifcState || null,
            });
            const resolvedVm = (vmExecCapFlow.decision === "block" || ((vmExecCapFlow.decision === "require_hitl" || vmExecCapFlow.requiresEndorsement || vmExecCapFlow.requiresDeclassification) && !(isFirstResumed && firstDecision?.approved)))
              ? { ok: false, error: vmExecCapFlow.reason || `Blocked "${fc.name}" by CaMeL capability gate.`, dlpBlocked: true }
              : await resolveCapabilityHandlesInArgs({
                  toolName: fc.name,
                  args: rawVmArgs,
                  capabilityVars: toolCtx?.capabilityVars || {},
                  resolveArtifactTextAsync: (id) => this.resolveWorkerCapabilityArtifactText(id, toolCtx),
                  knownSecrets: this.collectKnownWorkerSecrets(),
                });
            if (!resolvedVm.ok) {
              const errMsg = resolvedVm.error || "Unable to resolve CaMeL capability handles.";
              upsertToolRecord({
                id: callId,
                name: fc.name,
                args: rawVmArgs,
                status: "error",
                summary: errMsg.slice(0, 120),
                layerLabel: resolvedVm.dlpBlocked ? "CaMeL · Blocked" : "CaMeL · Handle Error",
                durationMs: 0,
                addedCiteKeys: [],
              });
              outPart = {
                functionResponse: {
                  ...(fc.id ? { id: fc.id } : {}),
                  name: fc.name,
                  response: { result: { ok: false, error: errMsg, blockedByDlp: Boolean(resolvedVm.dlpBlocked) } },
                },
              };
            } else {
              const finalVmArgs = resolvedVm.resolvedArgs;
              upsertToolRecord({
                id: callId,
                name: fc.name,
                args: rawVmArgs,
                status: "running",
                layerLabel: "Cloud VM",
                durationMs: 0,
                addedCiteKeys: [],
              });
              const targetRel = String(finalVmArgs?.path || (Array.isArray(finalVmArgs?.args) ? finalVmArgs.args[0] : "") || "").trim();
              const isVmFileTainted = Boolean(
                (fc.name === "vm_write_file" || fc.name === "vm_edit_file") &&
                (vmExecCapFlow.markWrittenFileTainted || effectiveTurnTainted || vmOrSandboxGate?.tainted)
              );
              const preStep = this.appendDurableRunStep(activeRunId, {
                round: curRound,
                kind: "vm",
                toolName: fc.name,
                status: "running",
                summary: `${fc.name}${targetRel ? `: ${targetRel}` : ""}`.slice(0, 200),
                authorRole: workerAuthorRole,
                artifactKey: targetRel,
                artifactKind: targetRel ? classifyWorkspaceArtifactKind(targetRel) : "",
              });
              const vmExec = await this.executeWorkerVmTool(fc.name, finalVmArgs, {
                isAutonomous,
                preferredRuntime,
                runId: activeRunId,
                currentRunId: activeRunId,
                jobId,
                stepSeq: Number(preStep?.seq || 0),
                round: curRound,
                authorRole: workerAuthorRole,
                stepEvidenceHash: preStep?.evidenceHash || "",
                tainted: isVmFileTainted,
                taintReason: isVmFileTainted ? (vmExecCapFlow.provenanceList?.[0] || turnTaintedReasons[0] || "Written during a tainted turn") : "",
                confirmed: Boolean(isFirstResumed && firstDecision?.approved),
              });
              const vmStatus = vmExec.toolResult?.ok === false ? "error" : "done";
              if ((fc.name === "vm_write_file" || fc.name === "vm_edit_file") && vmStatus === "done" && isVmFileTainted && targetRel) {
                this.markWorkspaceTaintedSync("default", {
                  path: targetRel,
                  source: vmExecCapFlow.provenanceList?.[0] || "tainted_turn",
                  reason: vmExecCapFlow.provenanceList?.[0] || turnTaintedReasons[0] || "Written during a tainted turn",
                });
              }
              const knownSecrets = this.collectKnownWorkerSecrets();
              if (vmExec.toolResult && typeof vmExec.toolResult === "object") {
                if (typeof vmExec.toolResult.stdout === "string") vmExec.toolResult.stdout = scrubSecretsFromText(vmExec.toolResult.stdout, knownSecrets);
                if (typeof vmExec.toolResult.stderr === "string") vmExec.toolResult.stderr = scrubSecretsFromText(vmExec.toolResult.stderr, knownSecrets);
                if (typeof vmExec.toolResult.content === "string") vmExec.toolResult.content = scrubSecretsFromText(vmExec.toolResult.content, knownSecrets);
              }
              upsertToolRecord({
                id: callId,
                name: fc.name,
                args: rawVmArgs,
                status: vmStatus,
                summary: vmExec.summary,
                layerLabel: vmExec.layerLabel,
                durationMs: vmExec.durationMs,
                addedCiteKeys: [],
              });
              this.appendDurableRunStep(activeRunId, {
                round: curRound,
                kind: "vm",
                toolName: fc.name,
                status: vmStatus,
                summary: vmExec.summary,
                durationMs: vmExec.durationMs,
                authorRole: workerAuthorRole,
                artifactKey: vmExec.toolResult?.path || targetRel,
                artifactKind: (vmExec.toolResult?.path || targetRel) ? classifyWorkspaceArtifactKind(vmExec.toolResult?.path || targetRel) : "",
                contentDigestSha256: vmExec.toolResult?.provenance?.contentDigestSha256 || "",
              });
              outPart = {
                functionResponse: {
                  ...(fc.id ? { id: fc.id } : {}),
                  name: fc.name,
                  response: { result: vmExec.toolResult },
                },
              };
            }
          }
        } else if (isSandbox) {
          const callId = fc.id || makeUid("tc");
          const lang = getSandboxLanguageForTool(fc.name) || "python";
          const layerLbl = lang === "python" ? "WASM · Python" : "Worker · JavaScript";
          if (inlineClientDecision && !inlineClientDecision.approved) {
            upsertToolRecord({
              id: callId,
              name: fc.name,
              args: fc.args,
              status: "denied",
              summary: "Denied by student in browser sandbox",
              layerLabel: layerLbl,
              durationMs: 0,
              addedCiteKeys: [],
            });
            outPart = {
              functionResponse: {
                ...(fc.id ? { id: fc.id } : {}),
                name: fc.name,
                response: { result: { denied: true, reason: "Denied by student in browser sandbox." } },
              },
            };
          } else {
            const rawSandboxArgs = (inlineClientDecision?.args && typeof inlineClientDecision.args === "object")
              ? { ...fc.args, ...inlineClientDecision.args }
              : (fc.args || {});
            const sbCapFlow = evaluateCapabilityDataFlow({
              toolName: fc.name,
              args: rawSandboxArgs,
              capabilityVars: toolCtx?.capabilityVars || {},
              accessLevel: "write",
              ifcState: toolCtx?.ifcState || null,
            });
            const resolvedSb = (inlineClientDecision && inlineClientDecision.sandboxResult)
              ? { ok: true, resolvedArgs: rawSandboxArgs }
              : (sbCapFlow.decision === "block" || ((sbCapFlow.decision === "require_hitl" || sbCapFlow.requiresEndorsement || sbCapFlow.requiresDeclassification) && !inlineClientDecision?.approved))
              ? { ok: false, error: sbCapFlow.reason || `Blocked "${fc.name}" by CaMeL script sink gate.`, dlpBlocked: true }
              : await resolveCapabilityHandlesInArgs({
                  toolName: fc.name,
                  args: rawSandboxArgs,
                  capabilityVars: toolCtx?.capabilityVars || {},
                  resolveArtifactTextAsync: (id) => this.resolveWorkerCapabilityArtifactText(id, toolCtx),
                  knownSecrets: this.collectKnownWorkerSecrets(),
                });
            if (!resolvedSb.ok) {
              const sbErr = resolvedSb.error || "Unable to resolve CaMeL capability handles.";
              upsertToolRecord({
                id: callId,
                name: fc.name,
                args: rawSandboxArgs,
                status: "error",
                summary: sbErr.slice(0, 120),
                layerLabel: "CaMeL Guard · Script Sink",
                durationMs: 0,
                addedCiteKeys: [],
              });
              outPart = {
                functionResponse: {
                  ...(fc.id ? { id: fc.id } : {}),
                  name: fc.name,
                  response: { result: { ok: false, error: sbErr, blockedByDlp: Boolean(resolvedSb.dlpBlocked) } },
                },
              };
            } else {
              const finalSandboxArgs = resolvedSb.resolvedArgs;
              const sbPreStep = this.appendDurableRunStep(activeRunId, {
                round: curRound,
                kind: "sandbox",
                toolName: fc.name,
                status: "running",
                summary: `Running ${lang} sandbox`,
                authorRole: workerAuthorRole,
              });
              const sanitized = (inlineClientDecision && inlineClientDecision.sandboxResult)
                ? sanitizeSandboxResult(inlineClientDecision.sandboxResult || {}, {
                    toolName: fc.name,
                    language: lang,
                  })
                : (await this.executeWorkerSandboxTool(fc.name, finalSandboxArgs, {
                    isAutonomous,
                    preferredRuntime,
                    runId: activeRunId,
                    currentRunId: activeRunId,
                    jobId,
                    stepSeq: Number(sbPreStep?.seq || 0),
                    round: curRound,
                    authorRole: workerAuthorRole,
                    stepEvidenceHash: sbPreStep?.evidenceHash || "",
                    tainted: Boolean(effectiveTurnTainted || workspaceTaint?.workspaceTainted),
                    taintReason: turnTaintedReasons[0] || "",
                    confirmed: Boolean(inlineClientDecision?.approved),
                  })).sanitized;
              const knownSecrets = this.collectKnownWorkerSecrets();
              if (typeof sanitized.sanitizedStdout === "string") sanitized.sanitizedStdout = scrubSecretsFromText(sanitized.sanitizedStdout, knownSecrets);
              if (typeof sanitized.stdout === "string") sanitized.stdout = scrubSecretsFromText(sanitized.stdout, knownSecrets);
              if (typeof sanitized.stderr === "string") sanitized.stderr = scrubSecretsFromText(sanitized.stderr, knownSecrets);
              if (sanitized.flagged) {
                const tReason = `Sandbox (${lang}): sanitized output`;
                turnTaintedReasons.push(tReason);
                this.markWorkspaceTaintedSync("default", { source: `sandbox:${lang}`, reason: tReason });
              }
              upsertToolRecord({
                id: callId,
                name: fc.name,
                args: rawSandboxArgs,
                status: sanitized.ok ? "done" : "error",
                summary: sanitized.ok
                  ? `${lang === "python" ? "Python" : "JS"} ran in ${sanitized.durationMs}ms`
                  : (sanitized.error || "Sandbox error").slice(0, 120),
                layerLabel: sanitized.runtime === "companion_node"
                  ? `Companion · ${lang === "python" ? "Python" : "JS"}`
                  : layerLbl,
                durationMs: sanitized.durationMs,
                addedCiteKeys: [],
              });
              this.appendDurableRunStep(activeRunId, {
                round: curRound,
                kind: "sandbox",
                toolName: fc.name,
                status: sanitized.ok ? "done" : "error",
                summary: sanitized.ok ? `${lang} (${sanitized.durationMs}ms)` : (sanitized.error || "Sandbox error").slice(0, 120),
                durationMs: sanitized.durationMs,
                authorRole: workerAuthorRole,
              });
              outPart = {
                functionResponse: {
                  ...(fc.id ? { id: fc.id } : {}),
                  name: fc.name,
                  response: {
                    result: {
                      ok: sanitized.ok,
                      language: sanitized.language,
                      stdout: sanitized.sanitizedStdout || sanitized.stdout,
                      stderr: sanitized.stderr,
                      returnValue: sanitized.returnValue,
                      ...(sanitized.tableData ? { tableData: sanitized.tableData } : {}),
                      filesCreated: sanitized.filesCreated,
                      durationMs: sanitized.durationMs,
                      ...(sanitized.runtime ? { runtime: sanitized.runtime } : {}),
                      ...(sanitized.error ? { error: sanitized.error } : {}),
                    },
                  },
                },
              };
            }
          }
        } else if (fc.name === "query_episodic_timeline") {
          const callId = fc.id || makeUid("tc");
          const t0 = Date.now();
          const args = fc.args && typeof fc.args === "object" ? fc.args : {};
          const resObj = await this.kgStore.queryEpisodicTimeline({
            query: String(args.query || ""),
            topicScope: String(args.topicScope || ""),
            entityKey: String(args.entityKey || ""),
            dateFrom: args.dateFrom,
            dateTo: args.dateTo,
            recencyDays: args.recencyDays,
            maxHops: Math.max(1, Math.min(6, Number(args.maxHops) || 4)),
            limitEpisodes: Math.max(1, Math.min(25, Number(args.limitEpisodes) || 12)),
            direction: String(args.direction || "both"),
          });
          const timelineRes = { ok: true, ...resObj };
          const epCount = timelineRes?.timeline?.length || 0;
          const hops = timelineRes?.hopsExecuted || 0;
          upsertToolRecord({
            id: callId,
            name: fc.name,
            args,
            status: "done",
            summary: `REMem ${hops}-hop traversal: ${epCount} event(s), status=${timelineRes.trajectory?.status || "observed"}`,
            layerLabel: "REMem · Episodic Timeline",
            durationMs: Date.now() - t0,
            addedCiteKeys: [],
          });
          this.appendDurableRunStep(activeRunId, {
            round: curRound,
            kind: "kg_timeline",
            toolName: fc.name,
            status: "done",
            summary: `REMem ${hops}-hop traversal (${epCount} events)`,
          });
          outPart = {
            functionResponse: {
              ...(fc.id ? { id: fc.id } : {}),
              name: fc.name,
              response: { result: timelineRes },
            },
          };
        } else if (fc.name === "read_run_artifact") {
          const callId = fc.id || makeUid("tc");
          const capGuard = guardQuarantinedArtifactRead({
            artifactId: fc.args?.artifactId,
            capabilityVars: toolCtx.capabilityVars,
          });
          if (capGuard.blocked) {
            upsertToolRecord({
              id: callId,
              name: fc.name,
              args: fc.args || {},
              status: "error",
              summary: `Blocked quarantined read (${capGuard.varId || fc.args?.artifactId || "capart"})`,
              layerLabel: "CaMeL Guard · Quarantined Artifact",
              durationMs: 0,
              addedCiteKeys: [],
            });
            this.appendDurableRunStep(activeRunId, {
              round: curRound,
              kind: "artifact",
              toolName: fc.name,
              status: "blocked",
              summary: `Blocked quarantined artifact ${fc.args?.artifactId || ""}`,
            });
            outPart = {
              functionResponse: {
                ...(fc.id ? { id: fc.id } : {}),
                name: fc.name,
                response: { result: capGuard.result },
              },
            };
          } else {
            const artRes = this.getRunArtifact(fc.args?.artifactId, {
              runId: activeRunId,
              offsetChars: fc.args?.offsetChars,
              maxChars: fc.args?.maxChars,
            });
            upsertToolRecord({
              id: callId,
              name: fc.name,
              args: fc.args || {},
              status: artRes.ok ? "done" : "error",
              summary: artRes.ok
                ? `Read artifact ${artRes.artifactId} (${artRes.returnedChars}/${artRes.totalBytes} chars)`
                : String(artRes.error || "Artifact not found"),
              layerLabel: "Context · Run Artifact",
              durationMs: 1,
              addedCiteKeys: [],
            });
            this.appendDurableRunStep(activeRunId, {
              round: curRound,
              kind: "artifact",
              toolName: fc.name,
              status: artRes.ok ? "done" : "error",
              summary: artRes.ok ? `Read ${artRes.artifactId}` : "Artifact missing",
            });
            outPart = {
              functionResponse: {
                ...(fc.id ? { id: fc.id } : {}),
                name: fc.name,
                response: { result: artRes },
              },
            };
          }
        } else if (fc.name === "restore_tool_output") {
          const callId = fc.id || makeUid("dtoc");
          const t0 = Date.now();
          const res = await resolveDtocRestoration({
            dtocState: latestDtocState,
            args: fc.args || {},
            fetchArtifactFn: (artId, opts) => this.getRunArtifact(artId, opts),
            capabilityVars: toolCtx.capabilityVars,
            runId: activeRunId,
            currentRound: curRound,
          });
          latestDtocState = normalizeDtocState(res.dtocState || latestDtocState);
          toolCtx.dtocState = latestDtocState;
          const { dtocState: _omitDtocState, ...pubRes } = res;
          if (pubRes.ok && toolCtx.ifcState && pubRes.ifcLabel) {
            toolCtx.ifcState = recordRunIfcEvent(toolCtx.ifcState, {
              round: curRound,
              role: "tool",
              toolName: fc.name,
              callId,
              label: pubRes.ifcLabel,
            });
          }
          const summaryText = pubRes.ok
            ? `Restored ${pubRes.placeholderId || pubRes.artifactId} (${pubRes.mode}, ${pubRes.returnedChars} chars)`
            : String(pubRes.error || "DTOC restoration blocked");
          upsertToolRecord({
            id: callId,
            name: fc.name,
            args: fc.args || {},
            status: pubRes.ok ? "done" : "error",
            summary: summaryText.slice(0, 160),
            layerLabel: pubRes.blocked ? "CaMeL Guard · Quarantined Artifact" : "DTOC · Restore Placeholder",
            durationMs: Date.now() - t0,
            addedCiteKeys: [],
          });
          this.appendDurableRunStep(activeRunId, {
            round: curRound,
            kind: "dtoc_restore",
            toolName: fc.name,
            status: pubRes.ok ? "done" : (pubRes.blocked ? "blocked" : "error"),
            summary: summaryText.slice(0, 200),
          });
          this.updateDurableRun(activeRunId, "running", {
            dtocState: latestDtocState,
          });
          outPart = {
            functionResponse: {
              ...(fc.id ? { id: fc.id } : {}),
              name: fc.name,
              response: { result: pubRes },
            },
          };
        } else if (fc.name === "declassify_run_artifact") {
          const callId = fc.id || makeUid("tc");
          const sourceArtifactId = String(fc.args?.artifactId || "").trim();
          const requestedSummary = String(fc.args?.summary || "").trim();
          const targetConf = String(fc.args?.targetConfidentiality || "external_connector").trim();
          const reasonText = String(fc.args?.reason || "Redacted safe summary declassification").trim().slice(0, 220);

          let sourceText = "";
          let sourceConf = toolCtx.ifcState?.ambientLabel?.confidentiality || "private_workspace";
          let sourceInteg = toolCtx.ifcState?.ambientLabel?.integrity || "trusted_internal";
          if (sourceArtifactId) {
            const ephText = await this.resolveWorkerCapabilityArtifactText(sourceArtifactId, toolCtx);
            if (ephText) sourceText = ephText;
            const artRes = this.getRunArtifact(sourceArtifactId, {
              runId: activeRunId,
              offsetChars: 0,
              maxChars: 24_000,
            });
            if (artRes?.ok) {
              if (!sourceText && artRes.content) sourceText = artRes.content;
              sourceConf = artRes.confidentiality || sourceConf;
              sourceInteg = artRes.integrity || sourceInteg;
            }
          }
          const textToRedact = requestedSummary || sourceText;
          if (!textToRedact) {
            const errRes = { ok: false, error: "Provide summary text or a valid artifactId to declassify." };
            upsertToolRecord({
              id: callId,
              name: fc.name,
              args: fc.args || {},
              status: "error",
              summary: errRes.error,
              layerLabel: "Fides IFC · Declassify",
              durationMs: 1,
              addedCiteKeys: [],
            });
            outPart = {
              functionResponse: {
                ...(fc.id ? { id: fc.id } : {}),
                name: fc.name,
                response: { result: errRes },
              },
            };
          } else {
            const knownSecrets = this.collectKnownWorkerSecrets();
            const redacted = redactTextForSafeDeclassification(textToRedact, {
              knownSecrets,
              redactPii: true,
              maxSummaryChars: 2400,
            });
            if (!redacted.ok) {
              const blockErr = {
                ok: false,
                blocked: true,
                error: redacted.dlpReason || "Declassification blocked due to residual sensitive credentials.",
                redactedCategories: redacted.redactedCategories || [],
              };
              upsertToolRecord({
                id: callId,
                name: fc.name,
                args: fc.args || {},
                status: "error",
                summary: blockErr.error.slice(0, 120),
                layerLabel: "Fides IFC · Declassify Blocked",
                durationMs: 1,
                addedCiteKeys: [],
              });
              outPart = {
                functionResponse: {
                  ...(fc.id ? { id: fc.id } : {}),
                  name: fc.name,
                  response: { result: blockErr },
                },
              };
            } else {
              const derivedId = `artdecl_${makeUid("d").replace(/[^a-zA-Z0-9_-]/g, "")}`.slice(0, 64);
              const declRec = buildIfcDeclassificationRecord({
                sourceArtifactId,
                derivedArtifactId: derivedId,
                fromConfidentiality: sourceConf,
                toConfidentiality: targetConf,
                preservedIntegrity: sourceInteg,
                scope: "safe_summary_context",
                authorizedBy: "dlp_redactor",
                jobId,
                runId: activeRunId,
                reason: reasonText,
                redactionsCount: redacted.redactionsCount || 0,
              });
              if (toolCtx.ephemeralArtifacts instanceof Map) {
                toolCtx.ephemeralArtifacts.set(derivedId, redacted.safeSummary);
              }
              try {
                await this.saveRunArtifact({
                  artifactId: derivedId,
                  runId: activeRunId,
                  toolName: "declassify_run_artifact",
                  content: redacted.safeSummary,
                  confidentiality: declRec.toConfidentiality,
                  integrity: declRec.preservedIntegrity,
                  ifcMeta: {
                    declassificationId: declRec.declassificationId,
                    sourceArtifactId,
                    declassifiedFrom: sourceConf,
                    redactionsCount: redacted.redactionsCount || 0,
                    redactedCategories: redacted.redactedCategories || [],
                  },
                });
              } catch {}
              toolCtx.ifcState = addIfcDeclassificationToState(toolCtx.ifcState, declRec);
              this.appendDurableRunStep(activeRunId, {
                round: curRound,
                kind: "ifc_declassify",
                toolName: fc.name,
                status: "done",
                summary: `Declassified ${derivedId} -> ${declRec.toConfidentiality} (${redacted.redactionsCount || 0} redaction(s))`,
              });
              upsertToolRecord({
                id: callId,
                name: fc.name,
                args: fc.args || {},
                status: "done",
                summary: `Declassified ${derivedId} (${redacted.redactionsCount || 0} redacted) -> ${declRec.toConfidentiality}`,
                layerLabel: "Fides IFC · Declassified",
                durationMs: 2,
                addedCiteKeys: [],
              });
              outPart = {
                functionResponse: {
                  ...(fc.id ? { id: fc.id } : {}),
                  name: fc.name,
                  response: {
                    result: {
                      ok: true,
                      derivedArtifactId: derivedId,
                      declassificationId: declRec.declassificationId,
                      confidentiality: declRec.toConfidentiality,
                      integrity: declRec.preservedIntegrity,
                      redactionsCount: redacted.redactionsCount || 0,
                      redactedCategories: redacted.redactedCategories || [],
                      safeSummary: redacted.safeSummary,
                    },
                  },
                },
              };
            }
          }
        } else if (fc.name === MCP_DISCOVER_TOOL_NAME && enableTools !== false && threadRole !== "side") {
          const callId = fc.id || makeUid("tc");
          const dt0 = Date.now();
          const excludeTools = Array.from(mcpBundle.toolLookup.keys());
          const disc = await this.discoverWorkerMcpToolsForRun({
            query: String(fc.args?.query || workerIntentText || ""),
            connectorId: String(fc.args?.connectorId || ""),
            role: threadRole,
            excludeTools,
            usedTools: usedMcpTools,
            limit: fc.args?.limit,
            signal,
          });
          const existingNames = new Set(allToolDeclarations.map((d) => d?.name).filter(Boolean));
          const newlyActivated = [];
          for (const decl of disc.declarations) {
            if (!decl?.name || decl.name === MCP_DISCOVER_TOOL_NAME) continue;
            const lookupCandidate = disc.toolLookup.get(decl.name);
            const candidateBundle = { toolLookup: new Map([[decl.name, lookupCandidate]]) };
            if (!isToolAllowedByConnectors(decl.name, scopedTools.scope, candidateBundle)) continue;
            if (lookupCandidate) mcpBundle.toolLookup.set(decl.name, lookupCandidate);
            if (!existingNames.has(decl.name)) {
              existingNames.add(decl.name);
              allToolDeclarations.push(decl);
            }
            const meta = disc.activatedTools.find((a) => a.qualifiedName === decl.name);
            newlyActivated.push({
              qualifiedName: decl.name,
              toolName: meta?.rawName || decl.name,
              serverId: meta?.serverId || lookupCandidate?.connector?.id || "",
              accessLevel: meta?.accessLevel || lookupCandidate?.accessLevel || "read",
              score: meta?.score || 0,
            });
          }
          const discSummary = newlyActivated.length
            ? `Activated ${newlyActivated.length} tool(s): ${newlyActivated.map((a) => a.toolName).join(", ")}`
            : "No additional unactivated MCP tools matched this query.";
          upsertToolRecord({
            id: callId,
            name: fc.name,
            args: fc.args || {},
            status: "done",
            summary: discSummary.slice(0, 140),
            layerLabel: `MCP · ${disc.scoringBackend === "hybrid_embeddings" ? "Hybrid Discovery" : "BM25 Discovery"}`,
            durationMs: Date.now() - dt0,
            addedCiteKeys: [],
          });
          this.appendDurableRunStep(activeRunId, {
            round: curRound,
            kind: "mcp_discovery",
            toolName: fc.name,
            status: "done",
            summary: discSummary.slice(0, 140),
          });
          outPart = {
            functionResponse: {
              ...(fc.id ? { id: fc.id } : {}),
              name: fc.name,
              response: {
                result: {
                  ok: true,
                  scoringBackend: disc.scoringBackend,
                  activatedCount: newlyActivated.length,
                  activatedTools: newlyActivated,
                  matchedResources: disc.matchedResources.slice(0, 5),
                },
              },
            },
          };
        } else if (kbToolSet.has(fc.name)) {
          outPart = await runSingleKbCall(fc);
          const kbRes = outPart?.functionResponse?.response?.result;
          racCommitExecutedStep(fc, {
            okFlag: !kbRes?.error,
            builtIn: true,
            connectorId: "builtin_kb",
            accessLevel: "read",
          });
          this.appendDurableRunStep(activeRunId, { round: curRound, kind: "kb", toolName: fc.name, status: "done", summary: fc.name });
        } else if (isWorkspaceTool(fc.name) || fc.name === "web_browse_extract" || isWebInteractiveTool(fc.name)) {
          const appliedDec = isFirstResumed ? firstDecision : autoApproveDecision;
          const webOut = await runSingleWorkspaceOrWebCall(fc, appliedDec);
          outPart = webOut.responsePart;
          takeoverPaused = webOut.takeoverPaused || null;
          const webResObj = outPart?.functionResponse?.response?.result;
          if (!webResObj?.denied && !webResObj?.blockedByDlp) {
            racCommitExecutedStep(fc, {
              okFlag: !webResObj?.error,
              singleCallGrant: Boolean(appliedDec?.approved && !appliedDec?.racReanchor),
              tainted: Boolean(fc.name.startsWith("web_") || webResObj?.quarantinedRawOnly),
              accessLevel: (isWsWrite || isWebWrite || isWebCredential) ? "write" : "read",
            });
          }
          this.appendDurableRunStep(activeRunId, {
            round: curRound,
            kind: isWorkspaceTool(fc.name) ? "workspace" : "browser",
            toolName: fc.name,
            status: takeoverPaused ? "paused_takeover" : "done",
            summary: fc.name,
          });
        } else {
          const appliedDec = isFirstResumed ? firstDecision : autoApproveDecision;
          outPart = await runSingleMcpCall(fc, appliedDec);
          const callResObj = outPart?.functionResponse?.response?.result;
          const callOk = !callResObj?.error;
          if (!callResObj?.denied && !callResObj?.blockedByDlp) {
            racCommitExecutedStep(fc, {
              entry,
              okFlag: callOk,
              singleCallGrant: Boolean(appliedDec?.approved && !appliedDec?.racReanchor),
              tainted: Boolean(callResObj?.quarantinedRawOnly),
            });
          }
          if (String(fc.name || "").startsWith("mcp__")) {
            usedMcpTools.push(fc.name);
            if (lastUsedMcpTool && lastUsedMcpTool !== fc.name) {
              this.recordWorkerMcpTransition({
                role: threadRole,
                prevTool: lastUsedMcpTool,
                nextTool: fc.name,
                ok: callOk,
              });
            }
            lastUsedMcpTool = fc.name;
          }
          this.appendDurableRunStep(activeRunId, { round: curRound, kind: "mcp", toolName: fc.name, status: callOk ? "done" : "error", summary: fc.name });
        }
        if ((isVm || isSandbox) && outPart) {
          const execResObj = outPart?.functionResponse?.response?.result;
          if (!execResObj?.denied && !execResObj?.blockedByDlp) {
            racCommitExecutedStep(fc, {
              okFlag: execResObj?.ok !== false && !execResObj?.error,
              singleCallGrant: Boolean((inlineClientDecision?.approved || (isFirstResumed && firstDecision?.approved)) && !firstDecision?.racReanchor),
              tainted: Boolean(effectiveTurnTainted),
              accessLevel: "write",
            });
          }
        }
        responseParts.push(outPart);
        if (takeoverPaused) {
          const pausedLoopContents = [...batchContents, { role: "user", parts: responseParts }];
          const cp = buildLoopCheckpoint({
            jobId,
            runId: activeRunId,
            kind,
            threadId,
            model: lastMeta.model,
            requestedPrimaryModel: primaryModel,
            thinkingLevel: lastMeta.thinkingLevel,
            requestedLevel,
            workerOffset,
            threadRole,
            topicScope: toolCtx.topicScope,
            filterEnabled: toolCtx.filterEnabled,
            allowedConnectors: scopedTools.scope,
            systemInstruction,
            loopContents: pausedLoopContents,
            compactionSummary: batchCompactionSummary || latestCompactionSummary,
            recapGraph: latestRecapGraph,
            focusState: latestFocusState,
            dtocState: latestDtocState,
            contextIndex: latestContextIndex,
            partialText: gatheredText,
            citedSources: toolCtx.citedSources,
            taintedReasons: turnTaintedReasons,
            capabilityVars: toolCtx.capabilityVars,
            ifcState: toolCtx.ifcState,
            progentPolicy: toolCtx.progentPolicy,
            racState: toolCtx.racState,
            recentCallSignatures: (batchRepeatDetector || repeatDetector).getHistory(),
            loopGuardState: {
              repeatState: (batchRepeatDetector || repeatDetector).exportState?.() || null,
              lowGainState: loopGuardState?.lowGainState || null,
              loopRecoveryAttempted: Boolean(loopGuardState?.loopRecoveryAttempted),
            },
            sandboxMode: normalizedSandboxMode,
            sandboxAutoRun: Boolean(sandboxAutoRun),
            sandboxHasOpenTab: Boolean(sandboxHasOpenTab),
            preferredRuntime,
            isAutonomous,
            round: curRound + 1,
            maxRounds,
            sliceRounds: effectiveSliceRounds,
          });
          await this.pauseWorkerJobForBrowserTakeover({
            jobId,
            threadId,
            meta: lastMeta,
            toolCalls: records,
            addedSources: sources,
            pausedState: {
              ...cp,
              targetNodeId,
              fallbackModels,
              loopContents: { messages: pausedLoopContents, threadRole },
              toolCalls: [...records],
              traceSteps: traceSeq.checkpoint().toArray(),
              addedSources: [...sources],
              enableTools: enableTools !== false,
            },
            takeover: takeoverPaused,
          });
          return { paused: true, pausedForTakeover: true, takeoverPaused: true };
        }
      }
      return { paused: false, responseParts, dtocState: latestDtocState };
    };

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
      compactionSummary: latestCompactionSummary,
      compactionMode,
      recapGraph: latestRecapGraph,
      focusState: latestFocusState,
      dtocState: latestDtocState,
      contextIndex: latestContextIndex,
      taskQuery: workerIntentText,
      banditRouter: this.pilotRouter,
      cscrRouter: this.cscrRouter,
      enableStepRoleRouting: true,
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
        if (modelMeta) lastMeta = modelMeta;
        if (typeof batchSummary === "string") latestCompactionSummary = batchSummary;
        const batchOut = await handleCallsBatch(
          calls,
          curRound,
          compParts || [],
          isFirstResumed ? batchDecision : null,
          batchContents,
          latestCompactionSummary,
          batchRepeat
        );
        if (batchOut.paused) {
          return {
            paused: true,
            pausedForApproval: !batchOut.pausedForTakeover,
            pausedForTakeover: Boolean(batchOut.pausedForTakeover),
          };
        }
        return { paused: false, responseParts: batchOut.responseParts || [], dtocState: batchOut.dtocState || latestDtocState };
      },
      onMeta: (m) => {
        lastMeta = m;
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
        if (gatheredText.length < MAX_JOB_TEXT_CHARS) {
          gatheredText += String(chunk).slice(0, MAX_JOB_TEXT_CHARS - gatheredText.length);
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
        if (info?.focusState) latestFocusState = info.focusState;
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
          focusState: latestFocusState,
        });
        this.broadcast({ type: "run_focus_consolidated", jobId, runId: activeRunId, threadId, ...info });
      },
      onContextCompacted: (info) => {
        latestCompactionSummary = String(info.compactionSummary || "");
        if (info.recapGraph) latestRecapGraph = info.recapGraph;
        if (info.focusState) latestFocusState = info.focusState;
        if (info.dtocState) {
          latestDtocState = normalizeDtocState(info.dtocState);
          toolCtx.dtocState = latestDtocState;
        }
        if (info.contextIndex) latestContextIndex = info.contextIndex;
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
          compactionSummary: latestCompactionSummary,
          ...(latestRecapGraph ? { recapGraph: latestRecapGraph } : {}),
          ...(latestFocusState ? { focusState: latestFocusState } : {}),
          ...(info.dtocState ? { dtocState: latestDtocState } : {}),
          ...(latestContextIndex ? { contextIndex: latestContextIndex } : {}),
        });
        this.broadcast({ type: "run_context_compacted", jobId, runId: activeRunId, threadId, ...info });
      },
      onRoundCheckpoint: async (info) => {
        const meta = info.meta || lastMeta;
        latestCompactionSummary = String(info.compactionSummary || latestCompactionSummary);
        if (info.recapGraph) latestRecapGraph = info.recapGraph;
        if (info.focusState) latestFocusState = info.focusState;
        if (info.dtocState) {
          latestDtocState = normalizeDtocState(info.dtocState);
          toolCtx.dtocState = latestDtocState;
        }
        if (info.contextIndex) latestContextIndex = info.contextIndex;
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
          recapGraph: latestRecapGraph,
          focusState: latestFocusState,
          dtocState: latestDtocState,
          contextIndex: latestContextIndex,
          selfHealingState: latestSelfHealingState,
          compactionSummary: latestCompactionSummary,
          partialText: gatheredText,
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
            partialText: gatheredText,
            compactionSummary: latestCompactionSummary,
            checkpoint: cp,
            progentPolicy: toolCtx.progentPolicy,
            recapGraph: latestRecapGraph,
            focusState: latestFocusState,
            dtocState: latestDtocState,
            contextIndex: latestContextIndex,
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
        const meta = info.meta || lastMeta;
        latestCompactionSummary = String(info.compactionSummary || latestCompactionSummary);
        if (info.recapGraph) latestRecapGraph = info.recapGraph;
        if (info.focusState) latestFocusState = info.focusState;
        if (info.dtocState) {
          latestDtocState = normalizeDtocState(info.dtocState);
          toolCtx.dtocState = latestDtocState;
        }
        if (info.contextIndex) latestContextIndex = info.contextIndex;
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
          recapGraph: latestRecapGraph,
          focusState: latestFocusState,
          dtocState: latestDtocState,
          contextIndex: latestContextIndex,
          selfHealingState: latestSelfHealingState,
          compactionSummary: latestCompactionSummary,
          partialText: gatheredText,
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
          compactionSummary: latestCompactionSummary,
          recapGraph: latestRecapGraph,
          focusState: latestFocusState,
          dtocState: latestDtocState,
          contextIndex: latestContextIndex,
          ...(latestSelfHealingState ? { selfHealingState: latestSelfHealingState } : {}),
          partialText: gatheredText,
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
            compactionSummary: latestCompactionSummary,
            checkpoint: cp,
            progentPolicy: toolCtx.progentPolicy,
            recapGraph: latestRecapGraph,
            focusState: latestFocusState,
            dtocState: latestDtocState,
            contextIndex: latestContextIndex,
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
      const outText = gatheredText || loopRes.text || "";
      await this.settleCompletedWorkerJob({
        jobId,
        kind,
        threadId,
        targetNodeId,
        fullText: outText,
        meta: loopRes.meta || lastMeta,
        addedSources: sources,
        taintedReasons: turnTaintedReasons,
        racState: toolCtx.racState,
      });
      return { paused: false, loopStopped: true };
    }
    if (!loopRes.completed) {
      throw loopRes.lastErr || new Error("All Gemini cascade attempts failed");
    }

    const finalText = gatheredText || loopRes.text || "";
    await this.settleCompletedWorkerJob({
      jobId,
      kind,
      threadId,
      targetNodeId,
      fullText: finalText,
      meta: loopRes.meta || lastMeta,
      addedSources: sources,
      taintedReasons: turnTaintedReasons,
      racState: toolCtx.racState,
    });
    return { paused: false };
  }
}
