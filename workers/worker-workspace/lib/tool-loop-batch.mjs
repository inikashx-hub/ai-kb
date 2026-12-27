// Tool-call batch orchestration (approvals, Progent, RAC, Fides/IFC, lookahead, and parallel dispatch).

import { isToolAllowedByConnectors } from "../../../web/lib/duet-core.mjs";
import { buildWorkspaceWriteApprovalRequest, isWorkspaceTool, isWorkspaceWriteTool } from "../../../web/lib/workspace-core.mjs";
import {
  buildWebCredentialApprovalRequest,
  buildWebInteractiveApprovalRequest,
  isWebCredentialTool,
  isWebInteractiveTool,
} from "../../../web/lib/web-runner-core.mjs";
import {
  buildSandboxClientToolRequest,
  getSandboxLanguageForTool,
  isSandboxTool,
  isVmWorkspaceTool,
  sanitizeSandboxResult,
  shouldEscalateSandboxTool,
} from "../../../web/lib/sandbox-core.mjs";
import { buildLoopCheckpoint, normalizeDtocState, resolveDtocRestoration } from "../../../web/lib/agent-loop-core.mjs";
import { detectPreferenceAmbiguityFork } from "../../../web/lib/agent-runtime-core.mjs";
import { evaluateSafeMcpLookahead, inspectOutboundPayloadDlp, scrubSecretsFromText } from "../../../web/lib/security-core.mjs";
import { classifyToolCapabilities, evaluateWorkspaceScriptAndExecGate, verifyMutatingToolCommitReceipt } from "../../../web/lib/structural-policy-core.mjs";
import {
  addIfcDeclassificationToState,
  buildIfcDeclassificationRecord,
  recordRunIfcEvent,
  redactTextForSafeDeclassification,
} from "../../../web/lib/fides-ifc-core.mjs";
import { evaluateProgentToolCall, narrowProgentPolicy } from "../../../web/lib/progent-policy-core.mjs";
import { evaluateDeterministicFinancialGuardrail } from "../../../web/lib/financial-policy-core.mjs";
import { commitRacStepOutcome, evaluateRacStepAuthorization } from "../../../web/lib/rac-lineage-core.mjs";
import { classifyWorkspaceArtifactKind } from "../../../web/lib/agent-libos-core.mjs";
import { MCP_DISCOVER_TOOL_NAME } from "../../../web/lib/mcp-core.mjs";
import { DEFAULT_DOMAIN_PACK_ID } from "../../../web/lib/domain-packs-core.mjs";
import { evaluateCapabilityDataFlow, guardQuarantinedArtifactRead, resolveCapabilityHandlesInArgs } from "../../../web/lib/capability-isolation-core.mjs";

export function createWorkerToolLoopBatchHandler(deps) {
  const {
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
  } = deps;
  const self = this;

    const handleCallsBatch = async (
      callsList,
      curRound,
      initialParts = [],
      firstDecision = null,
      batchContents = initialMessages,
      batchCompactionSummary = loopState.latestCompactionSummary,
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
          const narrowOut = self.getDurableRun(activeRunId, { includeSteps: false })
            ? self.narrowDurableRunProgentPolicy(activeRunId, deltaArgs, {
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
              hasOpenBrowserTab: Boolean(sandboxHasOpenTab || self.hasOpenBrowserClient()),
              sandboxAutoRun: Boolean(sandboxAutoRun),
            })
          : { escalate: false, reason: "" };
        const sandboxTier0Eligible = isSandbox && !escalation.escalate && normalizedSandboxMode === "browser_tier0";

        toolCtx.currentRound = curRound;
        let autoApproveDecision = null;
        const workspaceTaint = self.getWorkspaceTaintStatusSync("default");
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
              const rd = await self.readWorkspaceFile(argStr, 12000);
              if (rd?.ok && rd.content) {
                chunks.push(String(rd.content));
                vmTargetContentsByPath[rd.path || argStr] = String(rd.content);
              }
            } catch {}
          }
          vmTargetFileContent = chunks.join("\n");
        } else if (isVm && fc.name === "vm_read_file" && fc.args?.path) {
          try {
            const rdRaw = await self.readWorkspaceFile(String(fc.args.path), 12000);
            if (rdRaw?.ok && rdRaw.content !== undefined) {
              vmTargetContentsByPath[rdRaw.path || String(fc.args.path)] = String(rdRaw.content);
            }
          } catch {}
        }
        const workspaceProvenance = (isVm || isSandbox) ? self.getWorkspaceProvenanceManifestSync() : null;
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
        const canInlineClientSandbox = !isFirstResumed && !progentRequiresReauth && sandboxTier0Eligible && Boolean(sandboxAutoRun) && !requiresIfcApprovalGate && self.hasOpenBrowserClient();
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
              self.appendDurableRunStep(activeRunId, {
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
            const candidateEntries = self.listCredentialEntriesSync({ targetUrl });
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
            pendingAction.passkeyEnrollmentRequired = self.getPasskeyCount() === 0;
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
            ? self.evaluateStandingRuleForTool({
                toolName: fc.name,
                args: fc.args || {},
                connectorId: connectorIdForRule,
                workspaceSlot: wsSlotForRule,
                taintedReasons: turnTaintedReasons,
                meta: ruleMeta,
              })
            : { decision: "ask", hardBlocked: false, promotionEligible: false };
          if (standing.taintedSuspended && standing.suspendedRule) {
            self.recordStandingRuleDecision({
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
            self.recordStandingRuleDecision({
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
            const enrichedApproval = await self.enrichWorkerApprovalWithStructuralPolicy(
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
            await self.pauseWorkerJobForApproval({
              jobId,
              threadId,
              targetNodeId,
              meta: loopState.lastMeta,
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
                compactionSummary: batchCompactionSummary || loopState.latestCompactionSummary,
                recapGraph: loopState.latestRecapGraph,
                focusState: loopState.latestFocusState,
                dtocState: loopState.latestDtocState,
                contextIndex: loopState.latestContextIndex,
                partialText: loopState.gatheredText,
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
            externalStateEpoch: firstDecision.confirmStaleState ? "" : self.computeWorkerLiveExternalEpoch(toolCtx),
            allowEditedArgs: Boolean(firstDecision.confirmEditedArgs),
            allowStaleState: Boolean(firstDecision.confirmStaleState),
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
          const wsRes = await self.dispatchClientToolOverWs(reqObj.pendingToolAction);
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
                  resolveArtifactTextAsync: (id) => self.resolveWorkerCapabilityArtifactText(id, toolCtx),
                  knownSecrets: self.collectKnownWorkerSecrets(),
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
              const preStep = self.appendDurableRunStep(activeRunId, {
                round: curRound,
                kind: "vm",
                toolName: fc.name,
                status: "running",
                summary: `${fc.name}${targetRel ? `: ${targetRel}` : ""}`.slice(0, 200),
                authorRole: workerAuthorRole,
                artifactKey: targetRel,
                artifactKind: targetRel ? classifyWorkspaceArtifactKind(targetRel) : "",
              });
              const vmExec = await self.executeWorkerVmTool(fc.name, finalVmArgs, {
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
                self.markWorkspaceTaintedSync("default", {
                  path: targetRel,
                  source: vmExecCapFlow.provenanceList?.[0] || "tainted_turn",
                  reason: vmExecCapFlow.provenanceList?.[0] || turnTaintedReasons[0] || "Written during a tainted turn",
                });
              }
              const knownSecrets = self.collectKnownWorkerSecrets();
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
              self.appendDurableRunStep(activeRunId, {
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
                  resolveArtifactTextAsync: (id) => self.resolveWorkerCapabilityArtifactText(id, toolCtx),
                  knownSecrets: self.collectKnownWorkerSecrets(),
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
              const sbPreStep = self.appendDurableRunStep(activeRunId, {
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
                : (await self.executeWorkerSandboxTool(fc.name, finalSandboxArgs, {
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
              const knownSecrets = self.collectKnownWorkerSecrets();
              if (typeof sanitized.sanitizedStdout === "string") sanitized.sanitizedStdout = scrubSecretsFromText(sanitized.sanitizedStdout, knownSecrets);
              if (typeof sanitized.stdout === "string") sanitized.stdout = scrubSecretsFromText(sanitized.stdout, knownSecrets);
              if (typeof sanitized.stderr === "string") sanitized.stderr = scrubSecretsFromText(sanitized.stderr, knownSecrets);
              if (sanitized.flagged) {
                const tReason = `Sandbox (${lang}): sanitized output`;
                turnTaintedReasons.push(tReason);
                self.markWorkspaceTaintedSync("default", { source: `sandbox:${lang}`, reason: tReason });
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
              self.appendDurableRunStep(activeRunId, {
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
          const resObj = await self.kgStore.queryEpisodicTimeline({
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
          self.appendDurableRunStep(activeRunId, {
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
            self.appendDurableRunStep(activeRunId, {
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
            const artRes = self.getRunArtifact(fc.args?.artifactId, {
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
            self.appendDurableRunStep(activeRunId, {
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
            dtocState: loopState.latestDtocState,
            args: fc.args || {},
            fetchArtifactFn: (artId, opts) => self.getRunArtifact(artId, opts),
            capabilityVars: toolCtx.capabilityVars,
            runId: activeRunId,
            currentRound: curRound,
          });
          loopState.latestDtocState = normalizeDtocState(res.dtocState || loopState.latestDtocState);
          toolCtx.dtocState = loopState.latestDtocState;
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
          self.appendDurableRunStep(activeRunId, {
            round: curRound,
            kind: "dtoc_restore",
            toolName: fc.name,
            status: pubRes.ok ? "done" : (pubRes.blocked ? "blocked" : "error"),
            summary: summaryText.slice(0, 200),
          });
          self.updateDurableRun(activeRunId, "running", {
            dtocState: loopState.latestDtocState,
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
            const ephText = await self.resolveWorkerCapabilityArtifactText(sourceArtifactId, toolCtx);
            if (ephText) sourceText = ephText;
            const artRes = self.getRunArtifact(sourceArtifactId, {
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
            const knownSecrets = self.collectKnownWorkerSecrets();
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
                await self.saveRunArtifact({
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
              self.appendDurableRunStep(activeRunId, {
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
          const disc = await self.discoverWorkerMcpToolsForRun({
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
          self.appendDurableRunStep(activeRunId, {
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
          self.appendDurableRunStep(activeRunId, { round: curRound, kind: "kb", toolName: fc.name, status: "done", summary: fc.name });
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
          self.appendDurableRunStep(activeRunId, {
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
            if (loopState.lastUsedMcpTool && loopState.lastUsedMcpTool !== fc.name) {
              self.recordWorkerMcpTransition({
                role: threadRole,
                prevTool: loopState.lastUsedMcpTool,
                nextTool: fc.name,
                ok: callOk,
              });
            }
            loopState.lastUsedMcpTool = fc.name;
          }
          self.appendDurableRunStep(activeRunId, { round: curRound, kind: "mcp", toolName: fc.name, status: callOk ? "done" : "error", summary: fc.name });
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
            model: loopState.lastMeta.model,
            requestedPrimaryModel: primaryModel,
            thinkingLevel: loopState.lastMeta.thinkingLevel,
            requestedLevel,
            workerOffset,
            threadRole,
            topicScope: toolCtx.topicScope,
            filterEnabled: toolCtx.filterEnabled,
            allowedConnectors: scopedTools.scope,
            systemInstruction,
            loopContents: pausedLoopContents,
            compactionSummary: batchCompactionSummary || loopState.latestCompactionSummary,
            recapGraph: loopState.latestRecapGraph,
            focusState: loopState.latestFocusState,
            dtocState: loopState.latestDtocState,
            contextIndex: loopState.latestContextIndex,
            partialText: loopState.gatheredText,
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
          await self.pauseWorkerJobForBrowserTakeover({
            jobId,
            threadId,
            meta: loopState.lastMeta,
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
      return { paused: false, responseParts, dtocState: loopState.latestDtocState };
    };


  return handleCallsBatch;
}
