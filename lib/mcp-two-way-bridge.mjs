import crypto from "node:crypto";
import {
  computeMcpManifestDigest,
  sanitizeMcpServerId,
} from "../web/lib/mcp-core.mjs";
import { normalizeFaultInjectionConfig } from "../web/lib/mcp-eval-core.mjs";
import { normalizeInterfaceDesignConfig } from "../web/lib/mcp-design-core.mjs";
import { normalizeMcpProtocolProfile } from "../web/lib/mcp-protocol-core.mjs";
import {
  buildGatewayAssertionClaims,
  normalizeGatewayAuthPolicy,
  normalizeGatewayPersona,
} from "../web/lib/mcp-identity-gateway-core.mjs";
import {
  appendBoundedTwoWayEvent,
  MAX_PENDING_ELICITATIONS,
  MAX_TWO_WAY_EVENTS,
  normalizeInboundTwoWayEvent,
  normalizeSiteOriginUrl,
  normalizeTwoWayChannelConfig,
  summarizeTwoWayBridgeOverview,
  synthesizeWebSiteConnectorSpec,
  TWO_WAY_ELICITATION_ACTIONS,
  upsertPendingElicitation,
} from "../web/lib/mcp-bidirectional-bridge-core.mjs";
import { normalizeProxyExecutionTier } from "../web/lib/mcp-streamable-proxy-core.mjs";
import { validateElicitationResponseContent } from "../web/lib/mcp-reverse-primitives-core.mjs";
import {
  issueOriginAttestationEnvelope,
  verifyOriginAttestationEnvelope,
} from "../web/lib/mcp-cross-site-trust-core.mjs";
import {
  mintSignedGatewayAssertionToken,
  verifySignedGatewayAssertionToken,
} from "../server-oauth-mcp.mjs";

export function createMcpTwoWayBridgeManager({
  cleanWs,
  connectors,
  allowLocalhost,
  crossSiteTrustStats,
  getRoutingConfigRef,
  extractConnectorSecrets,
  generateWebhookSecret,
  maskWebhookSecret,
  persistStateAsync,
  autoSyncRoutingIndex,
  attachTelemetry,
  emitReverseStreamEvent,
}) {
  const getTwoWayBridgeSummary = ({ baseOrigin = "", connectorId = "" } = {}) => {
    const cleanFilter = connectorId ? sanitizeMcpServerId(connectorId) : "";
    const all = Array.from(connectors.values()).filter(c => !cleanFilter || c.id === cleanFilter);
    return summarizeTwoWayBridgeOverview(all, baseOrigin);
  };

  const connectTwoWaySite = async ({
    id = "",
    name = "",
    originUrl = "",
    readPath = "/api/me",
    writePath = "/api/reply",
    callbackUrl = "",
    allowAutonomousAgent = false,
    manifest = null,
    probeManifest = false,
    rotateSecret = false,
  } = {}) => {
    const routingConfig = getRoutingConfigRef();
    let resolvedManifest = manifest;
    let manifestSource = resolvedManifest ? "declarative" : "zero_config";
    const initialSpec = synthesizeWebSiteConnectorSpec({
      id,
      name,
      originUrl,
      readPath,
      writePath,
      callbackUrl,
      allowAutonomousAgent,
      manifest: resolvedManifest,
      manifestSource,
      allowLocalhost,
    });

    if (probeManifest && !resolvedManifest) {
      try {
        const probeResp = await fetch(`${initialSpec.endpoint}/.well-known/webmcp.json`, {
          method: "GET",
          headers: { Accept: "application/json" },
          signal: AbortSignal.timeout(2500),
        });
        if (probeResp.ok) {
          const probed = await probeResp.json().catch(() => null);
          if (probed && typeof probed === "object") {
            resolvedManifest = probed;
            manifestSource = "webmcp_well_known";
          }
        }
      } catch (err) {
        console.warn("[mcp-two-way] well-known webmcp probe failed:", initialSpec.endpoint, err?.message || String(err));
      }
    }

    const spec =
      resolvedManifest && manifestSource === "webmcp_well_known"
        ? synthesizeWebSiteConnectorSpec({
            id: id || "",
            name: name || "",
            originUrl: initialSpec.endpoint,
            readPath,
            writePath,
            callbackUrl,
            allowAutonomousAgent,
            manifest: resolvedManifest,
            manifestSource: "webmcp_well_known",
            allowLocalhost,
          })
        : initialSpec;

    const existing = connectors.get(spec.id);
    const existingSecrets = extractConnectorSecrets(existing);
    const webhookSecret =
      !rotateSecret && existingSecrets.webhookSecret ? existingSecrets.webhookSecret : generateWebhookSecret();
    const webhookSecretPreview = maskWebhookSecret(webhookSecret);
    const nowIso = new Date().toISOString();

    const conn = {
      id: spec.id,
      name: spec.name,
      transport: "webmcp_bridge",
      endpoint: spec.endpoint,
      command: "",
      args: [],
      authMethod: "google_sso_rfc8693",
      authToken: existingSecrets.authToken || "",
      refreshToken: existingSecrets.refreshToken || "",
      oauthClientSecret: existingSecrets.oauthClientSecret || "",
      webhookSecret,
      hasWebhookSecret: true,
      webhookSecretPreview,
      hasAuth: true,
      headers: existingSecrets.headers || {},
      envVars: existingSecrets.envVars || {},
      enabled: true,
      builtIn: false,
      enabledRoles: spec.enabledRoles,
      writePolicy: "ask",
      proxyExecutionTier: normalizeProxyExecutionTier(existing?.proxyExecutionTier, "direct"),
      status: "connected",
      lastError: "",
      lastSyncedAt: nowIso,
      attestedDigest: computeMcpManifestDigest(spec.tools, spec.resources),
      driftDetected: false,
      trustedTools: Array.isArray(existing?.trustedTools) ? existing.trustedTools : [],
      faultInjection: existing?.faultInjection || normalizeFaultInjectionConfig({ mode: "none" }),
      interfaceDesign: existing?.interfaceDesign || normalizeInterfaceDesignConfig({ interfaceProfile: "full", augmentDescriptions: false }),
      protocolProfile: normalizeMcpProtocolProfile({}, { transport: "webmcp_bridge", attested: true, nowIso }),
      gatewayAuthPolicy: spec.gatewayAuthPolicy,
      twoWayChannel: {
        ...spec.twoWayChannel,
        lastPushAt: existing?.twoWayChannel?.lastPushAt || "",
        lastCallbackAt: existing?.twoWayChannel?.lastCallbackAt || "",
      },
      twoWayStateSnapshot: existing?.twoWayStateSnapshot || {
        status: "connected",
        origin: spec.endpoint,
        updatedAt: nowIso,
      },
      twoWayEvents: Array.isArray(existing?.twoWayEvents) ? existing.twoWayEvents.slice(0, MAX_TWO_WAY_EVENTS) : [],
      pendingElicitations: Array.isArray(existing?.pendingElicitations) ? existing.pendingElicitations.slice(0, MAX_PENDING_ELICITATIONS) : [],
      tools: spec.tools,
      resources: spec.resources,
      attestedToolsSnapshot: spec.tools.map(t => ({ ...t })),
      mstiReport: null,
    };

    conn.scaleMcpAutoSynced = routingConfig.autoSyncOnConnect !== false;
    connectors.set(conn.id, conn);
    await persistStateAsync();
    if (routingConfig.autoSyncOnConnect !== false) {
      await autoSyncRoutingIndex(conn.id);
    }
    const all = Array.from(connectors.values());
    return {
      ok: true,
      connector: attachTelemetry(conn, all),
      oneTimeWebhookSecret: webhookSecret,
      webhookSecretPreview,
      manifestSource: conn.twoWayChannel.manifestSource,
      summary: summarizeTwoWayBridgeOverview(all),
    };
  };

  const rotateTwoWayWebhookSecret = async id => {
    const conn = connectors.get(sanitizeMcpServerId(id));
    if (!conn) throw new Error(`MCP connector "${id}" not found.`);
    const nextSecret = generateWebhookSecret();
    const preview = maskWebhookSecret(nextSecret);
    conn.webhookSecret = nextSecret;
    conn.hasWebhookSecret = true;
    conn.webhookSecretPreview = preview;
    conn.hasAuth = true;
    await persistStateAsync();
    const all = Array.from(connectors.values());
    return {
      ok: true,
      connector: attachTelemetry(conn, all),
      oneTimeWebhookSecret: nextSecret,
      webhookSecretPreview: preview,
      summary: summarizeTwoWayBridgeOverview(all),
    };
  };

  const verifyWebhookCallerAuth = (conn, { rawBody = "", rawPayload = {}, signatureHeader = "", authorizationHeader = "", requireSignature = true, operatorVerified = false } = {}) => {
    const secrets = extractConnectorSecrets(conn);
    const sigRaw = String(signatureHeader || "").trim();
    if (sigRaw && secrets.webhookSecret) {
      const providedHex = sigRaw.replace(/^sha256=/i, "").trim().toLowerCase();
      const bodyStr = typeof rawBody === "string" && rawBody.length > 0 ? rawBody : JSON.stringify(rawPayload || {});
      const expectedHex = crypto.createHmac("sha256", secrets.webhookSecret).update(bodyStr, "utf8").digest("hex").toLowerCase();
      const a = Buffer.from(providedHex, "utf8");
      const b = Buffer.from(expectedHex, "utf8");
      if (a.length > 0 && a.length === b.length && crypto.timingSafeEqual(a, b)) {
        return { ok: true, method: "hmac_sha256" };
      }
      throw Object.assign(new Error("Webhook HMAC-SHA256 signature verification failed."), { statusCode: 401 });
    }
    const authRaw = String(authorizationHeader || "").trim();
    if (/^Bearer\s+aikb_gw1\./i.test(authRaw)) {
      const token = authRaw.replace(/^Bearer\s+/i, "").trim();
      const targetAud = conn.gatewayAuthPolicy?.targetAudience || conn.twoWayChannel?.origin || conn.endpoint || "";
      const verified = verifySignedGatewayAssertionToken(token, { expectedAudience: targetAud });
      if (verified.valid) {
        return { ok: true, method: "rfc8693_gateway_jwt", claims: verified.claims };
      }
      throw Object.assign(new Error(verified.reason || "Gateway Bearer token verification failed."), { statusCode: 401 });
    }
    if (!requireSignature && operatorVerified === true) {
      return { ok: true, method: "workspace_operator_sim" };
    }
    throw Object.assign(
      new Error("Missing or invalid webhook authentication: provide X-MCP-Signature-256 or a signed Gateway Bearer token."),
      { statusCode: 401 }
    );
  };

  const ingestTwoWayWebhookEvent = async (
    id,
    rawPayload = {},
    { rawBody = "", signatureHeader = "", authorizationHeader = "", requireSignature = true, operatorVerified = false, baseOrigin = "" } = {}
  ) => {
    const conn = connectors.get(sanitizeMcpServerId(id));
    if (!conn) {
      throw Object.assign(new Error(`MCP connector "${id}" not found.`), { statusCode: 404 });
    }
    const authRes = verifyWebhookCallerAuth(conn, {
      rawBody,
      rawPayload,
      signatureHeader,
      authorizationHeader,
      requireSignature,
      operatorVerified,
    });
    const envCheck = verifyOriginAttestationEnvelope(rawPayload?._meta?.mcpsecEnvelope || null, {
      connector: conn,
      claimedOrigin: String(rawPayload?.origin || rawPayload?._meta?.origin || ""),
      payload: rawPayload,
      expectedMessageType: String(rawPayload?.kind || "webhook"),
      requireAttestationTag: Boolean(rawPayload?._meta?.mcpsecEnvelope),
    });
    if (!envCheck.valid) {
      crossSiteTrustStats.attestBlocks += 1;
      emitReverseStreamEvent({
        type: "mcpsec/blocked",
        connectorId: conn.id,
        connectorName: conn.name,
        policyCode: envCheck.policyCode,
        reason: envCheck.reason,
      });
      throw Object.assign(new Error(envCheck.reason), {
        statusCode: 403,
        policyCode: envCheck.policyCode,
      });
    }
    const normalized = normalizeInboundTwoWayEvent(conn, rawPayload, {
      authVerifiedBy: authRes.method,
      allowLocalhost,
    });
    normalized.event.originEnvelope = issueOriginAttestationEnvelope({
      connector: conn,
      messageType: normalized.event.kind || "two_way_event",
      payload: rawPayload?.data || { summary: normalized.event.summary },
    });

    if (!conn.twoWayChannel || typeof conn.twoWayChannel !== "object") {
      conn.twoWayChannel = normalizeTwoWayChannelConfig({ origin: conn.endpoint }, conn, allowLocalhost);
    }
    conn.twoWayChannel.lastPushAt = normalized.event.createdAt;
    if (normalized.event.kind === "resource_updated" || (rawPayload?.data && typeof rawPayload.data === "object")) {
      const nextSnapData = rawPayload?.data && typeof rawPayload.data === "object" ? rawPayload.data : { message: normalized.event.summary };
      conn.twoWayStateSnapshot = {
        ...(conn.twoWayStateSnapshot && typeof conn.twoWayStateSnapshot === "object" ? conn.twoWayStateSnapshot : {}),
        ...nextSnapData,
        lastEventKind: normalized.event.kind,
        updatedAt: normalized.event.createdAt,
      };
    }
    conn.twoWayEvents = appendBoundedTwoWayEvent(conn.twoWayEvents, normalized.event);
    if (normalized.elicitation) {
      conn.pendingElicitations = upsertPendingElicitation(conn.pendingElicitations, normalized.elicitation);
    }
    conn.status = "connected";
    conn.lastSyncedAt = normalized.event.createdAt;
    await persistStateAsync();
    const all = Array.from(connectors.values());
    emitReverseStreamEvent({
      type: normalized.elicitation ? "elicitation/create" : normalized.event.kind || "two_way_event",
      connectorId: conn.id,
      connectorName: conn.name,
      event: normalized.event,
      elicitation: normalized.elicitation || null,
    });
    return {
      ok: true,
      event: normalized.event,
      elicitation: normalized.elicitation,
      connector: attachTelemetry(conn, all),
      summary: summarizeTwoWayBridgeOverview(all, baseOrigin),
    };
  };

  const resolveTwoWayElicitation = async (
    id,
    elicitationId,
    {
      action = "accept",
      content = {},
      persona = "interactive_user",
      googleIdentity = { authenticated: false },
      dispatchCallback = true,
      baseOrigin = "",
    } = {}
  ) => {
    const conn = connectors.get(sanitizeMcpServerId(id));
    if (!conn) throw new Error(`MCP connector "${id}" not found.`);
    const cleanElId = String(elicitationId || "").trim();
    const list = Array.isArray(conn.pendingElicitations) ? conn.pendingElicitations : [];
    const target = list.find(e => e && e.elicitationId === cleanElId);
    if (!target) throw new Error(`Pending elicitation "${cleanElId}" not found.`);
    if (target.status !== "pending") {
      throw new Error(`Elicitation "${cleanElId}" has already been resolved (${target.status}).`);
    }

    const cleanAction = String(action || "accept").trim().toLowerCase();
    if (!TWO_WAY_ELICITATION_ACTIONS.includes(cleanAction)) {
      throw new Error(`Invalid elicitation action "${action}". Expected accept, decline, or cancel.`);
    }

    const cleanPersona = normalizeGatewayPersona(persona);
    if (cleanAction === "accept" && cleanPersona === "autonomous_agent") {
      throw new Error("Two-Way Elicitation 'accept' responses require interactive_user persona (autonomous agents cannot auto-submit human forms).");
    }

    let cleanContent = content && typeof content === "object" && !Array.isArray(content) ? content : {};
    if (
      cleanAction === "accept" &&
      (target.requestedSchema || (Array.isArray(target.requestedFields) && target.requestedFields.length > 0))
    ) {
      const schemaOrFields = target.requestedSchema || target.requestedFields;
      const validation = validateElicitationResponseContent(schemaOrFields, cleanContent);
      if (!validation.ok) {
        throw Object.assign(new Error(validation.errors.join(" ")), { statusCode: 400 });
      }
      cleanContent = validation.normalized;
    }

    const policy = normalizeGatewayAuthPolicy(conn.gatewayAuthPolicy, conn);
    const targetAud = target.targetAudience || policy.targetAudience || conn.endpoint || "";
    const claims = buildGatewayAssertionClaims({
      subject: googleIdentity?.subject || googleIdentity?.email || `workspace:${cleanWs}`,
      email: googleIdentity?.email || "",
      audience: targetAud,
      persona: cleanPersona,
      scopes: policy.delegatedScopes || ["mcp:read", "mcp:tools"],
      connectorId: conn.id,
      ttlSec: policy.maxTokenTtlSec || 120,
    });
    const signedToken = mintSignedGatewayAssertionToken({ claims });
    const tokenPreview = `${signedToken.slice(0, 14)}...${signedToken.slice(-8)}`;

    let safeCallbackUrl = "";
    if (target.callbackUrl) {
      const checkedCb = normalizeSiteOriginUrl(target.callbackUrl, allowLocalhost);
      const expectedOrigin = normalizeSiteOriginUrl(conn.twoWayChannel?.origin || conn.endpoint || "", allowLocalhost);
      if (checkedCb.ok && (!expectedOrigin.ok || checkedCb.origin === expectedOrigin.origin)) {
        safeCallbackUrl = checkedCb.url;
      }
    }

    const nowIso = new Date().toISOString();
    const callbackBody = JSON.stringify({
      protocol: "mcp/elicitation-response",
      elicitationId: target.elicitationId,
      connectorId: conn.id,
      action: cleanAction,
      content: cleanAction === "accept" ? cleanContent : null,
      targetAudience: claims.aud,
      respondedAt: nowIso,
    });

    const secrets = extractConnectorSecrets(conn);
    const callbackSig = secrets.webhookSecret
      ? `sha256=${crypto.createHmac("sha256", secrets.webhookSecret).update(callbackBody, "utf8").digest("hex")}`
      : "";

    let callbackDispatched = false;
    let callbackStatus = safeCallbackUrl ? "pending" : "local_only";
    if (dispatchCallback && safeCallbackUrl) {
      try {
        const resp = await fetch(safeCallbackUrl, {
          method: "POST",
          headers: {
            "Content-Type": "application/json",
            Authorization: `Bearer ${signedToken}`,
            ...(callbackSig ? { "X-MCP-Signature-256": callbackSig } : {}),
          },
          body: callbackBody,
          signal: AbortSignal.timeout(4000),
        });
        callbackDispatched = true;
        callbackStatus = `http_${resp.status}`;
      } catch (err) {
        callbackDispatched = false;
        callbackStatus = `offline_signed (${String(err?.cause?.code || err?.code || "unreachable").slice(0, 28)})`;
      }
    } else if (!dispatchCallback) {
      callbackStatus = "recorded_local";
    }

    target.status = cleanAction === "accept" ? "accepted" : cleanAction === "decline" ? "declined" : "cancelled";
    target.responseContent = cleanAction === "accept" ? cleanContent : null;
    target.tokenPreview = tokenPreview;
    target.callbackDispatched = callbackDispatched;
    target.callbackStatus = callbackStatus;
    target.resolvedAt = nowIso;

    if (!conn.twoWayChannel || typeof conn.twoWayChannel !== "object") {
      conn.twoWayChannel = normalizeTwoWayChannelConfig({ origin: conn.endpoint }, conn, allowLocalhost);
    }
    conn.twoWayChannel.lastCallbackAt = nowIso;

    const outboundEvent = {
      eventId: `evt_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 8)}`,
      connectorId: conn.id,
      connectorName: conn.name,
      direction: "outbound",
      kind: "outbound_callback",
      targetAudience: claims.aud,
      summary: `Elicitation ${target.status} -> ${safeCallbackUrl || conn.endpoint} (${callbackStatus})`,
      resourceUri: `webmcp://${conn.id}/events`,
      authVerifiedBy: "rfc8693_gateway_jwt",
      injectionFlagged: false,
      injectionReasons: [],
      payload: {
        elicitationId: target.elicitationId,
        action: cleanAction,
        tokenPreview,
        callbackStatus,
        callbackUrl: safeCallbackUrl,
      },
      createdAt: nowIso,
    };
    conn.twoWayEvents = appendBoundedTwoWayEvent(conn.twoWayEvents, outboundEvent);
    await persistStateAsync();
    const all = Array.from(connectors.values());
    emitReverseStreamEvent({
      type: "elicitation/resolved",
      connectorId: conn.id,
      connectorName: conn.name,
      elicitationId: target.elicitationId,
      action: cleanAction,
      status: target.status,
      callbackStatus,
    });
    return {
      ok: true,
      elicitation: { ...target },
      outboundEvent,
      tokenPreview,
      claims,
      callbackDispatched,
      callbackStatus,
      connector: attachTelemetry(conn, all),
      summary: summarizeTwoWayBridgeOverview(all, baseOrigin),
    };
  };

  return {
    getTwoWayBridgeSummary,
    connectTwoWaySite,
    rotateTwoWayWebhookSecret,
    verifyWebhookCallerAuth,
    ingestTwoWayWebhookEvent,
    resolveTwoWayElicitation,
  };
}
