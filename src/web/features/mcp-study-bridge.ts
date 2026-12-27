/**
 * Host-side bidirectional JSON-RPC 2.0 iframe bridge for MCP ui://study/<id>
 * artifacts (text/html;profile=mcp-app).
 *
 * Validates source window, JSON-RPC 2.0 envelope, bridge nonce, and allowed
 * event types (answer_submitted, node_clicked, request_hint, parameter_changed)
 * before forwarding to the MCP bridge endpoint and posting the JSON-RPC reply
 * back to the sandboxed iframe.
 */

import {
  classifyBridgeActionTier,
  validateStudyBridgeJsonRpcMessage,
} from "../../research/mcp/mcp-protocol.js";

export type StudyBridgeEventType =
  | "answer_submitted"
  | "node_clicked"
  | "step_clicked"
  | "series_clicked"
  | "provenance_selected"
  | "view_changed"
  | "slide_changed"
  | "trace_scrubbed"
  | "malleable_controls_changed"
  | "symbol_selected"
  | "scaffold_escalated"
  | "request_hint"
  | "parameter_changed";

export interface StudyBridgeEventRecord {
  id?: string;
  artifactId?: string;
  resourceUri: string;
  direction?: "iframe_to_host" | "host_to_iframe";
  method: string;
  eventType: string;
  toolName?: string;
  summary?: string;
  payload?: Record<string, unknown>;
  provenance?: Record<string, unknown> | null;
  mcpContext?: Record<string, unknown> | null;
  ts?: string;
}

export interface StudyUiBridgeMountOptions {
  title: string;
  resourceUri: string;
  bridgeNonce: string;
  srcdoc: string;
  mcpBaseUrl: string;
  getHeaders: (extra?: Record<string, string>) => Record<string, string>;
  fetchFn: (url: string, init?: RequestInit) => Promise<Response>;
  onStatus?: (message: string) => void;
  onEventsUpdated?: (events: StudyBridgeEventRecord[]) => void;
  onStateUpdated?: (state: Record<string, unknown>, eventType: StudyBridgeEventType, toolName: string) => void;
  onArtifactUpdated?: (artifact: Record<string, unknown>, eventType: StudyBridgeEventType, toolName: string) => void;
  onProvenanceUpdated?: (
    provenance: Record<string, unknown> | null,
    mcpContext: Record<string, unknown> | null,
    eventType: StudyBridgeEventType
  ) => void;
  onMemoryUpdated?: (
    memory: Record<string, unknown>,
    artifacts?: Array<Record<string, unknown>>,
    contrastInfo?: {
      contrastResourceUri?: string;
      contrastArtifact?: Record<string, unknown>;
      memoryEvent?: Record<string, unknown>;
    }
  ) => void;
  requireMutatingConfirmation?: boolean;
  onConfirmRequired?: (req: StudyBridgeConfirmRequest) => Promise<boolean>;
  onSecurityBlocked?: (reason: string, actionTier: string, method: string, eventType: string) => void;
}

export interface StudyBridgeConfirmRequest {
  id: string;
  method: string;
  eventType: string;
  actionTier: "read_only" | "state_mutating" | "external";
  toolName?: string;
  resourceUri: string;
  reason: string;
  payload: Record<string, unknown>;
}

export interface StudyUiBridgeHostController {
  mount: (container: HTMLElement, opts: StudyUiBridgeMountOptions) => HTMLIFrameElement;
  unmount: (container: HTMLElement | null) => void;
  sendSpecPatch: (
    container: HTMLElement | null,
    artifact: Record<string, unknown>,
    bridgeNonce: string
  ) => boolean;
  renderEventLog: (container: HTMLElement | null, events: StudyBridgeEventRecord[]) => void;
}

export function createStudyUiBridgeHost(): StudyUiBridgeHostController {
  const cleanups = new WeakMap<HTMLElement, () => void>();
  const mountedIframes = new WeakMap<HTMLElement, { iframe: HTMLIFrameElement; nonce: string }>();

  const unmount = (container: HTMLElement | null): void => {
    if (!container) return;
    const prev = cleanups.get(container);
    if (prev) {
      prev();
      cleanups.delete(container);
    }
    mountedIframes.delete(container);
    container.replaceChildren();
  };

  const sendSpecPatch = (
    container: HTMLElement | null,
    artifact: Record<string, unknown>,
    bridgeNonce: string
  ): boolean => {
    if (!container) return false;
    const entry = mountedIframes.get(container);
    if (!entry || !entry.iframe.contentWindow) return false;
    entry.iframe.contentWindow.postMessage(
      {
        jsonrpc: "2.0",
        method: "ui/spec_patched",
        params: {
          artifact,
          _meta: { bridgeNonce: bridgeNonce || entry.nonce },
        },
      },
      "*"
    );
    return true;
  };

  const renderEventLog = (container: HTMLElement | null, events: StudyBridgeEventRecord[]): void => {
    if (!container) return;
    container.replaceChildren();
    if (!Array.isArray(events) || events.length === 0) {
      const empty = document.createElement("div");
      empty.className = "mcp-study-log-empty meta";
      empty.textContent = "No bridge events yet. Click a concept node, slide a parameter, request a hint, or submit an answer inside the widget.";
      container.appendChild(empty);
      return;
    }

    for (const evt of events.slice(0, 12)) {
      const row = document.createElement("div");
      row.className = "mcp-study-log-row";

      const top = document.createElement("div");
      top.className = "mcp-study-log-top";

      const title = document.createElement("strong");
      title.textContent = evt.eventType || evt.method;

      const meta = document.createElement("span");
      meta.className = "meta tabular";
      const dirLabel = evt.direction === "iframe_to_host" ? "iframe -> host -> MCP" : "MCP -> host";
      const timeStr = evt.ts ? evt.ts.slice(11, 19) : "";
      meta.textContent = [dirLabel, evt.toolName, timeStr].filter(Boolean).join(" · ");

      top.appendChild(title);
      top.appendChild(meta);

      const summary = document.createElement("div");
      summary.className = "meta";
      summary.textContent = evt.summary || evt.resourceUri;

      row.appendChild(top);
      row.appendChild(summary);
      container.appendChild(row);
    }
  };

  const mount = (container: HTMLElement, opts: StudyUiBridgeMountOptions): HTMLIFrameElement => {
    unmount(container);

    const iframe = document.createElement("iframe");
    iframe.className = "artifact-iframe mcp-study-artifact-iframe";
    iframe.setAttribute("sandbox", "allow-scripts");
    iframe.setAttribute("referrerpolicy", "no-referrer");
    iframe.title = opts.title || opts.resourceUri || "Study Artifact";
    iframe.srcdoc = opts.srcdoc;
    container.appendChild(iframe);
    mountedIframes.set(container, { iframe, nonce: opts.bridgeNonce });

    const onMessage = async (ev: MessageEvent): Promise<void> => {
      if (!iframe.contentWindow || ev.source !== iframe.contentWindow) return;
      const checked = validateStudyBridgeJsonRpcMessage(ev.data, opts.bridgeNonce);
      if (!checked.ok) return;

      if (checked.method === "ui/resize" && typeof checked.height === "number") {
        const clamped = Math.max(360, Math.min(1100, checked.height + 16));
        iframe.style.height = `${clamped}px`;
        return;
      }

      const isUiEvent = checked.method === "ui/event";
      const isToolsCall = checked.method === "tools/call";
      const isResourcesRead = checked.method === "resources/read";

      if ((!isUiEvent && !isToolsCall && !isResourcesRead) || (isUiEvent && !checked.eventType)) {
        opts.onSecurityBlocked?.(
          `Blocked disallowed bridge method "${checked.method || ""}".`,
          "external",
          checked.method || "",
          ""
        );
        return;
      }

      const rawParams =
        checked.params && typeof checked.params === "object"
          ? (checked.params as Record<string, unknown>)
          : {};
      const rawMeta = rawParams._meta as Record<string, unknown> | undefined;
      const rawVisibility = Array.isArray(rawMeta?.visibility) ? (rawMeta.visibility as string[]) : undefined;
      const eventType = isUiEvent ? checked.eventType : undefined;
      const toolName = isToolsCall ? String(rawParams.name || "").trim() : undefined;
      const checkedMethod = checked.method || "";
      const actionLabel = eventType || toolName || checkedMethod;
      const targetUri = isResourcesRead
        ? String(rawParams.uri || opts.resourceUri).trim()
        : opts.resourceUri;
      const policy = classifyBridgeActionTier({
        method: checkedMethod,
        eventType,
        toolName,
        visibility: rawVisibility,
      });
      if (!policy.allowed) {
        opts.onSecurityBlocked?.(policy.reason, policy.actionTier, checkedMethod, actionLabel);
        opts.onStatus?.(`Security blocked "${actionLabel}": ${policy.reason}`);
        if (iframe.contentWindow) {
          iframe.contentWindow.postMessage(
            {
              jsonrpc: "2.0",
              id: checked.id ?? null,
              error: { code: -32003, message: policy.reason },
            },
            "*"
          );
        }
        return;
      }

      let hostConfirmed = false;
      const enforceGate = opts.requireMutatingConfirmation !== false;
      if (policy.requiresHostConfirmation && enforceGate) {
        if (typeof opts.onConfirmRequired !== "function") {
          const reason = `Host confirmation required for "${actionLabel}" (${policy.actionTier}), but no confirmation handler is registered.`;
          opts.onSecurityBlocked?.(reason, policy.actionTier, checkedMethod, actionLabel);
          opts.onStatus?.(reason);
          if (iframe.contentWindow) {
            iframe.contentWindow.postMessage(
              {
                jsonrpc: "2.0",
                id: checked.id ?? null,
                error: { code: -32003, message: reason },
              },
              "*"
            );
          }
          return;
        }
        opts.onStatus?.(`Confirmation required for "${actionLabel}" (${policy.actionTier})...`);
        const confirmPayload = isUiEvent && typeof rawParams.payload === "object" && rawParams.payload !== null
          ? (rawParams.payload as Record<string, unknown>)
          : isToolsCall && typeof rawParams.arguments === "object" && rawParams.arguments !== null
            ? (rawParams.arguments as Record<string, unknown>)
            : isResourcesRead
              ? { uri: targetUri }
              : {};
        const approved = await opts.onConfirmRequired({
          id: `confirm_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 6)}`,
          method: checkedMethod,
          eventType: actionLabel,
          actionTier: policy.actionTier,
          ...(toolName ? { toolName } : {}),
          resourceUri: targetUri,
          reason: policy.reason,
          payload: confirmPayload,
        });
        if (!approved) {
          opts.onSecurityBlocked?.(
            `Host denied "${actionLabel}" (${policy.actionTier}).`,
            policy.actionTier,
            checkedMethod,
            actionLabel
          );
          opts.onStatus?.(`Denied "${actionLabel}" — action blocked by host confirmation gate.`);
          if (iframe.contentWindow) {
            iframe.contentWindow.postMessage(
              {
                jsonrpc: "2.0",
                id: checked.id ?? null,
                error: { code: -32003, message: "Action denied by host confirmation policy." },
              },
              "*"
            );
          }
          return;
        }
        hostConfirmed = true;
      } else if (!policy.requiresHostConfirmation || !enforceGate) {
        hostConfirmed = true;
      }

      opts.onStatus?.(`Bridge forwarding "${actionLabel}" (${targetUri}) via JSON-RPC 2.0...`);

      try {
        const forwardedParams: Record<string, unknown> = {
          ...rawParams,
          ...(isUiEvent ? { resourceUri: opts.resourceUri } : {}),
          _meta: {
            ...(rawMeta || {}),
            bridgeNonce: opts.bridgeNonce,
          },
        };
        const resp = await opts.fetchFn(`${opts.mcpBaseUrl}/apps/study/bridge`, {
          method: "POST",
          headers: opts.getHeaders({ "Content-Type": "application/json" }),
          body: JSON.stringify({
            jsonrpc: "2.0",
            id: checked.id ?? `host_${Date.now().toString(36)}`,
            method: checked.method,
            bridgeNonce: opts.bridgeNonce,
            hostConfirmed,
            params: forwardedParams,
          }),
        });
        const rpcResp = (await resp.json().catch(() => ({}))) as {
          jsonrpc?: string;
          id?: string | number | null;
          result?: {
            ok?: boolean;
            eventType?: StudyBridgeEventType;
            toolName?: string;
            summary?: string;
            hint?: string;
            grade?: Record<string, unknown>;
            provenance?: Record<string, unknown> | null;
            mcpContext?: Record<string, unknown> | null;
            memory?: Record<string, unknown>;
            memoryEvent?: Record<string, unknown>;
            contrastArtifact?: Record<string, unknown>;
            contrastResourceUri?: string;
            artifacts?: Array<Record<string, unknown>>;
            state?: Record<string, unknown>;
            artifact?: Record<string, unknown>;
            contents?: Array<Record<string, unknown>>;
            events?: StudyBridgeEventRecord[];
          };
          error?: { message?: string };
        };

        if (iframe.contentWindow) {
          iframe.contentWindow.postMessage(rpcResp, "*");
        }

        if (!resp.ok || rpcResp.error) {
          opts.onStatus?.(`Bridge "${actionLabel}" rejected: ${rpcResp.error?.message || `HTTP ${resp.status}`}`);
          return;
        }

        const result = rpcResp.result || {};
        if (Array.isArray(result.events)) {
          opts.onEventsUpdated?.(result.events);
        }
        const inferredEventFromTool: StudyBridgeEventType =
          toolName === "update_malleable_controls"
            ? "malleable_controls_changed"
            : toolName === "escalate_scaffolding"
              ? "scaffold_escalated"
              : toolName === "grade_interaction"
                ? "answer_submitted"
                : toolName === "plan_study_pedagogy"
                  ? "symbol_selected"
                  : "node_clicked";
        const callbackEventType = (eventType || inferredEventFromTool) as StudyBridgeEventType;
        if (result.artifact) {
          opts.onArtifactUpdated?.(result.artifact, callbackEventType, String(result.toolName || toolName || "update_artifact_state"));
        }
        if (result.state) {
          opts.onStateUpdated?.(result.state, callbackEventType, String(result.toolName || toolName || "update_artifact_state"));
        }
        if (result.provenance !== undefined || result.mcpContext !== undefined) {
          opts.onProvenanceUpdated?.(
            (result.provenance as Record<string, unknown> | null) ?? null,
            (result.mcpContext as Record<string, unknown> | null) ?? null,
            callbackEventType
          );
        }
        if (result.memory) {
          opts.onMemoryUpdated?.(
            result.memory,
            Array.isArray(result.artifacts) ? result.artifacts : undefined,
            {
              ...(typeof result.contrastResourceUri === "string" && result.contrastResourceUri
                ? { contrastResourceUri: result.contrastResourceUri }
                : {}),
              ...(result.contrastArtifact ? { contrastArtifact: result.contrastArtifact } : {}),
              ...(result.memoryEvent ? { memoryEvent: result.memoryEvent } : {}),
            }
          );
        }
        opts.onStatus?.(
          isResourcesRead
            ? `Read resource ${targetUri} via MCP bridge`
            : `Synced ${actionLabel} via ${result.toolName || toolName || "MCP"} — ${result.summary || "completed"}`
        );
      } catch (err: unknown) {
        const msg = err instanceof Error ? err.message : "network error";
        opts.onStatus?.(`Bridge "${actionLabel}" failed: ${msg}`);
        if (iframe.contentWindow) {
          iframe.contentWindow.postMessage(
            {
              jsonrpc: "2.0",
              id: checked.id ?? null,
              error: { code: -32603, message: `Bridge "${actionLabel}" failed: ${msg}` },
            },
            "*"
          );
        }
      }
    };

    const listener = (ev: MessageEvent): void => {
      void onMessage(ev);
    };
    window.addEventListener("message", listener);
    cleanups.set(container, () => {
      window.removeEventListener("message", listener);
    });

    return iframe;
  };

  return { mount, unmount, sendSpecPatch, renderEventLog };
}
