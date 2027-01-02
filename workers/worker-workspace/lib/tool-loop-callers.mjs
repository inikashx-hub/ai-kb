// Single-call execution adapters for KB, MCP, workspace, sandbox, and web tools inside worker tool loop.

import { sanitizeMcpId } from "./mcp-helpers.mjs";
import { getKbToolLayerHint } from "../../../web/lib/kb-tools-core.mjs";
import { executeWorkspaceTool, isWorkspaceTool, isWorkspaceWriteTool } from "../../../web/lib/workspace-core.mjs";
import {
  detectLoginOr2faWall,
  formatWebCitationSource,
  isWebCredentialTool,
  isWebInteractiveTool,
} from "../../../web/lib/web-runner-core.mjs";
import { inspectOutboundPayloadDlp, scrubSecretsFromText } from "../../../web/lib/security-core.mjs";
import { classifySourceIfcLabel, recordRunIfcEvent } from "../../../web/lib/fides-ifc-core.mjs";
import {
  buildCredentialFillToolResult,
  generateTotpCode,
  parseOnePasswordConnectConfig,
  resolveConnectItemCredentials,
} from "../../../web/lib/credential-vault-core.mjs";
import { classifyUntrustedReadSource, evaluateCapabilityDataFlow, resolveCapabilityHandlesInArgs } from "../../../web/lib/capability-isolation-core.mjs";

export function createWorkerToolLoopCallers(deps) {
  const {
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
  } = deps;
  const self = this;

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
        const exec = await self.executeWorkerKbTool(fc.name, fc.args, toolCtx);
        if (Array.isArray(exec.addedSources) && exec.addedSources.length > 0) {
          for (const src of exec.addedSources) {
            sources.push(src);
          }
          self.broadcast({ type: "job_sources_append", jobId, threadId, sources: exec.addedSources });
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
        resolveArtifactTextAsync: (id) => self.resolveWorkerCapabilityArtifactText(id, toolCtx),
        knownSecrets: self.collectKnownWorkerSecrets(),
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
        const rawRes = await self.executeWorkerMcpTool(connectorRow, tool.name, finalArgs, { signal });
        const textBlocks = (Array.isArray(rawRes?.content) ? rawRes.content : [])
          .filter((b) => b?.type === "text" && b.text)
          .map((b) => String(b.text));
        const knownSecrets = self.collectKnownWorkerSecrets();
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
        const isUntrustedBuiltinWeb = connectorRow.transport === "builtin" && tool.name === "web_search_realtime";
        if ((connectorRow.transport !== "builtin" || isUntrustedBuiltinWeb) && rawTextSummary) {
          const qRes = await self.quarantineAndExtractWorkerToolOutput({
            text: rawTextSummary,
            sourceKind: isUntrustedBuiltinWeb ? "web" : "mcp",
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
          category: isUntrustedBuiltinWeb ? "Web Search" : `MCP · ${connectorRow.name}`,
          url: "",
          relPath: "",
          text: citeText,
        };
        if (!rawRes?.isError && rawTextSummary) {
          sources.push(src);
          self.broadcast({ type: "job_sources_append", jobId, threadId, sources: [src] });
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
              builtIn: connectorRow.transport === "builtin" && !isUntrustedBuiltinWeb,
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
        resolveArtifactTextAsync: (id) => self.resolveWorkerCapabilityArtifactText(id, toolCtx),
        knownSecrets: self.collectKnownWorkerSecrets(),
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
        const enclaveTokens = self.resolveEnclaveWorkspaceTokens(toolCtx.workspaceTokens || {});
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
            self.getPrewarmedMorningBrief(slotArg, { packId: opts?.packId || packId }),
          onMorningBriefSynced: (brief, opts) => {
            self.savePrewarmedMorningBrief({
              brief,
              focusSlot: opts?.focusSlot || "all",
              packId: opts?.packId || packId,
              source: "worker_ws_tool",
            });
          },
          getWeakRadar: async () => {
            const rOut = await self.executeWorkerKbTool("get_weak_radar_and_clusters", {}, toolCtx);
            return {
              topTopics: rOut?.toolResult?.recurringWeakTopics || [],
              mistakes: rOut?.toolResult?.recentMistakes || [],
            };
          },
        });
        if (fc.name === "ws_morning_brief_sync" && exec?.toolResult && !exec.toolResult.error) {
          self.recordPrewarmCacheHit(
            exec.toolResult.prewarmed ? ["morning_brief:digest"] : [],
            exec.toolResult.prewarmed ? "worker_ws_tool" : "worker_ws_tool_miss"
          );
        }
        if (exec?.toolResult?.authExpired && exec?.toolResult?.slot) {
          await self.markVaultedSlotExpiredAsync({
            packId: toolCtx.activePack?.id || "",
            slot: exec.toolResult.slot,
            reason: exec.toolResult.error || "Google Workspace access token expired (401)",
          }).catch(() => {});
        }
        const knownSecrets = self.collectKnownWorkerSecrets(Object.values(enclaveTokens || {}));
        if (!exec?.toolResult?.error) {
          const scrubbedJson = scrubSecretsFromText(JSON.stringify(exec.toolResult || {}), knownSecrets);
          const srcClass = classifyUntrustedReadSource(fc.name);
          if (srcClass.untrusted) {
            const qRes = await self.quarantineAndExtractWorkerToolOutput({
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
            const scan = await self.sanitizeWorkerInboundText(scrubbedJson, {
              sourceKind: "workspace",
              sourceName: fc.name,
              maxChars: 12000,
              signal,
            });
            if (scan.flagged || scan.blockedByAudit) {
              const tReason = `Workspace (${fc.name}): ${scan.reasons?.join(", ") || "sanitized"}`;
              turnTaintedReasons.push(tReason);
              self.markWorkspaceTaintedSync("default", { source: `workspace:${fc.name}`, reason: tReason });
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
          self.broadcast({ type: "job_sources_append", jobId, threadId, sources: exec.addedSources });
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

      const { decision: browserRuntimeDecision } = self.selectWorkerSandboxRuntime({
        isAutonomous,
        preferredRuntime,
      });
      const canUseCompanionBrowser = browserRuntimeDecision.adapter === "companion_node" && self.companionManager.isAvailable();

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
              webRes = await self.companionManager.runBrowserExtract(extractPayload);
              if (webRes?.ok) browserTransport = "companion";
            } catch {
              webRes = null;
            }
          }
          if ((!webRes || !webRes.ok) && self.hasRemoteSandboxBinding()) {
            try {
              webRes = await self.delegateToRemoteBrowserRunner("/api/browser/run", {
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
              allowLoopbackForTest: self.env.ALLOW_LOCAL_MCP_TEST === "1",
            });
            browserTransport = "edge";
          }
          const qRes = await self.quarantineAndExtractWorkerToolOutput({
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
            self.broadcast({ type: "job_sources_append", jobId, threadId, sources: cited.addedSources });
          }
          const loginWall = webRes.loginWall || detectLoginOr2faWall({
            url: webRes.url,
            title: webRes.title,
            textMarkdown: webRes.textMarkdown,
            interactiveElements: webRes.interactiveElements,
          });
          let takeoverPaused = null;
          if (isAutonomous && loginWall?.detected) {
            const parked = self.openOrParkTakeoverSession({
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
        const entryLookup = await self.getCredentialEntryForServerAsync({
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
            const connectCfg = parseOnePasswordConnectConfig(self.env || {});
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
          if (canUseCompanionBrowser && typeof self.companionManager.runCredentialInjection === "function") {
            const injRes = await self.companionManager.runCredentialInjection({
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

      const canUseRemoteBrowser = !canUseCompanionBrowser && self.hasRemoteSandboxBinding();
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
            ? await self.companionManager.runBrowserStep(stepPayload)
            : await self.delegateToRemoteBrowserRunner("/api/browser/step", stepPayload);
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
          const qRes = await self.quarantineAndExtractWorkerToolOutput({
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
            self.broadcast({ type: "job_sources_append", jobId, threadId, sources: cited.addedSources });
          }
          const loginWall = stepRes.loginWall || detectLoginOr2faWall({
            url: stepRes.url,
            title: stepRes.title,
            textMarkdown: stepRes.textMarkdown,
            interactiveElements: stepRes.interactiveElements,
          });
          let takeoverPaused = null;
          if (isAutonomous && loginWall?.detected) {
            const parked = self.openOrParkTakeoverSession({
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


  return {
    runSingleKbCall,
    runSingleMcpCall,
    runSingleWorkspaceOrWebCall,
  };
}
