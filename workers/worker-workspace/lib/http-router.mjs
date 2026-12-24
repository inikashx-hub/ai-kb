import {
  sanitizeMcpId,
  validateWorkerMcpUrl,
} from "./mcp-helpers.mjs";
import {
  parseArtifacts,
} from "./content-parsers.mjs";
import {
  buildDualOrderFilterPayloads,
  fuseDualOrderFilterVerdicts,
  shouldRunDualOrderFilter,
} from "../../../web/lib/search-core.mjs";
import {
  SESSION_COOKIE_NAME,
  DEFAULT_SESSION_TTL_MS,
  createSignedSessionToken,
  verifySignedSessionToken,
  parseCookieHeader,
  formatSessionCookieHeader,
  verifyCookieRequestOrigin,
  hashPasscode,
  verifyPasscodeHash,
  verifyPasskeyRegistrationResponse,
  verifyPasskeyAssertionResponse,
  resolveRoutineTargetRole,
  ROUTINE_TEMPLATES,
  randomTokenBase64Url,
  DEFAULT_OUTBOX_LIMIT,
  buildOutboxDigestSummary,
  validateLocalNodeCommand,
  validateEditedToolArgs,
} from "../../../web/lib/duet-core.mjs";
import {
  executeMorningBriefSync,
  executeWorkspaceProxyAction,
  extractTransientWorkspaceTokens,
} from "../../../web/lib/workspace-core.mjs";
import {
  validatePublicWebUrl,
} from "../../../web/lib/web-runner-core.mjs";
import {
  DEFAULT_MAX_RUN_STEPS,
  DEFAULT_RUN_SLICE_ROUNDS,
  RUN_EVENT_TYPES,
  clampMaxRunSteps,
  clampSliceRounds,
  isTerminalRunState,
} from "../../../web/lib/run-state-core.mjs";
import {
  validateAndAuthorizeToolApprovalCore,
} from "../../../web/lib/agent-runtime-core.mjs";
import {
  DEFAULT_FALLBACK_TEXT_MODELS,
  DEFAULT_PRIMARY_TEXT_MODEL,
  computeQuotaPressureSnapshot,
} from "../../../web/lib/gemini-cascade-core.mjs";
import {
  inspectOutboundPayloadDlp,
} from "../../../web/lib/security-core.mjs";
import {
  addIfcDeclassificationToState,
  addIfcEndorsementToState,
  buildIfcDeclassificationRecord,
  buildIfcEndorsementRecord,
  normalizeRunIfcState,
} from "../../../web/lib/fides-ifc-core.mjs";
import {
  normalizeProgentPolicy,
} from "../../../web/lib/progent-policy-core.mjs";
import {
  commitRacStepOutcome,
  createInitialRacState,
  evaluateRacStepAuthorization,
  normalizeRacState,
  reanchorRacLineage,
} from "../../../web/lib/rac-lineage-core.mjs";
import {
  auditMcpConnectorSecurity,
  classifyMcpToolAccess,
  computeMcpManifestDigest,
} from "../../../web/lib/mcp-core.mjs";
import {
  analyzeMcpEcosystem,
  retrieveMcpToolsForIntent,
} from "../../../web/lib/mcp-routing-core.mjs";
import {
  enforceAttestedExtensionPolicy,
  isValidMcpTaskId,
  MCP_PROTOCOL_LATEST,
  normalizeMcpProtocolProfile,
  normalizeMcpTaskRecord,
} from "../../../web/lib/mcp-protocol-core.mjs";
import {
  normalizeStandingRuleAuditLog,
} from "../../../web/lib/standing-rules-core.mjs";
import {
  sanitizeAccessToken,
} from "../../../web/lib/workspace-vault-core.mjs";
import {
  listConnectItems,
  parseOnePasswordConnectConfig,
} from "../../../web/lib/credential-vault-core.mjs";
import {
  buildObservationFromQuotaToday,
} from "../../../web/lib/aerosketch-core.mjs";
import {
  diffCavMerkleSummaries,
  verifyCavMembershipProof,
} from "../../../web/lib/cav-skiplist-core.mjs";
import {
  evaluateQbatSketchWindowCorrelation,
} from "../../../web/lib/qbat-core.mjs";
import {
  normalizeProspectiveIntention,
  recordInterventionFeedback,
  runHistoricalReplayCheck,
} from "../../../web/lib/proactivity-core.mjs";
import {
  decodePubSubPushMessage,
  normalizeWebhookPayloadToEvent,
  normalizeWebhookSourceRecord,
} from "../../../web/lib/event-ingestion-core.mjs";
import {
  extractGraphUpdatesFromWorkspaceDoc,
} from "../../../web/lib/knowledge-graph-core.mjs";
import {
  sanitizeTenantId,
} from "../../../web/lib/tenancy-core.mjs";
import {
  DEFAULT_CLOUD_JOB_TTL_MS,
  DEFAULT_CLOUD_MAX_JOBS,
  buildPhoneOffCatchupDigest,
  computeNextScheduledWakeMs,
  parseSinceTimestampMs,
} from "../../../web/lib/phone-off-cloud-core.mjs";

export function createWorkspaceHttpRouter({
  VALID_JOB_ID_RE,
  VALID_RUN_ID_RE,
  DEFAULT_ALLOWED_ORIGINS,
  ARTIFACT_OFFLOAD_THRESHOLD_BYTES,
  EDGE_BUILTIN_MCP_ID,
  enc,
  makeUid,
  constantTimeEqual,
  collectGeminiKeys,
  fetchWorkerPublicHtml,
  jsonRes,
  callB2Vault,
}) {
  return async function handleWorkspaceFetch(request) {
    const internalWsId = request.headers.get("X-Internal-Workspace-Id");
    this.ensureSchema();
    if (internalWsId) {
      const cleanWs = sanitizeTenantId(internalWsId, "default-workspace");
      if (cleanWs !== this.workspaceId) {
        this.workspaceId = cleanWs;
        this.workspaceVaultLoaded = false;
        this.credentialVaultLoaded = false;
      }
      if (this.getMeta("workspaceId", "") !== cleanWs) {
        this.setMeta("workspaceId", cleanWs);
      }
    } else {
      const persistedWs = this.getMeta("workspaceId", "");
      if (persistedWs) this.workspaceId = sanitizeTenantId(persistedWs, "default-workspace");
    }
    await this.loadWorkspaceVaultAsync().catch(() => {});
    await this.loadCredentialVaultAsync().catch(() => {});
    const url = new URL(request.url);
    const pathname = url.pathname;
    if (!this.bootReapDone) {
      this.bootReapDone = true;
      await this.reapOrphanedRunsAndDrainQueue({ onBoot: true, launchDrained: true }).catch(() => {});
    } else if (pathname.startsWith("/api/edge/runs") || pathname.startsWith("/api/edge/jobs") || pathname.startsWith("/api/project/jobs")) {
      await this.reapOrphanedRunsAndDrainQueue({ onBoot: false, launchDrained: true }).catch(() => {});
    }
    if ((url.protocol === "https:" || url.protocol === "http:") && url.hostname !== "workspace.internal") {
      this.lastPublicOrigin = url.origin;
      if (this.getMeta("lastPublicOrigin", "") !== url.origin) {
        this.setMeta("lastPublicOrigin", url.origin);
      }
    }

    const issueSessionCookie = async (method, label = "") => {
      const nowMs = Date.now();
      const sid = randomTokenBase64Url(16);
      const expiresAtMs = nowMs + DEFAULT_SESSION_TTL_MS;
      this.sql.exec(
        "INSERT INTO sessions (id, method, label, expires_at_ms, created_at) VALUES (?, ?, ?, ?, ?)",
        sid,
        String(method || "passcode"),
        String(label || "").slice(0, 64),
        expiresAtMs,
        new Date(nowMs).toISOString()
      );
      this.sql.exec("DELETE FROM sessions WHERE expires_at_ms < ?", nowMs);
      const token = await createSignedSessionToken(
        { sid, sub: "workspace-owner", wid: this.workspaceId || "default-workspace", method, label },
        this.getCookieSigningSecret(),
        DEFAULT_SESSION_TTL_MS,
        nowMs
      );
      return { token, expiresAtMs, cookieHeader: formatSessionCookieHeader(token, { isSecure: url.protocol === "https:" || url.hostname === "localhost" || url.hostname === "127.0.0.1" }) };
    };

    const allowedOriginsList = [
      url.origin,
      ...DEFAULT_ALLOWED_ORIGINS,
      ...String(this.env.ALLOWED_ORIGINS || "").split(/[\s,]+/).filter(Boolean),
    ];

    // Auth & Passkey endpoints (public entrypoints + session-authenticated passkey management)
    if (pathname === "/api/edge/auth/status" && request.method === "GET") {
      const hasEnvSecret = Boolean(String(this.env.WORKSPACE_AUTH_SECRET || "").trim());
      const passcodeHash = this.getMeta("passcodeHash", "");
      const passkeyCount = this.sql.exec("SELECT COUNT(*) AS cnt FROM passkeys").toArray()[0]?.cnt || 0;
      const cookies = parseCookieHeader(request.headers.get("Cookie") || "");
      const tok = cookies[SESSION_COOKIE_NAME] || "";
      let authenticated = false;
      let method = "";
      let expiresAtMs = 0;
      if (tok) {
        const ver = await verifySignedSessionToken(tok, this.getCookieSigningSecret());
        if (ver.ok) {
          const rows = this.sql.exec("SELECT id, method, expires_at_ms FROM sessions WHERE id = ? AND expires_at_ms >= ?", ver.payload.sid, Date.now()).toArray();
          if (rows.length) {
            authenticated = true;
            method = rows[0].method;
            expiresAtMs = Number(rows[0].expires_at_ms);
          }
        }
      }
      return jsonRes({
        ok: true,
        workspaceId: this.workspaceId || "default-workspace",
        authenticated,
        method,
        expiresAtMs,
        needsBootstrap: !hasEnvSecret && !passcodeHash,
        passkeyCount: Number(passkeyCount),
      });
    }

    if (pathname === "/api/edge/auth/bootstrap" && request.method === "POST") {
      const hasEnvSecret = Boolean(String(this.env.WORKSPACE_AUTH_SECRET || "").trim());
      if (hasEnvSecret || this.getMeta("passcodeHash", "")) {
        return jsonRes({ error: "Workspace passcode is already configured." }, 409);
      }
      const body = await request.json().catch(() => ({}));
      const passcode = String(body.passcode || "");
      if (passcode.length < 6) return jsonRes({ error: "Passcode must be at least 6 characters." }, 400);
      const hash = await hashPasscode(passcode);
      this.setMeta("passcodeHash", hash);
      const sess = await issueSessionCookie("passcode", body.label || "Initial Browser");
      return new Response(JSON.stringify({ ok: true, authenticated: true, expiresAtMs: sess.expiresAtMs, sessionToken: sess.token }), {
        status: 201,
        headers: { "Content-Type": "application/json; charset=utf-8", "Cache-Control": "no-store", "Set-Cookie": sess.cookieHeader },
      });
    }

    if (pathname === "/api/edge/auth/login" && request.method === "POST") {
      const body = await request.json().catch(() => ({}));
      const passcode = String(body.passcode || "");
      const envSecret = String(this.env.WORKSPACE_AUTH_SECRET || "").trim();
      const storedHash = this.getMeta("passcodeHash", "");
      if (!envSecret && !storedHash) {
        return jsonRes({ error: "Workspace not initialized yet. Claim passcode first.", needsBootstrap: true }, 400);
      }
      const valid = envSecret ? await constantTimeEqual(passcode, envSecret) : await verifyPasscodeHash(passcode, storedHash);
      if (!valid) return jsonRes({ error: "Incorrect workspace passcode." }, 401);
      const sess = await issueSessionCookie("passcode", body.label || "Browser Session");
      return new Response(JSON.stringify({ ok: true, authenticated: true, expiresAtMs: sess.expiresAtMs, sessionToken: sess.token }), {
        status: 200,
        headers: { "Content-Type": "application/json; charset=utf-8", "Cache-Control": "no-store", "Set-Cookie": sess.cookieHeader },
      });
    }

    if (pathname === "/api/edge/auth/logout" && request.method === "POST") {
      const cookies = parseCookieHeader(request.headers.get("Cookie") || "");
      const tok = cookies[SESSION_COOKIE_NAME] || "";
      if (tok) {
        const ver = await verifySignedSessionToken(tok, this.getCookieSigningSecret());
        if (ver.ok) this.sql.exec("DELETE FROM sessions WHERE id = ?", ver.payload.sid);
      }
      return new Response(JSON.stringify({ ok: true, authenticated: false }), {
        status: 200,
        headers: {
          "Content-Type": "application/json; charset=utf-8",
          "Cache-Control": "no-store",
          "Set-Cookie": formatSessionCookieHeader("", { clear: true, isSecure: url.protocol === "https:" || url.hostname === "localhost" || url.hostname === "127.0.0.1" }),
        },
      });
    }

    if (pathname === "/api/edge/auth/passkey/login-options" && request.method === "POST") {
      const challenge = randomTokenBase64Url(32);
      const nowMs = Date.now();
      this.sql.exec("DELETE FROM auth_challenges WHERE expires_at_ms < ?", nowMs);
      this.sql.exec("INSERT INTO auth_challenges (challenge, kind, expires_at_ms, meta_json) VALUES (?, 'login', ?, '{}')", challenge, nowMs + 180_000);
      const creds = this.sql.exec("SELECT credential_id, transports_json FROM passkeys").toArray();
      return jsonRes({
        ok: true,
        challenge,
        rpId: url.hostname,
        allowCredentials: creds.map((c) => {
          let transports = [];
          try { transports = JSON.parse(c.transports_json || "[]"); } catch {}
          return { id: c.credential_id, type: "public-key", transports };
        }),
      });
    }

    if (pathname === "/api/edge/auth/passkey/login-verify" && request.method === "POST") {
      const body = await request.json().catch(() => ({}));
      const credentialId = String(body.id || body.rawId || "").trim();
      const challenge = String(body.challenge || "").trim();
      const chRows = this.sql.exec("SELECT * FROM auth_challenges WHERE challenge = ? AND kind = 'login' AND expires_at_ms >= ?", challenge, Date.now()).toArray();
      if (!chRows.length) return jsonRes({ error: "Expired or invalid passkey challenge." }, 400);
      this.sql.exec("DELETE FROM auth_challenges WHERE challenge = ?", challenge);
      const pkRows = this.sql.exec("SELECT * FROM passkeys WHERE credential_id = ?", credentialId).toArray();
      if (!pkRows.length) return jsonRes({ error: "Passkey credential not registered." }, 401);
      const pk = pkRows[0];
      const resp = body.response || {};
      const ver = await verifyPasskeyAssertionResponse({
        clientDataJSONB64U: resp.clientDataJSON,
        authenticatorDataB64U: resp.authenticatorData,
        signatureB64U: resp.signature,
        expectedChallenge: challenge,
        expectedOrigins: allowedOriginsList,
        expectedRpIds: [url.hostname, "localhost", "127.0.0.1"],
        publicKeySpki: pk.public_key_spki,
        algorithm: Number(pk.algorithm || -7),
        previousSignCount: Number(pk.sign_count || 0),
      });
      if (!ver.ok) return jsonRes({ error: ver.error || "Passkey assertion failed." }, 401);
      this.sql.exec("UPDATE passkeys SET sign_count = ? WHERE credential_id = ?", ver.signCount, credentialId);
      const sess = await issueSessionCookie("passkey", pk.label || "Passkey");
      return new Response(JSON.stringify({ ok: true, authenticated: true, method: "passkey", expiresAtMs: sess.expiresAtMs, sessionToken: sess.token }), {
        status: 200,
        headers: { "Content-Type": "application/json; charset=utf-8", "Cache-Control": "no-store", "Set-Cookie": sess.cookieHeader },
      });
    }

    // Webhook trigger endpoint (secret-authenticated per routine)
    const webhookMatch = pathname.match(/^\/api\/edge\/webhooks\/([a-zA-Z0-9_-]{4,48})$/);
    if (webhookMatch && request.method === "POST") {
      const rtnId = webhookMatch[1];
      const rows = this.sql.exec("SELECT webhook_secret FROM routines WHERE id = ?", rtnId).toArray();
      if (!rows.length) return jsonRes({ error: "Routine not found" }, 404);
      const authHdr = request.headers.get("Authorization") || "";
      const bearer = /^Bearer\s+(.+)$/i.test(authHdr) ? authHdr.replace(/^Bearer\s+/i, "").trim() : "";
      const provided = bearer || request.headers.get("X-Webhook-Secret") || url.searchParams.get("token") || "";
      if (!rows[0].webhook_secret || !(await constantTimeEqual(provided, rows[0].webhook_secret))) {
        return jsonRes({ error: "Invalid webhook secret" }, 401);
      }
      const triggered = await this.triggerRoutineById(rtnId, "webhook");
      return jsonRes({ ok: true, ...triggered }, 202);
    }

    // Internal cookie session check when outer fetch forwarded a cookie-only request
    const internalAuthMode = request.headers.get("X-Internal-Auth-Mode") || "";
    if (internalAuthMode === "cookie") {
      const cookies = parseCookieHeader(request.headers.get("Cookie") || "");
      const tok = cookies[SESSION_COOKIE_NAME] || "";
      const ver = await verifySignedSessionToken(tok, this.getCookieSigningSecret());
      if (!ver.ok) return jsonRes({ error: "Session expired or invalid" }, 401);
      const sRows = this.sql.exec("SELECT id FROM sessions WHERE id = ? AND expires_at_ms >= ?", ver.payload.sid, Date.now()).toArray();
      if (!sRows.length) return jsonRes({ error: "Session revoked or expired" }, 401);
      if (["POST", "PUT", "PATCH", "DELETE"].includes(request.method.toUpperCase())) {
        const originCheck = verifyCookieRequestOrigin(request.headers, allowedOriginsList);
        if (!originCheck.ok) return jsonRes({ error: `CSRF origin check failed (${originCheck.reason})` }, 403);
      }
    } else if (
      internalAuthMode === "push_action" &&
      !(request.method === "POST" && /^\/api\/(?:project|edge)\/jobs\/([a-zA-Z0-9_-]{4,64})\/resolve-tool$/.test(pathname))
    ) {
      return jsonRes({ error: "Unauthorized push action route" }, 401);
    }

    // Authenticated passkey enrollment & listing endpoints
    if (pathname === "/api/edge/auth/passkeys" && request.method === "GET") {
      const rows = this.sql.exec("SELECT credential_id, label, algorithm, created_at FROM passkeys ORDER BY created_at DESC").toArray();
      return jsonRes({ ok: true, passkeys: rows.map((r) => ({ id: r.credential_id, label: r.label, algorithm: Number(r.algorithm), createdAt: r.created_at })) });
    }

    if (pathname === "/api/edge/auth/passkey/register-options" && request.method === "POST") {
      const challenge = randomTokenBase64Url(32);
      const nowMs = Date.now();
      const userHandle = randomTokenBase64Url(16);
      this.sql.exec("DELETE FROM auth_challenges WHERE expires_at_ms < ?", nowMs);
      this.sql.exec("INSERT INTO auth_challenges (challenge, kind, expires_at_ms, meta_json) VALUES (?, 'register', ?, ?)", challenge, nowMs + 180_000, JSON.stringify({ userHandle }));
      const existing = this.sql.exec("SELECT credential_id FROM passkeys").toArray();
      return jsonRes({
        ok: true,
        challenge,
        rp: { id: url.hostname, name: "AI KB — SBI PO 2027" },
        user: { id: userHandle, name: "owner@ai-kb", displayName: "Study Owner" },
        pubKeyCredParams: [
          { type: "public-key", alg: -7 },
          { type: "public-key", alg: -257 },
        ],
        excludeCredentials: existing.map((c) => ({ id: c.credential_id, type: "public-key" })),
      });
    }

    if (pathname === "/api/edge/auth/passkey/register-verify" && request.method === "POST") {
      const body = await request.json().catch(() => ({}));
      const challenge = String(body.challenge || "").trim();
      const chRows = this.sql.exec("SELECT meta_json FROM auth_challenges WHERE challenge = ? AND kind = 'register' AND expires_at_ms >= ?", challenge, Date.now()).toArray();
      if (!chRows.length) return jsonRes({ error: "Expired or invalid registration challenge." }, 400);
      this.sql.exec("DELETE FROM auth_challenges WHERE challenge = ?", challenge);
      let userHandle = "owner";
      try { userHandle = JSON.parse(chRows[0].meta_json || "{}").userHandle || "owner"; } catch {}
      const resp = body.response || {};
      const ver = await verifyPasskeyRegistrationResponse({
        clientDataJSONB64U: resp.clientDataJSON,
        attestationObjectB64U: resp.attestationObject,
        expectedChallenge: challenge,
        expectedOrigins: allowedOriginsList,
        expectedRpIds: [url.hostname, "localhost", "127.0.0.1"],
      });
      if (!ver.ok) return jsonRes({ error: ver.error || "Passkey registration failed." }, 400);
      const label = String(body.label || "Passkey Device").trim().slice(0, 64) || "Passkey Device";
      const nowIso = new Date().toISOString();
      this.sql.exec(
        "INSERT INTO passkeys (credential_id, user_handle, label, public_key_spki, algorithm, sign_count, transports_json, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?)",
        ver.credentialId,
        userHandle,
        label,
        ver.publicKeySpki,
        ver.algorithm,
        ver.signCount,
        JSON.stringify(Array.isArray(resp.transports) ? resp.transports : []),
        nowIso
      );
      return jsonRes({ ok: true, passkey: { id: ver.credentialId, label, createdAt: nowIso } }, 201);
    }

    const pkDelMatch = pathname.match(/^\/api\/edge\/auth\/passkeys\/([a-zA-Z0-9_-]{6,180})$/);
    if (pkDelMatch && request.method === "DELETE") {
      this.sql.exec("DELETE FROM passkeys WHERE credential_id = ?", pkDelMatch[1]);
      return jsonRes({ ok: true, deleted: true });
    }

    // WebSocket upgrade route (ticket for browser clients; Bearer / active nodeId lease for Companion Nodes)
    if (pathname === "/api/edge/ws" && request.method === "GET") {
      if ((request.headers.get("Upgrade") || "").toLowerCase() !== "websocket") {
        return jsonRes({ error: "Expected WebSocket upgrade" }, 426);
      }
      const ticket = String(url.searchParams.get("ticket") || "").trim();
      const reqNodeId = String(url.searchParams.get("nodeId") || "").trim();
      const authHeader = String(request.headers.get("Authorization") || "").trim();
      const secret = String(this.env.WORKSPACE_AUTH_SECRET || "").trim();
      const bearerMatched = Boolean(secret && authHeader === `Bearer ${secret}`);
      let nodeAuthenticated = false;

      if (ticket) {
        const now = Date.now();
        this.sql.exec("DELETE FROM ws_tickets WHERE expires_at_ms < ?", now);
        const rows = this.sql
          .exec("SELECT ticket, expires_at_ms FROM ws_tickets WHERE ticket = ? AND expires_at_ms >= ?", ticket, now)
          .toArray();
        if (!rows.length) {
          return jsonRes({ error: "Invalid or expired WebSocket ticket" }, 401);
        }
        this.sql.exec("DELETE FROM ws_tickets WHERE ticket = ?", ticket);
        nodeAuthenticated = Boolean(reqNodeId);
      } else if (bearerMatched && reqNodeId) {
        nodeAuthenticated = true;
      } else if (reqNodeId) {
        const nodeStatus = this.getLocalNodeStatus();
        if (nodeStatus?.node?.nodeId === reqNodeId && nodeStatus?.lease?.valid) {
          nodeAuthenticated = true;
        }
      }
      if (!ticket && !nodeAuthenticated) {
        return jsonRes({ error: "Missing WebSocket ticket or Companion Node authorization" }, 401);
      }

      const pair = new WebSocketPair();
      const [client, server] = Object.values(pair);
      const clientId = String(url.searchParams.get("clientId") || reqNodeId || makeUid("ws"));
      if (typeof this.ctx.acceptWebSocket === "function") {
        this.ctx.acceptWebSocket(server);
        if (typeof server.serializeAttachment === "function") {
          server.serializeAttachment({
            clientId,
            ...(reqNodeId ? { nodeId: reqNodeId, nodeAuthenticated } : {}),
          });
        }
      } else {
        server.accept();
      }
      return new Response(null, { status: 101, webSocket: client });
    }

    if (pathname === "/api/edge/ws-ticket" && request.method === "POST") {
      const ticket = makeUid("wst");
      const expiresAtMs = Date.now() + 60_000;
      this.sql.exec("INSERT INTO ws_tickets (ticket, expires_at_ms) VALUES (?, ?)", ticket, expiresAtMs);
      return jsonRes({ ok: true, ticket, expiresAtMs });
    }

    if (pathname === "/api/edge/state" && request.method === "GET") {
      await this.loadWorkspaceVaultAsync();
      return jsonRes(this.getFullState());
    }

    if (pathname === "/api/edge/sync" && request.method === "POST") {
      const body = await request.json().catch(() => null);
      if (!body || typeof body !== "object") {
        return jsonRes({ error: "Invalid JSON payload" }, 400);
      }
      const curRev = this.getRevision();
      if (
        !body.force &&
        body.baseRevision !== undefined &&
        Number.isFinite(Number(body.baseRevision)) &&
        Number(body.baseRevision) < curRev
      ) {
        return jsonRes(
          { error: "Workspace has newer cloud state", serverRevision: curRev, state: this.getFullState() },
          409
        );
      }

      const nowIso = new Date().toISOString();
      if (typeof body.instructions === "string") this.setMeta("instructions", body.instructions.slice(0, 8000), nowIso);
      if (typeof body.projectMemory === "string") this.setMeta("projectMemory", body.projectMemory.slice(0, 6000), nowIso);
      if (Array.isArray(body.memoryEntries)) this.saveMemoryEntries(body.memoryEntries, nowIso);
      if (Array.isArray(body.standingRules)) this.saveStandingRules(body.standingRules, nowIso);
      if (Array.isArray(body.standingRuleAudit)) {
        this.setMeta("standingRuleAuditJson", JSON.stringify(normalizeStandingRuleAuditLog(body.standingRuleAudit)), nowIso);
      }
      if (typeof body.activeDomainPackId === "string" && body.activeDomainPackId.trim()) {
        const packsNow = this.getDomainPacksState().packs;
        const cleanId = body.activeDomainPackId.trim().toLowerCase();
        if (packsNow.some((p) => p.id === cleanId)) {
          this.setMeta("activeDomainPackId", cleanId, nowIso);
        }
      }
      if (Array.isArray(body.pinnedIds)) this.setMeta("pinnedIds", JSON.stringify(body.pinnedIds.slice(0, 40)), nowIso);
      if (body.roleRouting && typeof body.roleRouting === "object") this.setMeta("roleRouting", JSON.stringify(body.roleRouting), nowIso);
      if (typeof body.btwEphemeral === "boolean") this.setMeta("btwEphemeral", body.btwEphemeral ? "1" : "0", nowIso);
      if (typeof body.activeThreadId === "string") this.setMeta("activeThreadId", body.activeThreadId.slice(0, 80), nowIso);

      if (Array.isArray(body.customNotes)) {
        const cleanNotes = body.customNotes.slice(0, 40);
        this.setMeta("customNotes", JSON.stringify(cleanNotes), nowIso);
        const notesPut = callB2Vault(this.env, this.getTenantB2Key("workspace/notes.json"), {
          method: "PUT",
          body: JSON.stringify({ updatedAt: nowIso, notes: cleanNotes }),
          contentType: "application/json; charset=utf-8",
        }).catch(() => {});
        if (typeof this.ctx.waitUntil === "function") {
          this.ctx.waitUntil(notesPut);
        }
      }

      if (Array.isArray(body.threads)) {
        const incoming = body.threads.slice(0, 24);
        const keepIds = [];
        for (let idx = 0; idx < incoming.length; idx++) {
          const th = incoming[idx];
          if (!th || !th.id) continue;
          const id = String(th.id).slice(0, 80);
          keepIds.push(id);
          const role = resolveRoutineTargetRole(th.role, { defaultRole: "worker", allowSide: true });
          const status = String(th.status || "idle").slice(0, 24);
          const pinned = th.pinned ? 1 : 0;
          const updatedAt = String(th.updatedAt || nowIso).slice(0, 40);
          this.sql.exec(
            "INSERT INTO threads (id, role, status, pinned, sort_order, updated_at, data_json) VALUES (?, ?, ?, ?, ?, ?, ?) ON CONFLICT(id) DO UPDATE SET role=excluded.role, status=excluded.status, pinned=excluded.pinned, sort_order=excluded.sort_order, updated_at=excluded.updated_at, data_json=excluded.data_json",
            id,
            role,
            status,
            pinned,
            idx,
            updatedAt,
            JSON.stringify(th)
          );
        }
        if (body.replaceThreads === true) {
          const existingRows = this.sql.exec("SELECT id FROM threads").toArray();
          const keepSet = new Set(keepIds);
          for (const r of existingRows) {
            if (!keepSet.has(r.id)) {
              this.sql.exec("DELETE FROM threads WHERE id = ?", r.id);
            }
          }
        }
        // Durably index all synced threads in study_chats + FTS5 (even when replaceThreads trims the 24-slot sidebar)
        const archiveList = Array.isArray(body.studyChats) ? body.studyChats : [];
        this.syncThreadsToStudyChatIndex([...incoming, ...archiveList], nowIso);
      } else if (Array.isArray(body.studyChats) && body.studyChats.length) {
        this.syncThreadsToStudyChatIndex(body.studyChats, nowIso);
      }

      // Offload large artifacts (>10 KB) to Worker 2 B2+KV asynchronously
      if (Array.isArray(body.artifacts)) {
        for (const art of body.artifacts.slice(0, 20)) {
          if (!art?.id || typeof art.content !== "string") continue;
          if (enc.encode(art.content).byteLength >= ARTIFACT_OFFLOAD_THRESHOLD_BYTES) {
            const safeId = String(art.id).replace(/[^a-zA-Z0-9._-]/g, "_").slice(0, 64);
            const ext = art.type === "html" ? "html" : "md";
            const ct = ext === "html" ? "text/html; charset=utf-8" : "text/markdown; charset=utf-8";
            this.ctx.waitUntil?.(
              callB2Vault(this.env, this.getTenantB2Key(`workspace/artifacts/${safeId}.${ext}`), {
                method: "PUT",
                body: art.content,
                contentType: ct,
              }).catch(() => {})
            );
          }
        }
      }

      try {
        this.cavIndex.syncFromLiveState({
          threads: this.collectLiveThreadsForCav(),
          nowMs: Date.parse(nowIso) || Date.now(),
        });
      } catch {}
      const revision = this.bumpRevision(nowIso);
      this.broadcast({ type: "workspace_sync", revision, updatedAt: nowIso }, String(body.clientId || ""));
      return jsonRes({
        ok: true,
        revision,
        updatedAt: nowIso,
        studyChatStats: this.studyChats.getStats(),
        cavRoot: this.cavIndex.getMerkleState(),
      });
    }

    const pinMatch = pathname.match(/^\/api\/edge\/threads\/([a-zA-Z0-9_-]{2,80})\/pin$/);
    if (pinMatch && request.method === "POST") {
      const threadId = pinMatch[1];
      const body = await request.json().catch(() => ({}));
      const rows = this.sql.exec("SELECT pinned, data_json FROM threads WHERE id = ?", threadId).toArray();
      if (!rows.length) return jsonRes({ error: "Thread not found" }, 404);
      const nextPinned = typeof body.pinned === "boolean" ? (body.pinned ? 1 : 0) : (rows[0].pinned ? 0 : 1);
      const parsed = JSON.parse(rows[0].data_json);
      parsed.pinned = Boolean(nextPinned);
      const nowIso = new Date().toISOString();
      this.sql.exec(
        "UPDATE threads SET pinned = ?, updated_at = ?, data_json = ? WHERE id = ?",
        nextPinned,
        nowIso,
        JSON.stringify(parsed),
        threadId
      );
      this.studyChats.organizeChat(threadId, { pinned: Boolean(nextPinned) }, { nowIso });
      try {
        this.cavIndex.syncFromLiveState({
          threads: this.collectLiveThreadsForCav().filter((t) => t.id === threadId),
          nowMs: Date.parse(nowIso) || Date.now(),
        });
      } catch {}
      const revision = this.bumpRevision(nowIso);
      this.broadcast({ type: "thread_pinned", threadId, pinned: Boolean(nextPinned), revision });
      return jsonRes({ ok: true, threadId, pinned: Boolean(nextPinned), revision });
    }

    if (pathname === "/api/edge/chats" && request.method === "GET") {
      const subject = String(url.searchParams.get("subject") || "");
      const folder = String(url.searchParams.get("folder") || "");
      const archivedFilter = String(url.searchParams.get("archived") || "all");
      const pinnedOnly = url.searchParams.get("pinned") === "1" || url.searchParams.get("pinned") === "true";
      const limit = Number(url.searchParams.get("limit")) || 60;
      const offset = Number(url.searchParams.get("offset")) || 0;
      const listed = this.studyChats.listChats({ subject, folder, archivedFilter, pinnedOnly, limit, offset });
      return jsonRes({ ok: true, ...listed, stats: this.studyChats.getStats() });
    }

    if (pathname === "/api/edge/chats/organize" && request.method === "POST") {
      const body = await request.json().catch(() => null);
      const threadId = String(body?.threadId || "").trim();
      if (!threadId) return jsonRes({ error: "threadId is required" }, 400);
      const nowIso = new Date().toISOString();
      if (body?.thread && typeof body.thread === "object") {
        this.syncThreadsToStudyChatIndex([body.thread], nowIso);
      }
      const updated = this.studyChats.organizeChat(threadId, body || {}, { nowIso });
      if (!updated) return jsonRes({ error: "Study chat not found" }, 404);
      const revision = this.bumpRevision(nowIso);
      this.broadcast({ type: "study_chat_organized", threadId: updated.threadId, org: updated.org, title: updated.title, revision });
      return jsonRes({ ok: true, ...updated, revision, stats: this.studyChats.getStats() });
    }

    if (pathname === "/api/edge/chats/search" && request.method === "POST") {
      const body = await request.json().catch(() => ({}));
      const out = await this.searchStudyChatsWithPipeline({
        query: body?.query || "",
        subject: body?.subject || "",
        folder: body?.folder || "",
        archivedFilter: body?.archivedFilter || body?.archived || "all",
        pinnedOnly: Boolean(body?.pinnedOnly),
        topK: Number(body?.topK) || 16,
        rerank: Boolean(body?.rerank),
        snapshotVersion: body?.snapshotVersion !== undefined ? body.snapshotVersion : null,
        signal: request.signal,
      });
      return jsonRes({ ok: true, ...out });
    }

    if (pathname === "/api/edge/chats/embed" && request.method === "POST") {
      const body = await request.json().catch(() => ({}));
      const limit = Math.max(1, Math.min(24, Number(body?.limit) || 12));
      const out = await this.embedPendingStudyChatChunks({ limit, signal: request.signal });
      return jsonRes(out);
    }

    if (pathname === "/api/edge/index/mvcc" && request.method === "GET") {
      const sinceEpoch = Number(url.searchParams.get("sinceEpoch")) || 0;
      return jsonRes({
        ok: true,
        kb: this.getKbMvccStats(),
        studyChats: this.studyChats.getMvccStats(),
        studyChatStats: this.studyChats.getStats(),
        recentStudyChatDeltas: sinceEpoch > 0 ? this.studyChats.getDeltaLogSince(sinceEpoch, 24) : [],
      });
    }

    if (pathname === "/api/edge/index/mvcc/consolidate" && request.method === "POST") {
      const body = await request.json().catch(() => ({}));
      const pruneOldEpochs = body?.pruneOldEpochs !== false;
      const kbRes = this.consolidateKbDeltas({ pruneOldEpochs });
      const chatRes = this.studyChats.consolidateMvcc({ pruneOldEpochs });
      return jsonRes({
        ok: true,
        consolidated: { kb: kbRes, studyChats: chatRes },
        kb: this.getKbMvccStats(),
        studyChats: this.studyChats.getMvccStats(),
        studyChatStats: this.studyChats.getStats(),
      });
    }

    if (pathname === "/api/edge/index/mvcc/delta" && request.method === "POST") {
      const body = await request.json().catch(() => ({}));
      const idxPath = String(body?.idxPath || "").trim().replace(/^\/+/, "");
      if (!idxPath || !idxPath.startsWith("_ai_bundles/idx/")) {
        return jsonRes({ error: "idxPath starting with _ai_bundles/idx/ is required" }, 400);
      }
      const upserts = Array.isArray(body?.upserts) ? body.upserts : [];
      const deletes = Array.isArray(body?.deletes) ? body.deletes : [];
      if (!upserts.length && !deletes.length) {
        return jsonRes({ error: "upserts or deletes must be non-empty" }, 400);
      }
      const applied = this.applyKbShardDelta({
        idxPath,
        upserts,
        deletes,
        reason: String(body?.reason || "edge_delta").slice(0, 64),
      });
      return jsonRes({ ok: true, applied, kb: this.getKbMvccStats() });
    }

    if (pathname === "/api/edge/docs/history" && request.method === "GET") {
      const keyPath = String(url.searchParams.get("keyPath") || url.searchParams.get("docKey") || "").trim();
      const out = this.docHistory.listHistory(keyPath);
      return jsonRes(out);
    }

    if (pathname === "/api/edge/docs/commit" && request.method === "POST") {
      const body = await request.json().catch(() => ({}));
      const keyPath = String(body?.keyPath || body?.docKey || "").trim().replace(/^\/+/, "");
      if (!keyPath || keyPath.includes("..") || keyPath.length > 220) {
        return jsonRes({ error: "Valid keyPath is required" }, 400);
      }
      const out = this.docHistory.commitDoc({
        keyPath,
        content: String(body?.content ?? ""),
        source: String(body?.source || "api_doc_commit").slice(0, 64),
        reason: String(body?.reason || "").slice(0, 180),
        updateWorkspaceDocs: false,
      });
      const revision = this.bumpRevision();
      return jsonRes({ ok: true, revision, ...out });
    }

    if (pathname === "/api/edge/docs/diff" && request.method === "GET") {
      const keyPath = String(url.searchParams.get("keyPath") || url.searchParams.get("docKey") || "").trim();
      const fromVersion = url.searchParams.get("from") ?? url.searchParams.get("fromVersion") ?? "base";
      const toVersion = url.searchParams.get("to") ?? url.searchParams.get("toVersion") ?? "latest";
      const out = this.docHistory.diffVersions(keyPath, fromVersion, toVersion);
      return jsonRes(out, out.ok ? 200 : 404);
    }

    if (pathname === "/api/edge/analytics/sketch" && request.method === "GET") {
      const streamKey = String(url.searchParams.get("streamKey") || "global").trim().slice(0, 120) || "global";
      const parseOptNum = (v) => (v !== null && v !== undefined && String(v).trim() !== "" && Number.isFinite(Number(v)) ? Number(v) : null);
      const fromMs = parseOptNum(url.searchParams.get("fromMs"));
      const toMs = parseOptNum(url.searchParams.get("toMs"));
      const windowMs = parseOptNum(url.searchParams.get("windowMs"));
      const comparePrevMs = parseOptNum(url.searchParams.get("comparePrevMs"));
      const queryOut = this.aeroSketch.query({ streamKey, fromMs, toMs, windowMs, comparePrevMs });
      const qbatCorrelation = evaluateQbatSketchWindowCorrelation(queryOut.summary);
      const streams = this.aeroSketch.listStreams();
      return jsonRes({ ok: true, ...queryOut, qbatCorrelation, streams });
    }

    if (pathname === "/api/edge/analytics/sketch/record" && request.method === "POST") {
      const body = await request.json().catch(() => ({}));
      const streamKey = String(body?.streamKey || "global").trim().slice(0, 120) || "global";
      if (Array.isArray(body?.observations)) {
        const out = this.aeroSketch.recordBatch(body.observations.slice(0, 500), { streamKey });
        const revision = this.bumpRevision();
        return jsonRes({ ...out, revision });
      }
      const rawObs = body?.quotaToday
        ? buildObservationFromQuotaToday(body.quotaToday)
        : (body?.observation && typeof body.observation === "object" ? body.observation : body);
      const out = this.aeroSketch.record(rawObs, { streamKey });
      const revision = this.bumpRevision();
      return jsonRes({ ...out, revision });
    }

    if (pathname === "/api/edge/analytics/sketch/merge" && request.method === "POST") {
      const body = await request.json().catch(() => ({}));
      if (!body?.snapshot || typeof body.snapshot !== "object") {
        return jsonRes({ error: "snapshot object is required" }, 400);
      }
      const streamKey = String(body.streamKey || body.snapshot.streamKey || "global").trim().slice(0, 120) || "global";
      const out = this.aeroSketch.mergeSnapshot(body.snapshot, { streamKey });
      const revision = this.bumpRevision();
      return jsonRes({ ...out, revision });
    }

    if (pathname === "/api/edge/sync/merkle" && request.method === "GET") {
      return jsonRes(this.cavIndex.getMerkleState());
    }

    if (pathname === "/api/edge/sync/reconcile" && request.method === "POST") {
      const body = await request.json().catch(() => ({}));
      const wsId = String(body?.workspaceId || "default").trim() || "default";
      const out = this.cavIndex.syncFromLiveState(this.collectLiveCavInputs(wsId));
      if (out.changed > 0) this.bumpRevision();
      return jsonRes({ ...out, workspaceId: wsId, ...this.cavIndex.getMerkleState() });
    }

    if (pathname === "/api/edge/sync/delta" && request.method === "GET") {
      const sinceVersion = Math.max(0, Number(url.searchParams.get("sinceVersion") ?? url.searchParams.get("since") ?? 0) || 0);
      const rawNs = String(url.searchParams.get("namespaces") || "").trim();
      const namespaces = rawNs
        ? rawNs.split(",").map((s) => s.trim().toLowerCase()).filter(Boolean)
        : null;
      const limit = Math.max(1, Math.min(2000, Number(url.searchParams.get("limit")) || 500));
      const includeProofs = url.searchParams.get("includeProofs") === "1" || url.searchParams.get("includeProofs") === "true";
      return jsonRes(this.cavIndex.getDeltaSince(sinceVersion, { namespaces, limit, includeProofs }));
    }

    if (pathname === "/api/edge/sync/delta" && request.method === "POST") {
      const body = await request.json().catch(() => ({}));
      const current = this.cavIndex.getMerkleState();
      if (body?.baseRootHash && body.baseRootHash !== current.rootHash && !body.force) {
        const diff = body.remoteSummary
          ? diffCavMerkleSummaries(current, body.remoteSummary)
          : diffCavMerkleSummaries(current, { rootHash: body.baseRootHash });
        return jsonRes({
          ok: false,
          conflict: true,
          error: "CAV root hash mismatch with baseRootHash; resolve or pass force=true.",
          currentRoot: current.rootHash,
          baseRootHash: body.baseRootHash,
          diff,
        }, 409);
      }
      const entries = Array.isArray(body?.entries) ? body.entries : [];
      const out = this.cavIndex.applyRemoteDelta(entries, {
        verifyProofs: body?.verifyProofs !== false,
        expectedRemoteRoot: String(body?.expectedRemoteRoot || ""),
      });
      if (Array.isArray(out.rejected) && out.rejected.length > 0 && out.appliedCount === 0 && body?.verifyProofs !== false) {
        return jsonRes({ ...out, ok: false }, 400);
      }
      const revision = out.appliedCount > 0 ? this.bumpRevision() : this.getRevision();
      return jsonRes({ ...out, ok: out.rejected.length === 0, revision });
    }

    if (pathname === "/api/edge/sync/proof" && request.method === "GET") {
      const namespace = String(url.searchParams.get("namespace") || "threads").trim();
      const key = String(url.searchParams.get("key") || "").trim();
      if (!key) return jsonRes({ error: "key query parameter is required" }, 400);
      const proof = this.cavIndex.getProof(namespace, key);
      const verification = verifyCavMembershipProof(proof, proof.rootHash);
      return jsonRes({ ok: true, proof, verification });
    }

    if (pathname === "/api/edge/sync/verify" && request.method === "POST") {
      const body = await request.json().catch(() => ({}));
      if (body?.proof && typeof body.proof === "object") {
        const proofCheck = verifyCavMembershipProof(body.proof, body.expectedRootHash || body.proof.rootHash || "");
        return jsonRes({ ok: true, mode: "proof", ...proofCheck });
      }
      if (body?.remoteSummary && typeof body.remoteSummary === "object") {
        const diff = this.cavIndex.diffAgainstRemote(body.remoteSummary);
        return jsonRes({ ok: true, mode: "replica_diff", ...diff });
      }
      const wsId = String(body?.workspaceId || "default").trim() || "default";
      const report = this.cavIndex.verifyIntegrityAgainstLive(this.collectLiveCavInputs(wsId));
      return jsonRes({ ...report, mode: "live_tamper_check", workspaceId: wsId });
    }

    const chatItemMatch = pathname.match(/^\/api\/edge\/chats\/([a-zA-Z0-9_-]{2,80})$/);
    if (chatItemMatch && request.method === "GET") {
      const chat = this.studyChats.getChatById(chatItemMatch[1]);
      if (!chat) return jsonRes({ error: "Study chat not found" }, 404);
      return jsonRes({ ok: true, chat });
    }
    if (chatItemMatch && request.method === "DELETE") {
      const tid = chatItemMatch[1];
      const deleted = this.studyChats.deleteChat(tid);
      this.sql.exec("DELETE FROM threads WHERE id = ?", tid);
      try { this.cavIndex.removeEntry("threads", tid); } catch {}
      const revision = this.bumpRevision();
      this.broadcast({ type: "study_chat_deleted", threadId: tid, revision });
      return jsonRes({ ok: true, threadId: tid, deleted, revision, stats: this.studyChats.getStats() });
    }

    if (pathname === "/api/edge/notifications/read" && request.method === "POST") {
      const body = await request.json().catch(() => ({}));
      if (Array.isArray(body.ids) && body.ids.length) {
        for (const id of body.ids.slice(0, 50)) {
          this.sql.exec("UPDATE notifications SET read = 1 WHERE id = ?", String(id));
        }
      } else {
        this.sql.exec("UPDATE notifications SET read = 1");
      }
      return jsonRes({ ok: true });
    }

    if (pathname === "/api/edge/reminders" && request.method === "GET") {
      const rows = this.sql.exec("SELECT id, thread_id, message, fire_at_ms, status, created_at FROM reminders ORDER BY fire_at_ms ASC LIMIT 50").toArray();
      const reminders = rows.map((r) => ({
        id: r.id,
        threadId: r.thread_id,
        message: r.message,
        fireAtMs: Number(r.fire_at_ms) || 0,
        status: r.status,
        createdAt: r.created_at,
      }));
      return jsonRes({ ok: true, reminders });
    }

    if (pathname === "/api/edge/reminders" && request.method === "POST") {
      const body = await request.json().catch(() => ({}));
      const threadId = String(body.threadId || "thread-coordinator").slice(0, 80);
      const message = String(body.message || "Review thread milestone").trim().slice(0, 240);
      const delayMs = Number(body.delayMs || 0);
      const fireAtMs = Number.isFinite(Number(body.fireAtMs)) && Number(body.fireAtMs) > Date.now()
        ? Number(body.fireAtMs)
        : Date.now() + Math.max(5_000, Math.min(30 * 86_400_000, delayMs || 3_600_000));
      const id = makeUid("rem");
      const createdAt = new Date().toISOString();
      this.sql.exec(
        "INSERT INTO reminders (id, thread_id, message, fire_at_ms, status, created_at) VALUES (?, ?, ?, ?, 'pending', ?)",
        id,
        threadId,
        message,
        fireAtMs,
        createdAt
      );
      await this.scheduleNextAlarm();
      return jsonRes({ ok: true, reminder: { id, threadId, message, fireAtMs, status: "pending", createdAt } }, 201);
    }

    const remDelMatch = pathname.match(/^\/api\/edge\/reminders\/([a-zA-Z0-9_-]{4,64})$/);
    if (remDelMatch && request.method === "DELETE") {
      this.sql.exec("DELETE FROM reminders WHERE id = ?", remDelMatch[1]);
      await this.scheduleNextAlarm();
      return jsonRes({ ok: true, deleted: true });
    }

    if (pathname === "/api/edge/shares" && request.method === "POST") {
      const body = await request.json().catch(() => ({}));
      const threadId = String(body.threadId || "").trim();
      let threadObj = body.thread && typeof body.thread === "object" ? body.thread : null;
      if (!threadObj && threadId) {
        const rows = this.sql.exec("SELECT data_json FROM threads WHERE id = ?", threadId).toArray();
        if (rows.length) {
          try { threadObj = JSON.parse(rows[0].data_json); } catch {}
        }
      }
      if (!threadObj) {
        return jsonRes({ error: "Thread not found to share" }, 404);
      }

      const token = makeUid("sh").replace(/[^a-zA-Z0-9_-]/g, "");
      const rawNodes = Array.isArray(body.nodes)
        ? body.nodes
        : Array.isArray(threadObj.nodes)
        ? threadObj.nodes
        : [];
      const sanitizedNodes = rawNodes.slice(-40).map((n) => ({
        role: n.role === "user" ? "user" : "model",
        text: String(n.text || ""),
      }));
      const artifacts = Array.isArray(body.artifacts)
        ? body.artifacts.slice(0, 10)
        : sanitizedNodes.flatMap((n, idx) => (n.role === "model" ? parseArtifacts(n.text, `sh-${idx}`).artifacts : []));

      const snapshot = {
        schema: "ai-kb-share-v1",
        token,
        title: String(threadObj.title || "Shared Study Thread").slice(0, 120),
        role: threadObj.role === "coordinator" ? "coordinator" : "worker",
        updatedAt: threadObj.updatedAt || new Date().toISOString().slice(0, 10),
        sharedAt: new Date().toISOString(),
        nodes: sanitizedNodes,
        artifacts,
      };

      const vaultResp = await callB2Vault(this.env, `shares/${token}.json`, {
        method: "PUT",
        body: JSON.stringify(snapshot),
        contentType: "application/json; charset=utf-8",
      });
      if (!vaultResp || !vaultResp.ok) {
        return jsonRes({ error: "Unable to persist share snapshot to Worker 2 Vault" }, 502);
      }

      return jsonRes({
        ok: true,
        token,
        key: `shares/${token}.json`,
        sharePath: `/s/${token}`,
        shareUrl: `${url.origin}/s/${token}`,
      }, 201);
    }

    const shareDelMatch = pathname.match(/^\/api\/edge\/shares\/([a-zA-Z0-9_-]{8,64})$/);
    if (shareDelMatch && request.method === "DELETE") {
      const token = shareDelMatch[1];
      const vaultResp = await callB2Vault(this.env, `shares/${token}.json`, { method: "DELETE" });
      if (!vaultResp || (!vaultResp.ok && vaultResp.status !== 404)) {
        return jsonRes({ error: "Failed to delete share from Worker 2 Vault" }, 502);
      }
      return jsonRes({ ok: true, token, deleted: true });
    }

    if (pathname === "/api/edge/vault/snapshot" && request.method === "POST") {
      const snap = this.getFullState();
      const key = this.getTenantB2Key(`workspace/snapshots/${new Date().toISOString().slice(0, 10)}.json`);
      const vaultResp = await callB2Vault(this.env, key, {
        method: "PUT",
        body: JSON.stringify(snap),
        contentType: "application/json; charset=utf-8",
      });
      if (!vaultResp || !vaultResp.ok) {
        return jsonRes({ error: "Snapshot upload to Worker 2 Vault failed" }, 502);
      }
      return jsonRes({ ok: true, key, revision: snap.revision });
    }

    if (pathname === "/api/edge/vault/notes" && (request.method === "GET" || request.method === "POST")) {
      const notesKey = this.getTenantB2Key("workspace/notes.json");
      if (request.method === "GET") {
        const resp = await callB2Vault(this.env, notesKey, { method: "GET" });
        if (!resp || resp.status === 404) return jsonRes({ ok: true, notes: [] });
        if (!resp.ok) return jsonRes({ error: "Failed to read notes from Vault" }, 502);
        const data = await resp.json().catch(() => ({ notes: [] }));
        return jsonRes({ ok: true, notes: data.notes || [] });
      }
      const body = await request.json().catch(() => ({}));
      const notes = Array.isArray(body.notes) ? body.notes.slice(0, 60) : [];
      const nowIso = new Date().toISOString();
      this.setMeta("customNotes", JSON.stringify(notes), nowIso);
      const resp = await callB2Vault(this.env, notesKey, {
        method: "PUT",
        body: JSON.stringify({ updatedAt: nowIso, notes }),
        contentType: "application/json; charset=utf-8",
      });
      if (!resp || !resp.ok) return jsonRes({ error: "Failed to save notes to Vault" }, 502);
      return jsonRes({ ok: true, count: notes.length });
    }

    if (pathname === "/api/edge/vault/tracks" && (request.method === "GET" || request.method === "POST")) {
      const tracksKey = this.getTenantB2Key("workspace/tracks.json");
      if (request.method === "GET") {
        const resp = await callB2Vault(this.env, tracksKey, { method: "GET" });
        if (!resp || resp.status === 404) return jsonRes({ ok: true, tracks: [] });
        if (!resp.ok) return jsonRes({ error: "Failed to read tracks from Vault" }, 502);
        const data = await resp.json().catch(() => ({ tracks: [] }));
        return jsonRes({ ok: true, tracks: data.tracks || [] });
      }
      const body = await request.json().catch(() => ({}));
      const tags = Array.isArray(body.tracks) ? body.tracks.slice(0, 50) : [];
      await this.appendTracksToVault(tags, new Date().toISOString());
      return jsonRes({ ok: true, added: tags.length });
    }

    // Background jobs contract (/api/project/jobs & /api/edge/jobs)
    const isCreateJob = (pathname === "/api/project/jobs" || pathname === "/api/edge/jobs") && request.method === "POST";
    if (isCreateJob) {
      if (!collectGeminiKeys(this.env).length) {
        return jsonRes({ error: "GEMINI_API_KEY is not configured on Worker 1", code: "MISSING_API_KEY" }, 503);
      }
      const body = await request.json().catch(() => null);
      if (!body || typeof body !== "object") {
        return jsonRes({ error: "Invalid JSON body" }, 400);
      }
      const kind = body.kind === "synthesize" ? "synthesize" : "chat";
      const rawInputMsgs = Array.isArray(body.messages) ? body.messages : (Array.isArray(body.contents) ? body.contents : []);
      if (kind === "chat" && !rawInputMsgs.length) {
        return jsonRes({ error: "messages array is required" }, 400);
      }
      if (kind === "synthesize" && !String(body.promptText || "").trim()) {
        return jsonRes({ error: "promptText is required" }, 400);
      }

      const jobPack = this.getActiveDomainPack(request.headers.get("x-domain-pack-id") || body.domainPackId || "");
      const workspaceTokens = await this.resolveMergedWorkspaceTokens(request, jobPack);
      const enqueued = await this.enqueueOrStartWorkerJob({
        jobId: String(body.clientJobId || "").trim(),
        body,
        threadId: String(body.threadId || "").slice(0, 80),
        kind,
        triggerSource: "manual",
        domainPackId: jobPack.id,
        workspaceTokens,
        request,
      });
      return jsonRes({ ok: true, queued: Boolean(enqueued.queued), runId: enqueued.runId, ...enqueued.job }, 202);
    }

    if ((pathname === "/api/project/jobs" || pathname === "/api/edge/jobs") && request.method === "GET") {
      const rawIds = String(url.searchParams.get("ids") || "")
        .split(",")
        .map((s) => s.trim())
        .filter((s) => VALID_JOB_ID_RE.test(s))
        .slice(0, 24);
      const rows = this.sql.exec("SELECT * FROM jobs ORDER BY updated_at_ms DESC LIMIT 32").toArray();
      const filterSet = rawIds.length ? new Set(rawIds) : null;
      const jobs = rows
        .map((r) => this.serializeJobRow(r))
        .filter((j) => !filterSet || filterSet.has(j.jobId));
      return jsonRes({ ok: true, jobs });
    }

    const jobGetMatch = pathname.match(/^\/api\/(?:project|edge)\/jobs\/([a-zA-Z0-9_-]{4,64})$/);
    if (jobGetMatch && request.method === "GET") {
      const job = this.getJob(jobGetMatch[1]);
      if (!job) return jsonRes({ error: "Background job not found" }, 404);
      return jsonRes({ ok: true, ...job });
    }

    const jobCancelMatch = pathname.match(/^\/api\/(?:project|edge)\/jobs\/([a-zA-Z0-9_-]{4,64})\/cancel$/);
    if (jobCancelMatch && request.method === "POST") {
      const jobId = jobCancelMatch[1];
      const job = this.getJob(jobId);
      if (!job) return jsonRes({ error: "Background job not found" }, 404);
      if (job.status === "queued" || job.status === "running" || job.status === "waiting_approval" || job.status === "paused_resumable" || job.status === "paused_browser_takeover") {
        const nowMs = Date.now();
        this.sql.exec(
          "UPDATE jobs SET status = 'cancelled', pending_tool_json = '', paused_state_json = '', updated_at = ?, updated_at_ms = ? WHERE job_id = ?",
          new Date(nowMs).toISOString(),
          nowMs,
          jobId
        );
        const ctrl = this.activeJobControllers.get(jobId);
        if (ctrl) {
          try { ctrl.abort(new Error("Cancelled by user")); } catch {}
        }
        this.cancelDurableRun(`run-${jobId}`);
        this.broadcast({ type: "job_cancelled", jobId, threadId: job.threadId });
        await this.reapOrphanedRunsAndDrainQueue({ onBoot: false, launchDrained: true }).catch(() => {});
        await this.scheduleNextAlarm().catch(() => {});
      }
      return jsonRes({ ok: true, ...this.getJob(jobId) });
    }

    const jobResumeMatch = pathname.match(/^\/api\/(?:project|edge)\/jobs\/([a-zA-Z0-9_-]{4,64})\/resume$/);
    if (jobResumeMatch && request.method === "POST") {
      const body = await request.json().catch(() => ({}));
      const resumePack = this.getActiveDomainPack(request.headers.get("x-domain-pack-id") || body?.domainPackId || "");
      const mergedTokens = await this.resolveMergedWorkspaceTokens(request, resumePack);
      const out = await this.resumeWorkerJobById(jobResumeMatch[1], {
        overrides: body && typeof body === "object" ? body : {},
        workspaceTokens: mergedTokens,
      });
      if (!out.ok) return jsonRes({ error: out.error || "Unable to resume job" }, out.status || 400);
      return jsonRes({ ok: true, ...out.job });
    }

    const jobResolveToolMatch = pathname.match(/^\/api\/(?:project|edge)\/jobs\/([a-zA-Z0-9_-]{4,64})\/resolve-tool$/);
    if (jobResolveToolMatch && request.method === "POST") {
      const jobId = jobResolveToolMatch[1];
      const rows = this.sql.exec("SELECT * FROM jobs WHERE job_id = ?", jobId).toArray();
      if (!rows.length) return jsonRes({ error: "Background job not found" }, 404);
      const r = rows[0];
      if (r.status !== "waiting_approval" || !r.paused_state_json) {
        return jsonRes({ error: "Background job is not waiting for tool approval" }, 400);
      }
      let pausedState;
      try { pausedState = JSON.parse(r.paused_state_json); } catch { pausedState = null; }
      if (!pausedState) return jsonRes({ error: "Corrupted paused job state" }, 500);
      let pendingToolObj = null;
      try { pendingToolObj = r.pending_tool_json ? JSON.parse(r.pending_tool_json) : null; } catch {}

      const body = await request.json().catch(() => ({}));
      const expectedApprovalId = String(pendingToolObj?.approvalId || "").trim();
      const pushToken = String(request.headers.get("X-Push-Action-Token") || body.actionToken || "").trim();
      const pushAuthMode = String(request.headers.get("X-Internal-Auth-Mode") || "").trim();
      const isCredentialPause = Boolean(
        pendingToolObj?.kind === "credential_injection" ||
        pendingToolObj?.category === "credential_injection" ||
        pausedState.pendingCall?.name === "browser_request_credential_fill"
      );
      const requiresEndorsement = Boolean(pendingToolObj?.requiresEndorsement);
      const requiresDeclassification = Boolean(pendingToolObj?.requiresDeclassification);
      const requiresProgentReauth = Boolean(pendingToolObj?.progentReauth);
      const workspaceTaintNow = this.getWorkspaceTaintStatusSync("default");
      const requiresPasskey = Boolean(
        pendingToolObj?.requiresPasskey ||
        pendingToolObj?.hardBlocked ||
        pendingToolObj?.tainted ||
        requiresEndorsement ||
        requiresDeclassification ||
        requiresProgentReauth ||
        pendingToolObj?.paymentIntent ||
        isCredentialPause ||
        workspaceTaintNow?.workspaceTainted
      );
      const currentExternalStateEpoch = this.computeWorkerLiveExternalEpoch(pausedState);
      const pendingExternalStateEpoch = String(pendingToolObj?.externalStateEpoch || pendingToolObj?.previewReceipt?.externalStateEpoch || "");
      const authGate = await validateAndAuthorizeToolApprovalCore({
        jobId,
        runId: pausedState.runId || pendingToolObj?.runId || `run-${jobId}`,
        expectedApprovalId,
        body,
        pendingAction: pendingToolObj,
        pendingArgs: pausedState.pendingCall?.args || pendingToolObj?.args || {},
        pendingToolName: pausedState.pendingCall?.name || pendingToolObj?.toolName || "",
        pendingArgDigestSha256: String(pendingToolObj?.argDigestSha256 || ""),
        pendingPreviewReceipt: pendingToolObj?.previewReceipt || null,
        pendingExternalStateEpoch,
        currentExternalStateEpoch,
        isReadOnlyAction: Boolean(pendingToolObj?.isReadOnlyAction),
        requiresPasskey,
        passkeyCount: this.getPasskeyCount(),
        verifyPasskey: (assertion, expectedMeta) =>
          this.verifyActionApprovalPasskey(url, allowedOriginsList, assertion, expectedMeta),
        pushToken,
        pushAuthMode,
        verifyAndConsumePushActionToken: (tok, opts) => this.verifyAndConsumePushActionToken(tok, opts),
        verifySameOrigin: () => verifyCookieRequestOrigin(request.headers, allowedOriginsList),
        hasOriginOrReferer: Boolean(request.headers.get("origin") || request.headers.get("referer")),
      });
      if (!authGate.ok) {
        return jsonRes(authGate.body, authGate.status);
      }
      const effectiveResolvedArgs = (authGate.resolvedArgs && typeof authGate.resolvedArgs === "object")
        ? authGate.resolvedArgs
        : body.args;
      const nowMs = Date.now();
      const nowIso = new Date(nowMs).toISOString();
      this.sql.exec(
        "UPDATE jobs SET status = 'running', pending_tool_json = '', paused_state_json = '', updated_at = ?, updated_at_ms = ? WHERE job_id = ?",
        nowIso,
        nowMs,
        jobId
      );
      if (pausedState.threadId) {
        const tRows = this.sql.exec("SELECT data_json FROM threads WHERE id = ?", pausedState.threadId).toArray();
        if (tRows.length) {
          try {
            const th = JSON.parse(tRows[0].data_json);
            th.status = "running";
            th.bgJobStatus = "running";
            th.clarification = null;
            this.sql.exec("UPDATE threads SET status = 'running', updated_at = ?, data_json = ? WHERE id = ?", nowIso, JSON.stringify(th), pausedState.threadId);
          } catch {}
        }
      }
      this.broadcast({
        type: "approval_resolved",
        jobId,
        approvalId: expectedApprovalId || String(body.approvalId || ""),
        threadId: pausedState.threadId || "",
        approved: Boolean(body.approved),
        ...(authGate.selectedChoice?.id ? { selectedChoiceId: authGate.selectedChoice.id } : {}),
        status: "running",
      });

      const ctrl = new AbortController();
      this.activeJobControllers.set(jobId, ctrl);
      const resumeRunId = pausedState.runId || `run-${jobId}`;
      const approved = Boolean(body.approved);
      let ifcEndorsement = null;
      let ifcDeclassification = null;
      let nextWorkerIfc = normalizeRunIfcState(pausedState.ifcState || null);
      if (approved && (requiresEndorsement || requiresDeclassification)) {
        const targetTool = String(pausedState.pendingCall?.name || pendingToolObj?.toolName || pendingToolObj?.rawToolName || "");
        const refArtifacts = Array.isArray(pendingToolObj?.referencedArtifactIds) ? pendingToolObj.referencedArtifactIds : [];
        const refVars = Array.isArray(pendingToolObj?.varHandles) ? pendingToolObj.varHandles : [];
        const refDigests = Array.isArray(pendingToolObj?.varDigests) ? pendingToolObj.varDigests : [];
        const argDigest = String(authGate.committedPreviewReceipt?.argDigestSha256 || pendingToolObj?.argDigestSha256 || "").toLowerCase();
        const inputLbl = pendingToolObj?.ifcInputLabel || pendingToolObj?.ifcLabel || {};
        const sinkPol = pendingToolObj?.ifcSinkPolicy || {};
        if (requiresEndorsement) {
          ifcEndorsement = buildIfcEndorsementRecord({
            targetKind: refArtifacts.length ? "artifact" : refVars.length ? "capability_var" : "tool_scope",
            artifactId: refArtifacts[0] || "",
            varId: refVars[0] || "",
            sourceDigestSha256: refDigests[0] || "",
            fromIntegrity: inputLbl.integrity || "untrusted_raw",
            toIntegrity: sinkPol.requiredIntegrity || "endorsed_verified",
            toolName: targetTool,
            argDigestSha256: argDigest,
            authorizedBy: pushToken ? "push_hitl" : "passkey_hitl",
            approvalId: expectedApprovalId,
            jobId,
            runId: resumeRunId,
            reason: pendingToolObj?.endorsementReason || `Endorsed flow for ${targetTool}`,
          });
          nextWorkerIfc = addIfcEndorsementToState(nextWorkerIfc, ifcEndorsement);
          if (refArtifacts[0]) {
            try {
              this.updateRunArtifactIfcLabel(refArtifacts[0], {
                integrity: ifcEndorsement.toIntegrity,
                ifcMetaPatch: { endorsementId: ifcEndorsement.endorsementId },
              });
            } catch {}
          }
        }
        if (requiresDeclassification) {
          ifcDeclassification = buildIfcDeclassificationRecord({
            sourceArtifactId: refArtifacts[0] || "",
            sourceDigestSha256: refDigests[0] || "",
            fromConfidentiality: inputLbl.confidentiality || "private_workspace",
            toConfidentiality: sinkPol.maxConfidentiality || "external_connector",
            preservedIntegrity: inputLbl.integrity || "trusted_internal",
            toolName: targetTool,
            argDigestSha256: argDigest,
            scope: "flow_or_summary",
            authorizedBy: pushToken ? "push_hitl" : "passkey_hitl",
            approvalId: expectedApprovalId,
            jobId,
            runId: resumeRunId,
            reason: pendingToolObj?.declassificationReason || `Declassified flow for ${targetTool}`,
          });
          nextWorkerIfc = addIfcDeclassificationToState(nextWorkerIfc, ifcDeclassification);
        }
      }
      let widenedWorkerProgent = pausedState.progentPolicy || null;
      if (approved && requiresProgentReauth) {
        const targetTool = String(pausedState.pendingCall?.name || pendingToolObj?.toolName || pendingToolObj?.rawToolName || "");
        const targetArgs = (effectiveResolvedArgs && typeof effectiveResolvedArgs === "object" && !Array.isArray(effectiveResolvedArgs))
          ? effectiveResolvedArgs
          : (pausedState.pendingCall?.args || pendingToolObj?.args || {});
        const wRes = this.widenDurableRunProgentPolicyWithAuth(resumeRunId, {
          toolName: targetTool,
          args: targetArgs,
          violationKind: String(pendingToolObj?.progentViolation || ""),
          authorization: {
            approvalId: expectedApprovalId,
            authorizedBy: pushToken ? "push_hitl" : "passkey_hitl",
          },
          reason: `Passkey re-authorization for ${targetTool}`,
          argDigestSha256: String(authGate.committedPreviewReceipt?.argDigestSha256 || pendingToolObj?.argDigestSha256 || ""),
          round: Number(pausedState.round || 0),
        });
        if (wRes?.ok && wRes.policy) {
          widenedWorkerProgent = wRes.policy;
          pausedState.progentPolicy = wRes.policy;
        }
      }
      if (approved && (pendingToolObj?.libosArtifactPath || pendingToolObj?.requiresEndorsement)) {
        const targetEndorsePath = String(
          pendingToolObj?.libosArtifactPath ||
          pausedState.pendingCall?.args?.path ||
          (Array.isArray(pausedState.pendingCall?.args?.args) ? pausedState.pendingCall.args.args.find((a) => !String(a || "").startsWith("-")) : "") ||
          ""
        ).trim();
        if (targetEndorsePath) {
          this.endorseWorkspaceArtifactSync(targetEndorsePath, {
            endorsementId: expectedApprovalId || `hitl_${Date.now()}`,
            endorsedBy: pushToken ? "push_hitl" : "passkey_hitl",
          });
        }
      }
      if (this.getDurableRun(resumeRunId, { includeSteps: false })) {
        this.appendDurableRunStep(resumeRunId, {
          round: Number(pausedState.round || 0),
          kind: "approval",
          toolName: pausedState.pendingCall?.name || "approval",
          status: approved ? "done" : "denied",
          summary: authGate.choiceApplied
            ? `Choice "${authGate.selectedChoice?.label || authGate.selectedChoice?.id}" selected; resuming run`
            : (approved ? "Approved by user; resuming run" : "Denied by user; resuming run"),
        });
        this.updateDurableRun(resumeRunId, "running", { pausedSlice: "" });
      }
      const resumePromise = this.continueWorkerToolLoop({
        jobId,
        runId: resumeRunId,
        kind: pausedState.kind || "chat",
        threadId: pausedState.threadId || "",
        targetNodeId: pausedState.targetNodeId || "",
        primaryModel: pausedState.requestedPrimaryModel || pausedState.primaryModel || pausedState.model || DEFAULT_PRIMARY_TEXT_MODEL,
        fallbackModels: pausedState.fallbackModels || DEFAULT_FALLBACK_TEXT_MODELS,
        requestedLevel: pausedState.requestedLevel || "HIGH",
        workerOffset: pausedState.workerOffset || 0,
        systemInstruction: pausedState.systemInstruction || "",
        loopContents: { messages: pausedState.loopContents || [], threadRole: pausedState.threadRole || "worker" },
        compactionSummary: pausedState.compactionSummary || "",
        recapGraph: pausedState.recapGraph || null,
        focusState: pausedState.focusState || null,
        dtocState: pausedState.dtocState || null,
        contextIndex: pausedState.contextIndex || null,
        partialText: pausedState.partialText || r.text || "",
        toolCalls: pausedState.toolCalls || [],
        traceSteps: pausedState.traceSteps || [],
        addedSources: pausedState.addedSources || [],
        round: Number(pausedState.round || 0),
        maxRounds: clampMaxRunSteps(pausedState.maxRounds || DEFAULT_MAX_RUN_STEPS),
        sliceRounds: clampSliceRounds(pausedState.sliceRounds || DEFAULT_RUN_SLICE_ROUNDS),
        sandboxMode: pausedState.sandboxMode || "cloud_vm",
        isAutonomous: Boolean(pausedState.isAutonomous),
        signal: ctrl.signal,
        remainingCalls: pausedState.remainingCalls || [],
        pendingCall: pausedState.pendingCall,
        completedResponseParts: pausedState.completedResponseParts || [],
        forceDecision: {
          approved,
          approvalId: expectedApprovalId,
          ifcEndorsement,
          ifcDeclassification,
          progentAuthorized: Boolean(approved && requiresProgentReauth),
          progentPolicy: widenedWorkerProgent,
          racReanchor: Boolean(approved && body.racReanchor === true),
          credentialAuthorized: Boolean(isCredentialPause && approved),
          entryId: String(body.entryId || effectiveResolvedArgs?.entryId || pausedState.pendingCall?.args?.entryId || ""),
          args: effectiveResolvedArgs,
          confirmEditedArgs: Boolean(body.confirmEditedArgs === true),
          confirmStaleState: Boolean(body.confirmStaleState === true),
          choiceApplied: Boolean(authGate.choiceApplied),
          selectedChoice: authGate.selectedChoice || null,
          previewReceipt: authGate.committedPreviewReceipt || pendingToolObj?.previewReceipt || null,
          commitDigestSha256: authGate.committedDigestSha256 || String(body.commitDigestSha256 || pendingToolObj?.previewReceipt?.commitDigestSha256 || ""),
          sandboxResult: body.sandboxResult,
        },
        topicScope: pausedState.topicScope || "",
        filterEnabled: pausedState.filterEnabled !== false,
        enableTools: pausedState.enableTools !== false,
        allowedConnectors: pausedState.allowedConnectors || [],
        taintedReasons: pausedState.taintedReasons || [],
        capabilityVars: pausedState.capabilityVars || {},
        ifcState: nextWorkerIfc,
        progentPolicy: widenedWorkerProgent,
        citedSources: pausedState.citedSources || null,
        recentCallSignatures: Array.isArray(pausedState.recentCallSignatures) ? pausedState.recentCallSignatures : [],
        loopGuardState: pausedState.loopGuardState || null,
        sharedBudgetStats: pausedState.sharedBudgetStats || null,
        domainPackId: pausedState.domainPackId || "",
        workspaceTokens: await this.resolveMergedWorkspaceTokens(
          request,
          this.getActiveDomainPack(pausedState.domainPackId || "")
        ),
      }).catch((err) => {
        const errIso = new Date().toISOString();
        const msg = String(err?.message || "Tool resume failed").slice(0, 1200);
        this.sql.exec("UPDATE jobs SET status = 'error', error = ?, updated_at = ?, updated_at_ms = ? WHERE job_id = ?", msg, errIso, Date.now(), jobId);
        this.updateDurableRun(resumeRunId, "failed", { error: msg, pausedSlice: "" });
        this.broadcast({ type: "job_error", jobId, threadId: pausedState.threadId || "", error: msg });
      }).finally(async () => {
        this.activeJobControllers.delete(jobId);
        await this.reapOrphanedRunsAndDrainQueue({ onBoot: false, launchDrained: true }).catch(() => {});
      });

      if (typeof this.ctx.waitUntil === "function") {
        this.ctx.waitUntil(resumePromise);
      }
      return jsonRes({ ok: true, ...this.getJob(jobId) });
    }

    // Worker 1 MCP Connector Management Routes
    if (pathname === "/api/edge/mcp/connectors" && request.method === "GET") {
      return jsonRes({
        ok: true,
        runtime: "worker",
        connectors: this.listMcpConnectorsPublic(),
        routingConfig: this.getWorkerMcpRoutingConfig(),
        pool: this.getWorkerMcpPoolStatus(),
        asyncTasks: Array.from(this.activeMcpTasks.values()).reverse(),
      });
    }

    if (pathname === "/api/edge/mcp/connectors" && request.method === "POST") {
      const body = await request.json().catch(() => null);
      if (!body || typeof body !== "object") return jsonRes({ error: "Invalid JSON payload" }, 400);
      if (body.transport === "stdio") {
        return jsonRes({ error: "Local stdio connectors require the local Express server; Cloudflare Worker supports Streamable HTTP (HTTPS) and built-in Edge Vault connectors." }, 400);
      }
      const name = String(body.name || "").trim().slice(0, 80);
      if (!name) return jsonRes({ error: "Connector name is required." }, 400);
      const id = sanitizeMcpId(body.id, name);
      if (id === EDGE_BUILTIN_MCP_ID) return jsonRes({ error: "Reserved built-in connector ID." }, 400);

      const urlCheck = validateWorkerMcpUrl(body.endpoint || "", { allowLocalhost: this.env.ALLOW_LOCAL_MCP_TEST === "1" });
      if (!urlCheck.ok) return jsonRes({ error: urlCheck.error }, 400);

      const storedHeaders = body.headers && typeof body.headers === "object" ? { ...body.headers } : {};
      if (body.authToken && !storedHeaders.Authorization) {
        storedHeaders.Authorization = String(body.authToken).startsWith("Bearer ") ? String(body.authToken) : `Bearer ${body.authToken}`;
      }
      const roles = Array.isArray(body.enabledRoles) ? body.enabledRoles.filter((r) => r === "coordinator" || r === "worker") : ["coordinator", "worker"];
      const writePolicy = body.writePolicy === "deny" ? "deny" : "ask";
      const nowIso = new Date().toISOString();

      let tools = [];
      let resources = [];
      let protocolProfile = normalizeMcpProtocolProfile({}, { transport: "streamable_http" });
      let attestedDigest = "";
      let status = "connected";
      let lastError = "";
      try {
        const disc = await this.discoverWorkerMcpConnector({ id, transport: "streamable_http", endpoint: urlCheck.url, headers_json: JSON.stringify(storedHeaders) });
        tools = disc.tools;
        resources = disc.resources;
        protocolProfile = disc.protocolProfile || protocolProfile;
        attestedDigest = computeMcpManifestDigest(tools, resources, { extensions: protocolProfile.extensions });
      } catch (err) {
        status = "error";
        lastError = String(err?.message || "MCP discovery failed").slice(0, 240);
      }

      const sealedHeadersJson = await this.sealMcpHeadersRecord(storedHeaders);
      this.sql.exec(
        `INSERT INTO mcp_connectors (id, name, transport, endpoint, headers_json, enabled, enabled_roles_json, write_policy, status, last_error, last_synced_at, tools_json, resources_json, protocol_profile_json, attested_digest, drift_detected, updated_at)
         VALUES (?, ?, 'streamable_http', ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 0, ?)
         ON CONFLICT(id) DO UPDATE SET name=excluded.name, endpoint=excluded.endpoint, headers_json=excluded.headers_json, enabled=excluded.enabled, enabled_roles_json=excluded.enabled_roles_json, write_policy=excluded.write_policy, status=excluded.status, last_error=excluded.last_error, last_synced_at=excluded.last_synced_at, tools_json=excluded.tools_json, resources_json=excluded.resources_json, protocol_profile_json=excluded.protocol_profile_json, attested_digest=excluded.attested_digest, drift_detected=0, updated_at=excluded.updated_at`,
        id,
        name,
        urlCheck.url,
        sealedHeadersJson,
        body.enabled === false ? 0 : 1,
        JSON.stringify(roles.length ? roles : ["coordinator", "worker"]),
        writePolicy,
        status,
        lastError,
        nowIso,
        JSON.stringify(tools),
        JSON.stringify(resources),
        JSON.stringify(protocolProfile),
        attestedDigest,
        nowIso
      );
      const connector = this.listMcpConnectorsPublic().find((c) => c.id === id);
      return jsonRes({ ok: true, runtime: "worker", connector, discoveryError: lastError }, 201);
    }

    const mcpRefreshMatch = pathname.match(/^\/api\/edge\/mcp\/connectors\/([a-zA-Z0-9_-]{2,40})\/refresh$/);
    if (mcpRefreshMatch && request.method === "POST") {
      const row = this.getMcpConnectorRow(mcpRefreshMatch[1]);
      if (!row) return jsonRes({ error: "Connector not found" }, 404);
      const nowIso = new Date().toISOString();
      try {
        const disc = await this.discoverWorkerMcpConnector(row);
        const nextDigest = computeMcpManifestDigest(disc.tools, disc.resources, { extensions: disc.protocolProfile?.extensions });
        const prevDigest = String(row.attested_digest || "");
        const driftDetected = row.transport !== "builtin" && Boolean(prevDigest && prevDigest !== nextDigest);
        const nextProfile = enforceAttestedExtensionPolicy(disc.protocolProfile, {
          attested: Boolean(!driftDetected && (prevDigest || row.transport === "builtin")),
          driftDetected,
        });
        const nextErr = driftDetected
          ? "AttestMCP: manifest changed since prior attestation. Review and Trust Manifest before running tools."
          : "";
        this.sql.exec(
          "UPDATE mcp_connectors SET status = 'connected', last_error = ?, last_synced_at = ?, tools_json = ?, resources_json = ?, protocol_profile_json = ?, attested_digest = ?, drift_detected = ?, updated_at = ? WHERE id = ?",
          nextErr,
          nowIso,
          JSON.stringify(disc.tools),
          JSON.stringify(disc.resources),
          JSON.stringify(nextProfile),
          prevDigest || nextDigest,
          driftDetected ? 1 : 0,
          nowIso,
          row.id
        );
        return jsonRes({ ok: true, runtime: "worker", connector: this.listMcpConnectorsPublic().find((c) => c.id === row.id) });
      } catch (err) {
        const msg = String(err?.message || "Refresh failed").slice(0, 240);
        this.sql.exec("UPDATE mcp_connectors SET status = 'error', last_error = ?, updated_at = ? WHERE id = ?", msg, nowIso, row.id);
        return jsonRes({ error: msg }, 400);
      }
    }

    const mcpAttestMatch = pathname.match(/^\/api\/edge\/mcp\/connectors\/([a-zA-Z0-9_-]{2,40})\/attest$/);
    if (mcpAttestMatch && request.method === "POST") {
      const row = this.getMcpConnectorRow(mcpAttestMatch[1]);
      if (!row) return jsonRes({ error: "Connector not found" }, 404);
      let tools = [];
      let resources = [];
      try { tools = JSON.parse(row.tools_json || "[]"); } catch {}
      try { resources = JSON.parse(row.resources_json || "[]"); } catch {}
      const prof = this.parseWorkerRowProtocolProfile(row);
      const digest = computeMcpManifestDigest(tools, resources, { extensions: prof.extensions });
      const cleanProf = enforceAttestedExtensionPolicy(prof, { attested: true, driftDetected: false });
      this.sql.exec(
        "UPDATE mcp_connectors SET attested_digest = ?, drift_detected = 0, last_error = '', protocol_profile_json = ?, updated_at = ? WHERE id = ?",
        digest,
        JSON.stringify(cleanProf),
        new Date().toISOString(),
        row.id
      );
      return jsonRes({ ok: true, runtime: "worker", connector: this.listMcpConnectorsPublic().find((c) => c.id === row.id) });
    }

    const mcpExtPolicyMatch = pathname.match(/^\/api\/edge\/mcp\/connectors\/([a-zA-Z0-9_-]{2,40})\/extension-policy$/);
    if (mcpExtPolicyMatch && request.method === "POST") {
      const row = this.getMcpConnectorRow(mcpExtPolicyMatch[1]);
      if (!row) return jsonRes({ error: "Connector not found" }, 404);
      const body = await request.json().catch(() => ({}));
      const optIn = Boolean(body?.mcpAppsOptIn);
      const prof = this.parseWorkerRowProtocolProfile(row);
      if (optIn) {
        if (row.transport === "builtin") {
          return jsonRes({ error: "Built-in Edge connectors do not advertise external MCP Apps." }, 400);
        }
        if (!row.attested_digest || row.drift_detected) {
          return jsonRes({ error: "AttestMCP policy: trust manifest without drift before opting into MCP Apps." }, 400);
        }
        if (!prof.extensions.mcpAppsAdvertised) {
          return jsonRes({ error: "Connector did not advertise MCP Apps UI capability." }, 400);
        }
      }
      prof.extensions.mcpAppsOptIn = optIn;
      this.sql.exec(
        "UPDATE mcp_connectors SET protocol_profile_json = ?, updated_at = ? WHERE id = ?",
        JSON.stringify(prof),
        new Date().toISOString(),
        row.id
      );
      return jsonRes({ ok: true, runtime: "worker", connector: this.listMcpConnectorsPublic().find((c) => c.id === row.id) });
    }

    if (pathname === "/api/edge/mcp/tasks" && request.method === "GET") {
      const srvFilter = String(url.searchParams.get("serverId") || "").trim();
      let list = Array.from(this.activeMcpTasks.values()).reverse();
      if (srvFilter) list = list.filter((t) => t.connectorId === sanitizeMcpId(srvFilter));
      return jsonRes({ ok: true, runtime: "worker", tasks: list });
    }

    const mcpTaskCancelMatch = pathname.match(/^\/api\/edge\/mcp\/tasks\/([a-zA-Z0-9._:-]{3,96})\/cancel$/);
    if (mcpTaskCancelMatch && request.method === "POST") {
      const taskId = mcpTaskCancelMatch[1];
      if (!isValidMcpTaskId(taskId)) return jsonRes({ error: "Invalid MCP task ID" }, 400);
      const holder = this.mcpTaskControllers.get(taskId);
      if (holder?.controller) {
        holder.controller.abort();
        this.mcpTaskControllers.delete(taskId);
      }
      const existing = this.activeMcpTasks.get(taskId);
      if (!existing) return jsonRes({ error: "Async MCP task not found" }, 404);
      const updated = normalizeMcpTaskRecord({
        ...existing,
        status: "cancelled",
        statusMessage: "Cancelled by user",
        updatedAt: new Date().toISOString(),
      });
      this.activeMcpTasks.set(taskId, updated);
      const row = this.getMcpConnectorRow(existing.connectorId);
      if (row && row.transport === "streamable_http") {
        await this.callWorkerMcpHttp(
          row,
          { jsonrpc: "2.0", id: 5, method: "tasks/cancel", params: { taskId } },
          { protocolVersion: MCP_PROTOCOL_LATEST }
        ).catch(() => {});
      }
      return jsonRes({ ok: true, runtime: "worker", task: updated });
    }

    const mcpToggleMatch = pathname.match(/^\/api\/edge\/mcp\/connectors\/([a-zA-Z0-9_-]{2,40})\/toggle$/);
    if (mcpToggleMatch && request.method === "POST") {
      const row = this.getMcpConnectorRow(mcpToggleMatch[1]);
      if (!row) return jsonRes({ error: "Connector not found" }, 404);
      const body = await request.json().catch(() => ({}));
      const enabled = typeof body.enabled === "boolean" ? (body.enabled ? 1 : 0) : row.enabled;
      const roles = Array.isArray(body.enabledRoles) ? JSON.stringify(body.enabledRoles.filter((r) => r === "coordinator" || r === "worker")) : row.enabled_roles_json;
      const writePolicy = body.writePolicy === "deny" || body.writePolicy === "ask" ? body.writePolicy : row.write_policy;
      this.sql.exec(
        "UPDATE mcp_connectors SET enabled = ?, enabled_roles_json = ?, write_policy = ?, updated_at = ? WHERE id = ?",
        enabled,
        roles,
        writePolicy,
        new Date().toISOString(),
        row.id
      );
      return jsonRes({ ok: true, runtime: "worker", connector: this.listMcpConnectorsPublic().find((c) => c.id === row.id) });
    }

    const mcpDelMatch = pathname.match(/^\/api\/edge\/mcp\/connectors\/([a-zA-Z0-9_-]{2,40})$/);
    if (mcpDelMatch && request.method === "DELETE") {
      const cleanId = sanitizeMcpId(mcpDelMatch[1]);
      if (cleanId === EDGE_BUILTIN_MCP_ID) return jsonRes({ error: "Built-in Edge connector cannot be deleted." }, 400);
      this.mcpHttpSessions.delete(cleanId);
      try { this.sql.exec("DELETE FROM mcp_tool_vectors WHERE server_id = ?", cleanId); } catch {}
      this.sql.exec("DELETE FROM mcp_connectors WHERE id = ?", cleanId);
      return jsonRes({ ok: true, deleted: true });
    }

    if (pathname === "/api/edge/mcp/resources/read" && request.method === "POST") {
      const body = await request.json().catch(() => ({}));
      try {
        const resData = await this.readWorkerMcpResource(body.serverId, body.uri);
        return jsonRes({ ok: true, runtime: "worker", ...resData });
      } catch (err) {
        return jsonRes({ error: String(err?.message || "Failed to read MCP resource") }, 400);
      }
    }

    if (pathname === "/api/edge/mcp/tools/execute" && request.method === "POST") {
      const body = await request.json().catch(() => ({}));
      const serverId = String(body?.serverId || "").trim();
      const toolName = String(body?.toolName || "").trim();
      const rawArgs = body?.args && typeof body.args === "object" && !Array.isArray(body.args) ? body.args : {};
      if (!serverId || !toolName) {
        return jsonRes({ error: "serverId and toolName are required." }, 400);
      }
      const row = this.getMcpConnectorRow(serverId);
      if (!row) return jsonRes({ error: `Connector "${serverId}" not found.` }, 404);
      if (!row.enabled) return jsonRes({ error: `Connector "${row.name}" is disabled.` }, 403);

      const pub = this.listMcpConnectorsPublic().find((c) => c.id === row.id);
      const audit = pub?.securityAudit || (pub ? auditMcpConnectorSecurity(pub, [pub]) : null);
      if (row.drift_detected || audit?.driftDetected) {
        return jsonRes({ error: `AttestMCP manifest drift detected on "${row.name}". Re-attest before running tools.` }, 403);
      }
      if (audit?.quarantinedTools?.includes(toolName)) {
        return jsonRes({ error: `MCPInspect quarantined tool "${toolName}" due to security findings.` }, 403);
      }
      const toolMeta = (pub?.tools || []).find((t) => t.name === toolName) || { name: toolName };
      if (classifyMcpToolAccess(toolMeta) === "write" && row.write_policy === "deny") {
        return jsonRes({ error: `Tool "${toolName}" is blocked by connector read-only policy.` }, 403);
      }

      let cleanArgs = rawArgs;
      if (toolMeta?.inputSchema) {
        const checked = validateEditedToolArgs(toolMeta.inputSchema, cleanArgs);
        if (!checked.ok) {
          return jsonRes({ error: checked.error || "Invalid tool arguments." }, 400);
        }
        cleanArgs = checked.args;
      }
      const dlp = inspectOutboundPayloadDlp(`mcp__${row.id}__${toolName}`, cleanArgs);
      if (dlp.blocked) {
        return jsonRes({ error: dlp.blockReason, dlpBlocked: true }, 403);
      }
      const racSessionId = String(body?.sessionId || "").trim().slice(0, 80);
      const racRunId = String(body?.runId || "").trim().slice(0, 80);
      const racReanchor = Boolean(body?.racReanchor === true);
      const racKey = racSessionId || (racRunId ? `run:${racRunId}` : "");
      let activeRacState = null;
      if (racKey) {
        if (!this.mcpRacSessionStates.has(racKey) && racRunId) {
          const existingRun = this.getDurableRun(racRunId, { includeSteps: false });
          if (existingRun?.racState) {
            this.mcpRacSessionStates.set(racKey, normalizeRacState(existingRun.racState, { runId: racRunId, sessionId: racSessionId }));
          }
        }
        activeRacState = this.mcpRacSessionStates.get(racKey) || createInitialRacState({
          sessionId: racSessionId,
          runId: racRunId,
          workspaceId: "default",
        });
        if (racReanchor) {
          activeRacState = reanchorRacLineage(activeRacState, {
            approvalId: `edge_mcp_reanchor_${Date.now()}`,
            authorizedBy: "edge_api_reanchor",
          });
        }
        const qualified = `mcp__${row.id}__${toolName}`;
        const racAccess = classifyMcpToolAccess(toolMeta);
        const racVerdict = evaluateRacStepAuthorization(activeRacState, {
          toolName: qualified,
          rawToolName: toolName,
          args: cleanArgs,
          connectorId: row.id,
          accessLevel: racAccess,
          builtIn: row.transport === "builtin",
          transport: row.transport || "",
          sessionId: racSessionId,
          runId: racRunId,
          workspaceId: "default",
          racReanchor,
        });
        if (!racVerdict.allowed) {
          const nextBlocked = commitRacStepOutcome(activeRacState, {
            toolName: qualified,
            rawToolName: toolName,
            args: cleanArgs,
            connectorId: row.id,
            accessLevel: racAccess,
            builtIn: row.transport === "builtin",
            transport: row.transport || "",
            ok: false,
            blocked: true,
            violationKind: racVerdict.violationKind,
            reason: racVerdict.reason,
          });
          this.mcpRacSessionStates.set(racKey, nextBlocked);
          return jsonRes({
            error: racVerdict.reason,
            racBlocked: true,
            racViolationKind: racVerdict.violationKind,
            racRuleId: racVerdict.ruleId,
          }, 403);
        }
      }
      try {
        const result = await this.executeWorkerMcpTool(row, toolName, cleanArgs);
        if (racKey && activeRacState) {
          const qualified = `mcp__${row.id}__${toolName}`;
          const racAccess = classifyMcpToolAccess(toolMeta);
          const committed = commitRacStepOutcome(activeRacState, {
            toolName: qualified,
            rawToolName: toolName,
            args: cleanArgs,
            connectorId: row.id,
            accessLevel: racAccess,
            builtIn: row.transport === "builtin",
            transport: row.transport || "",
            ok: !result?.isError,
          });
          this.mcpRacSessionStates.set(racKey, committed);
        }
        return jsonRes({ ok: true, runtime: "worker", result });
      } catch (err) {
        return jsonRes({ error: String(err?.message || "MCP tool execution failed") }, 400);
      }
    }

    if (pathname === "/api/edge/mcp/ecosystem" && request.method === "GET") {
      const query = String(url.searchParams.get("query") || "").trim().slice(0, 400);
      const role = String(url.searchParams.get("role") || "worker").trim();
      const ctx = await this.getWorkerMcpRoutingContextAsync({ query, role, forceSemantic: true });
      const report = analyzeMcpEcosystem({
        connectors: this.listMcpConnectorsPublic(),
        routingConfig: this.getWorkerMcpRoutingConfig(),
        query,
        role,
        queryVector: ctx.queryVector,
        toolVectors: ctx.toolVectors,
        transitionEdges: this.getWorkerMcpTransitionEdges(role === "coordinator" ? "coordinator" : role === "worker" ? "worker" : ""),
        poolStatus: this.getWorkerMcpPoolStatus(),
      });
      return jsonRes({ ok: true, runtime: "worker", report });
    }

    if (pathname === "/api/edge/mcp/routing-config" && request.method === "POST") {
      const body = await request.json().catch(() => ({}));
      const routingConfig = this.setWorkerMcpRoutingConfig(body);
      const ctx = await this.getWorkerMcpRoutingContextAsync({ query: "", role: "worker", forceSemantic: routingConfig.mode !== "static_all" });
      const report = analyzeMcpEcosystem({
        connectors: this.listMcpConnectorsPublic(),
        routingConfig,
        query: "",
        role: "worker",
        queryVector: ctx.queryVector,
        toolVectors: ctx.toolVectors,
        transitionEdges: this.getWorkerMcpTransitionEdges(),
        poolStatus: this.getWorkerMcpPoolStatus(),
      });
      return jsonRes({ ok: true, runtime: "worker", routingConfig, report });
    }

    if (pathname === "/api/edge/mcp/routing/simulate" && request.method === "POST") {
      const body = await request.json().catch(() => ({}));
      const query = String(body?.query || "").trim().slice(0, 400);
      const role = String(body?.role || "worker").trim();
      const routingConfig = this.getWorkerMcpRoutingConfig();
      const ctx = await this.getWorkerMcpRoutingContextAsync({ query, role, forceSemantic: true });
      const trace = retrieveMcpToolsForIntent({
        connectors: this.listMcpConnectorsPublic(),
        query,
        role,
        routingConfig,
        queryVector: ctx.queryVector,
        toolVectors: ctx.toolVectors,
        transitionEdges: ctx.transitionEdges,
        includeDiscoveryMetaTool: routingConfig.discoverMetaTool !== false,
      });
      return jsonRes({ ok: true, runtime: "worker", trace });
    }

    if (pathname === "/api/edge/mcp/pool" && request.method === "GET") {
      const serverId = String(url.searchParams.get("serverId") || "").trim();
      return jsonRes({ ok: true, runtime: "worker", pool: this.getWorkerMcpPoolStatus(serverId) });
    }

    const mcpReconnectMatch = pathname.match(/^\/api\/edge\/mcp\/connectors\/([a-zA-Z0-9_-]{2,40})\/reconnect$/);
    if (mcpReconnectMatch && request.method === "POST") {
      try {
        const pool = await this.reconnectWorkerMcpPool(mcpReconnectMatch[1]);
        return jsonRes({ ok: true, runtime: "worker", pool });
      } catch (err) {
        return jsonRes({ error: String(err?.message || "Failed to reconnect MCP connector") }, 404);
      }
    }

    if (pathname === "/api/edge/mcp/pool/reset" && request.method === "POST") {
      const pool = await this.reconnectWorkerMcpPool("");
      return jsonRes({ ok: true, runtime: "worker", pool });
    }

    // Standing Rules & Hard-Block Routes
    if (pathname === "/api/edge/standing-rules" && request.method === "GET") {
      return jsonRes({ ok: true, runtime: "worker", ...this.getStandingRulesSnapshot() });
    }

    if (pathname === "/api/edge/standing-rules" && request.method === "POST") {
      const body = await request.json().catch(() => ({}));
      const out = this.upsertStandingRule(body, body?.meta || {});
      if (!out.ok) {
        return jsonRes(out, out.hardBlocked ? 403 : 400);
      }
      return jsonRes(out, 201);
    }

    const standingRuleIdMatch = pathname.match(/^\/api\/edge\/standing-rules\/([a-zA-Z0-9_-]{3,48})$/);
    if (standingRuleIdMatch && request.method === "PUT") {
      const body = await request.json().catch(() => ({}));
      const out = this.toggleStandingRule(standingRuleIdMatch[1], body);
      if (!out.ok) {
        return jsonRes(out, out.status || 400);
      }
      return jsonRes(out);
    }
    if (standingRuleIdMatch && request.method === "DELETE") {
      const out = this.deleteStandingRule(standingRuleIdMatch[1]);
      if (!out.ok) {
        return jsonRes(out, out.status || 404);
      }
      return jsonRes(out);
    }

    if (pathname === "/api/edge/standing-rules/evaluate" && request.method === "POST") {
      const body = await request.json().catch(() => ({}));
      const evaluation = this.evaluateStandingRuleForTool({
        toolName: String(body?.toolName || ""),
        args: body?.args && typeof body.args === "object" ? body.args : {},
        connectorId: String(body?.connectorId || ""),
        workspaceSlot: String(body?.workspaceSlot || ""),
        taintedReasons: Array.isArray(body?.taintedReasons) ? body.taintedReasons : [],
        meta: body?.meta && typeof body.meta === "object" ? body.meta : {},
      });
      return jsonRes({ ok: true, evaluation });
    }

    // Duet Unified Rolling Quota Summary
    if (pathname === "/api/edge/quota" && request.method === "GET") {
      const quota = this.getQuotaSummary();
      return jsonRes({
        ok: true,
        quota,
        quotaPressure: computeQuotaPressureSnapshot({ quotaSummary: quota }),
        pilotRouting: this.pilotRouter?.getTelemetry?.() || null,
        cscrRouting: this.cscrRouter?.getTelemetry?.() || null,
        planCache: this.planCache?.getTelemetry?.() || null,
        sleepCompute: this.sleepCompute?.getStats?.() || null,
      });
    }

    // Duet Autonomous Routines & Templates
    if (pathname === "/api/edge/routines" && request.method === "GET") {
      return jsonRes({ ok: true, routines: this.listRoutines(), templates: ROUTINE_TEMPLATES });
    }

    if (pathname === "/api/edge/routines" && request.method === "POST") {
      const body = await request.json().catch(() => null);
      if (!body || typeof body !== "object" || !String(body.goalPrompt || "").trim()) {
        return jsonRes({ error: "goalPrompt is required" }, 400);
      }
      const saved = this.upsertRoutineRecord(body);
      await this.scheduleNextAlarm();
      return jsonRes({ ok: true, routine: saved }, 201);
    }

    const rtnIdMatch = pathname.match(/^\/api\/edge\/routines\/([a-zA-Z0-9_-]{3,48})$/);
    if (rtnIdMatch && request.method === "PUT") {
      const body = await request.json().catch(() => ({}));
      const existing = this.listRoutines().find((r) => r.id === rtnIdMatch[1]);
      if (!existing) {
        return jsonRes({ error: "Routine not found" }, 404);
      }
      const saved = this.upsertRoutineRecord({ ...existing, ...body, id: rtnIdMatch[1] });
      await this.scheduleNextAlarm();
      return jsonRes({ ok: true, routine: saved });
    }
    if (rtnIdMatch && request.method === "DELETE") {
      this.sql.exec("DELETE FROM routines WHERE id = ?", rtnIdMatch[1]);
      await this.scheduleNextAlarm();
      return jsonRes({ ok: true, deleted: true });
    }

    const rtnRunsMatch = pathname.match(/^\/api\/edge\/routines\/([a-zA-Z0-9_-]{3,48})\/runs$/);
    if (rtnRunsMatch && request.method === "GET") {
      const id = rtnRunsMatch[1];
      const existing = this.listRoutines().find((r) => r.id === id);
      if (!existing) return jsonRes({ error: "Routine not found" }, 404);
      const limit = Math.max(1, Math.min(100, Number(url.searchParams.get("limit")) || 40));
      return jsonRes({ ok: true, routineId: id, runs: this.listRoutineRuns(id, limit) });
    }

    const rtnSingleRunMatch = pathname.match(/^\/api\/edge\/routines\/([a-zA-Z0-9_-]{3,48})\/runs\/([a-zA-Z0-9_-]{4,80})$/);
    if (rtnSingleRunMatch && request.method === "GET") {
      const [, id, runId] = rtnSingleRunMatch;
      const run = this.getRoutineRunEntry(id, runId);
      if (!run) return jsonRes({ error: "Routine run not found" }, 404);
      return jsonRes({ ok: true, run });
    }

    const rtnRunMatch = pathname.match(/^\/api\/edge\/routines\/([a-zA-Z0-9_-]{3,48})\/run$/);
    if (rtnRunMatch && request.method === "POST") {
      if (!collectGeminiKeys(this.env).length) {
        return jsonRes({ error: "GEMINI_API_KEY is not configured on Worker 1", code: "MISSING_API_KEY" }, 503);
      }
      const body = await request.json().catch(() => ({}));
      const out = await this.triggerRoutineById(rtnRunMatch[1], "manual", {
        overrideQuota: Boolean(body.overrideQuota),
      });
      if (!out) return jsonRes({ error: "Routine not found" }, 404);
      await this.scheduleNextAlarm();
      if (out.quotaExceeded) {
        return jsonRes(
          { error: "Rolling 5h/24h quota limit reached; routine paused. Pass overrideQuota: true to force run.", ...out },
          429
        );
      }
      return jsonRes({ ok: true, ...out }, 202);
    }

    // Unified Cross-Session Knowledge Graph & Proactivity Triage Endpoints
    if (pathname === "/api/edge/knowledge-graph" && request.method === "GET") {
      const sourceKind = String(url.searchParams.get("sourceKind") || "all").trim();
      const taintStatus = String(url.searchParams.get("taintStatus") || "all").trim();
      const query = String(url.searchParams.get("q") || url.searchParams.get("query") || "").trim();
      const limit = Math.max(1, Math.min(120, Number(url.searchParams.get("limit")) || 50));
      const startMs = Number(url.searchParams.get("startMs")) || 0;
      const endMs = Number(url.searchParams.get("endMs")) || 0;
      const asOfMs = Number(url.searchParams.get("asOfMs")) || 0;
      const recencyDays = Number(url.searchParams.get("recencyDays")) || 0;
      const dateFrom = String(url.searchParams.get("dateFrom") || "").trim();
      const dateTo = String(url.searchParams.get("dateTo") || "").trim();
      const snap = this.kgStore.listGraphSnapshot({
        sourceKind,
        taintStatus,
        query,
        limit,
        startMs,
        endMs,
        asOfMs,
        recencyDays,
        dateFrom,
        dateTo,
      });
      return jsonRes({ ok: true, ...snap });
    }

    if (pathname === "/api/edge/knowledge-graph/query" && request.method === "POST") {
      const body = await request.json().catch(() => ({}));
      const out = this.kgStore.queryRelevantGraphContext({
        query: String(body?.query || body?.q || ""),
        topicScope: String(body?.topicScope || ""),
        sourceKind: String(body?.sourceKind || "all"),
        limitEntities: Math.max(1, Math.min(50, Number(body?.limitEntities) || 10)),
        limitEpisodes: Math.max(1, Math.min(50, Number(body?.limitEpisodes) || 10)),
        startMs: body?.startMs,
        endMs: body?.endMs,
        asOfMs: body?.asOfMs,
        dateFrom: body?.dateFrom,
        dateTo: body?.dateTo,
        recencyDays: body?.recencyDays,
        timeRange: body?.timeRange,
        useGraphIndex: body?.useGraphIndex,
      });
      return jsonRes({ ok: true, ...out });
    }

    if (pathname === "/api/edge/knowledge-graph/compare" && request.method === "POST") {
      const body = await request.json().catch(() => ({}));
      const out = this.kgStore.compareGraphTimeWindows({
        baselineWindow: body?.baselineWindow || {},
        targetWindow: body?.targetWindow || {},
        query: String(body?.query || ""),
        topicScope: String(body?.topicScope || ""),
        sourceKind: String(body?.sourceKind || "all"),
        entityTypes: Array.isArray(body?.entityTypes) ? body.entityTypes : null,
        limit: Math.max(1, Math.min(30, Number(body?.limit) || 10)),
      });
      return jsonRes({ ok: true, ...out });
    }

    if (pathname === "/api/edge/knowledge-graph/timeline" && request.method === "POST") {
      const body = await request.json().catch(() => ({}));
      const out = await this.kgStore.queryEpisodicTimeline({
        query: String(body?.query || ""),
        topicScope: String(body?.topicScope || ""),
        entityKey: String(body?.entityKey || ""),
        sourceKind: String(body?.sourceKind || "all"),
        startMs: body?.startMs,
        endMs: body?.endMs,
        asOfMs: body?.asOfMs,
        dateFrom: body?.dateFrom,
        dateTo: body?.dateTo,
        recencyDays: body?.recencyDays,
        timeRange: body?.timeRange,
        maxHops: Math.max(1, Math.min(6, Number(body?.maxHops) || 4)),
        limitEpisodes: Math.max(1, Math.min(25, Number(body?.limitEpisodes) || 12)),
        direction: String(body?.direction || "both"),
        includeQuarantined: Boolean(body?.includeQuarantined),
      });
      return jsonRes({ ok: true, ...out });
    }

    if (pathname === "/api/edge/knowledge-graph/facts" && request.method === "GET") {
      const episodeId = String(url.searchParams.get("episodeId") || "").trim();
      const limit = Math.max(1, Math.min(100, Number(url.searchParams.get("limit")) || 50));
      const includeQuarantined = url.searchParams.get("includeQuarantined") === "1";
      const out = this.kgStore.getEpisodeFactsAndLinks({ episodeId, includeQuarantined, limit });
      if (!out.ok) return jsonRes(out, out.quarantined ? 403 : 404);
      return jsonRes(out);
    }

    if (pathname === "/api/edge/knowledge-graph/history" && request.method === "GET") {
      const entityKey = String(url.searchParams.get("entityKey") || "").trim();
      const edgeId = String(url.searchParams.get("edgeId") || "").trim();
      const limit = Math.max(1, Math.min(100, Number(url.searchParams.get("limit")) || 30));
      const hist = this.kgStore.getEntityHistory({ entityKey, edgeId, limit });
      return jsonRes({ ok: true, ...hist });
    }

    if (pathname === "/api/edge/knowledge-graph/resolve" && request.method === "POST") {
      const body = await request.json().catch(() => ({}));
      const action = body?.action === "discard" ? "discard" : "approve";
      const out = this.kgStore.resolveQuarantinedEpisode({
        episodeId: String(body?.episodeId || ""),
        action,
        endorsedBy: String(body?.endorsedBy || "passkey_hitl"),
        endorsementId: String(body?.endorsementId || ""),
      });
      if (!out.ok) return jsonRes(out, out.tampered ? 409 : 404);
      if (action === "approve" && out.summary) {
        const nextMem = this.kgStore.projectMemorySummary({
          existingMemory: this.getMeta("projectMemory", ""),
        });
        const nowIso = new Date().toISOString();
        this.setMeta("projectMemory", nextMem, nowIso);
        this.bumpRevision(nowIso);
      }
      try {
        this.cavIndex.syncFromLiveState({
          kgEpisodes: this.collectLiveEpisodesForCav(200),
          workspaceId: "default",
          workspaceTaint: this.getWorkspaceTaintStatusSync("default"),
        });
      } catch {}
      this.broadcast({ type: "proactive_updated" });
      return jsonRes({ ...out, stats: this.kgStore.listGraphSnapshot({ limit: 1 }).stats });
    }

    if (pathname === "/api/edge/knowledge-graph/consolidate" && request.method === "POST") {
      const body = await request.json().catch(() => ({}));
      const nowMs = Number(body?.nowMs) > 0 ? Number(body.nowMs) : Date.now();
      const nowIso = new Date(nowMs).toISOString();
      try {
        const digestRaw = this.getMeta("scheduleDigestJson", "");
        if (digestRaw) {
          const upDoc = extractGraphUpdatesFromWorkspaceDoc({
            keyPath: "workspace/schedule_digest.json",
            content: digestRaw,
            nowMs,
          });
          this.kgStore.upsertGraphUpdates({ ...upDoc, nowMs });
        }
        const sleepRes = this.runMemorySleepConsolidation({
          nowMs,
          ...(Number(body?.maxActiveEpisodes) > 0 ? { maxActiveEpisodes: Number(body.maxActiveEpisodes) } : {}),
          ...(body?.minUtility !== undefined ? { minUtility: Number(body.minUtility) } : {}),
          ...(body?.minNoveltyThreshold !== undefined ? { minNoveltyThreshold: Number(body.minNoveltyThreshold) } : {}),
        });
        const rememIndexed = this.kgStore.indexEpisodicGistsAndFacts({ nowMs });
        this.bumpRevision(nowIso);
        this.broadcast({ type: "proactive_updated" });
        return jsonRes({
          ok: true,
          projectMemoryLength: Number(sleepRes.projectMemoryLength || 0),
          sleepMaintenance: sleepRes,
          rememIndexed,
          ...this.kgStore.listGraphSnapshot({ limit: 25 }),
        });
      } catch (err) {
        return jsonRes({ error: String(err?.message || "Knowledge graph consolidation failed") }, 500);
      }
    }

    if (pathname === "/api/edge/proactive/telemetry" && request.method === "POST") {
      const body = await request.json().catch(() => ({}));
      const nowMs = Date.now();
      const saved = this.saveStudyTelemetrySnapshot(body?.studyState || body, nowMs);
      let evaluation = null;
      if (body?.evaluateNow === true) {
        const evOut = await this.evaluateWorkerProactiveCuesAsync({
          focusState: String(body?.focusState || saved.focusStateHint || "idle"),
          recordDecision: body?.recordDecision !== false,
        });
        evaluation = evOut.evaluation;
      }
      return jsonRes({
        ok: true,
        syncedAtMs: saved.syncedAtMs,
        telemetrySummary: {
          syncedAtMs: saved.syncedAtMs,
          dueCards: saved.dueCards,
          mistakesCount: saved.mistakes.length,
          mocksCount: saved.mocks.length,
          prelimsDays: saved.prelimsDays,
        },
        ...(evaluation ? { evaluation } : {}),
      });
    }

    if (pathname === "/api/edge/proactive/intentions" && request.method === "POST") {
      const raw = await request.json().catch(() => ({}));
      const nowIso = new Date().toISOString();
      const item = normalizeProspectiveIntention(raw);
      const existing = this.getProspectiveIntentions().filter((x) => x.id !== item.id);
      const intentions = this.saveProspectiveIntentions([item, ...existing], nowIso);
      this.bumpRevision(nowIso);
      this.broadcast({ type: "proactive_updated" });
      return jsonRes({ ok: true, intention: item, intentions }, 201);
    }

    const proactiveIntDelMatch = pathname.match(/^\/api\/edge\/proactive\/intentions\/([a-zA-Z0-9_-]{3,64})$/);
    if (proactiveIntDelMatch && request.method === "DELETE") {
      const id = proactiveIntDelMatch[1];
      const nowIso = new Date().toISOString();
      const intentions = this.saveProspectiveIntentions(this.getProspectiveIntentions().filter((x) => x.id !== id), nowIso);
      this.bumpRevision(nowIso);
      this.broadcast({ type: "proactive_updated" });
      return jsonRes({ ok: true, deleted: true, intentions });
    }

    if (pathname === "/api/edge/proactive/feedback" && request.method === "POST") {
      const body = await request.json().catch(() => ({}));
      const nowMs = Date.now();
      const nowIso = new Date(nowMs).toISOString();
      let nextCal = this.getProactiveCalibration();
      if (typeof body?.dndEnabled === "boolean") nextCal.dndEnabled = body.dndEnabled;
      if (body?.posture) nextCal.posture = String(body.posture);
      if (body?.outcome) {
        nextCal = recordInterventionFeedback(nextCal, body.outcome, nowMs);
      }
      const calibration = this.saveProactiveCalibration(nextCal, nowIso);
      if (body?.auditEntry && typeof body.auditEntry === "object") {
        this.appendProactiveAudit(body.auditEntry, nowIso);
      }
      this.bumpRevision(nowIso);
      this.broadcast({ type: "proactive_updated" });
      return jsonRes({ ok: true, calibration, auditLog: this.getProactiveAuditLog() });
    }

    if (pathname === "/api/edge/proactive/replay" && request.method === "POST") {
      const body = await request.json().catch(() => ({}));
      const intention = body?.intention || this.getProspectiveIntentions().find((x) => x.id === body?.intentionId);
      if (!intention) return jsonRes({ error: "Intention not found" }, 404);
      const studyState = await this.buildWorkerStudyStateAsync({ overrideStudyState: body?.studyState || null });
      const replay = runHistoricalReplayCheck(intention, studyState);
      return jsonRes({ ok: true, replay });
    }

    if (pathname === "/api/edge/proactive/evaluate" && request.method === "POST") {
      const body = await request.json().catch(() => ({}));
      if (body?.studyState && typeof body.studyState === "object" && Object.keys(body.studyState).length > 0) {
        this.saveStudyTelemetrySnapshot(body.studyState, Date.now());
      }
      const out = await this.evaluateWorkerProactiveCuesAsync({
        overrideStudyState: body?.useServerState === true ? null : body?.studyState || null,
        focusState: String(body?.focusState || ""),
        recordDecision: body?.recordDecision !== false,
      });
      return jsonRes({
        ok: true,
        evaluation: out.evaluation,
        calibration: out.calibration,
        auditLog: out.auditLog,
        usedServerStudyState: !(body?.studyState && Object.keys(body.studyState).length > 0),
      });
    }

    if (pathname === "/api/edge/proactive/prewarm" && request.method === "GET") {
      return jsonRes({ ok: true, prewarm: this.getPrewarmStatus() });
    }

    if (pathname === "/api/edge/proactive/prewarm" && request.method === "POST") {
      const body = await request.json().catch(() => ({}));
      const out = await this.runWorkerIdlePrewarmPassAsync({
        force: body?.force === true,
        reason: String(body?.reason || "api_prewarm").slice(0, 48),
        nowMs: Number.isFinite(Number(body?.nowMs)) ? Number(body.nowMs) : Date.now(),
      });
      return jsonRes({
        ...out,
        prewarm: this.getPrewarmStatus(),
      });
    }

    if (pathname === "/api/edge/sleep-compute" && request.method === "GET") {
      const snap = this.sleepCompute?.getSnapshot?.() || { consolidatedState: null, inferences: [], followupDrafts: [] };
      return jsonRes({
        ok: true,
        stats: this.sleepCompute?.getStats?.() || null,
        consolidatedState: snap.consolidatedState,
        inferences: snap.inferences,
        followupDrafts: snap.followupDrafts,
      });
    }

    if (pathname === "/api/edge/sleep-compute/run" && request.method === "POST") {
      const body = await request.json().catch(() => ({}));
      const triggerKind = body?.triggerKind === "webhook_burst" || body?.triggerKind === "idle_gap"
        ? body.triggerKind
        : "manual";
      const out = await this.runWorkerSleepComputePassAsync({
        triggerKind,
        force: body?.force === true,
        ignoreIdleGapCheck: body?.ignoreIdleGapCheck === true || triggerKind === "manual",
        threadId: String(body?.threadId || "").slice(0, 80),
        topicScope: String(body?.topicScope || "").slice(0, 120),
        recentMessages: Array.isArray(body?.recentMessages) ? body.recentMessages : null,
        ingestedEvents: Array.isArray(body?.ingestedEvents) ? body.ingestedEvents : null,
        nowMs: Number.isFinite(Number(body?.nowMs)) ? Number(body.nowMs) : Date.now(),
      });
      const snap = this.sleepCompute?.getSnapshot?.() || { consolidatedState: null, inferences: [], followupDrafts: [] };
      return jsonRes({
        ...out,
        stats: this.sleepCompute?.getStats?.() || null,
        consolidatedState: snap.consolidatedState,
        inferences: snap.inferences,
        followupDrafts: snap.followupDrafts,
      });
    }

    if (pathname === "/api/edge/sleep-compute" && request.method === "DELETE") {
      this.sleepCompute?.clear?.();
      return jsonRes({
        ok: true,
        cleared: true,
        stats: this.sleepCompute?.getStats?.() || null,
      });
    }

    if (pathname === "/api/edge/ingest/status" && request.method === "GET") {
      const telemetry = this.getStudyTelemetrySnapshot();
      return jsonRes({
        ok: true,
        cursors: this.listIngestionCursors(),
        webhookSources: this.listWebhookSources(),
        recentEvents: this.listRecentIngestedEvents({ limit: 25 }),
        wakeGateStats: this.getWakeGateStats(),
        telemetrySummary: {
          syncedAtMs: telemetry.syncedAtMs,
          dueCards: telemetry.dueCards,
          mistakesCount: telemetry.mistakes.length,
          mocksCount: telemetry.mocks.length,
        },
        pushConfigured: {
          gmailPubSub: Boolean(String(this.env?.GMAIL_PUBSUB_TOPIC || "").trim()),
          calendarWatch: /^https:\/\//i.test(String(this.lastPublicOrigin || this.getMeta("lastPublicOrigin", "") || "").trim()),
        },
      });
    }

    if (pathname === "/api/edge/ingest/sync" && request.method === "POST") {
      const body = await request.json().catch(() => ({}));
      const out = await this.runWorkerEventIngestionPassAsync({
        force: true,
        targetSlot: String(body?.slot || "").trim().toLowerCase(),
        providers: Array.isArray(body?.providers) ? body.providers : null,
        evaluateCues: body?.evaluateCues !== false,
      });
      return jsonRes({
        ...out,
        cursors: this.listIngestionCursors(),
        recentEvents: this.listRecentIngestedEvents({ limit: 25 }),
      });
    }

    if ((pathname === "/api/edge/ingest/sources" || pathname === "/api/edge/proactive/ingest/sources") && request.method === "GET") {
      return jsonRes({ ok: true, sources: this.listWebhookSources() });
    }

    if ((pathname === "/api/edge/ingest/sources" || pathname === "/api/edge/proactive/ingest/sources") && request.method === "POST") {
      const body = await request.json().catch(() => ({}));
      if (!String(body?.label || body?.name || "").trim()) {
        return jsonRes({ error: "Webhook source label is required." }, 400);
      }
      const nowMs = Date.now();
      const norm = normalizeWebhookSourceRecord(body, { nowMs });
      const existingRows = this.sql.exec("SELECT id, secret_hash FROM webhook_sources WHERE id = ?", norm.id).toArray();
      const existing = existingRows[0] || null;
      const plainSecret = existing ? "" : `whsec_${randomTokenBase64Url(24)}`;
      const secretHash = existing ? existing.secret_hash : await this.sha256Hex(plainSecret);
      this.sql.exec(
        `INSERT INTO webhook_sources (
          id, label, subject, topic_tags_json, default_priority, target_routine_id,
          auto_triage, secret_hash, enabled, last_event_at_ms, event_count, created_at, updated_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
        ON CONFLICT(id) DO UPDATE SET
          label=excluded.label, subject=excluded.subject, topic_tags_json=excluded.topic_tags_json,
          default_priority=excluded.default_priority, target_routine_id=excluded.target_routine_id,
          auto_triage=excluded.auto_triage, enabled=excluded.enabled, updated_at=excluded.updated_at`,
        norm.id,
        norm.label,
        norm.subject,
        JSON.stringify(norm.topicTags),
        norm.defaultPriority,
        norm.targetRoutineId,
        norm.autoTriage ? 1 : 0,
        secretHash,
        norm.enabled ? 1 : 0,
        norm.lastEventAtMs,
        norm.eventCount,
        norm.createdAt,
        norm.updatedAt
      );
      const saved = this.listWebhookSources().find((s) => s.id === norm.id);
      this.broadcast({ type: "ingestion_updated" });
      return jsonRes(
        {
          ok: true,
          source: saved,
          webhookPath: `/api/edge/ingest/webhooks/${encodeURIComponent(norm.id)}`,
          ...(plainSecret ? { webhookSecret: plainSecret } : {}),
        },
        existing ? 200 : 201
      );
    }

    const ingestSrcMatch = pathname.match(/^\/api\/edge\/(?:proactive\/)?ingest\/sources\/([a-zA-Z0-9_-]{3,48})$/);
    if (ingestSrcMatch && request.method === "PUT") {
      const id = ingestSrcMatch[1];
      const rows = this.sql.exec("SELECT * FROM webhook_sources WHERE id = ?", id).toArray();
      if (!rows.length) return jsonRes({ error: "Webhook source not found" }, 404);
      const existing = rows[0];
      const body = await request.json().catch(() => ({}));
      let existingTags = [];
      try { existingTags = JSON.parse(existing.topic_tags_json || "[]"); } catch {}
      const norm = normalizeWebhookSourceRecord(
        {
          id,
          label: body?.label ?? existing.label,
          subject: body?.subject ?? existing.subject,
          topicTags: body?.topicTags ?? existingTags,
          defaultPriority: body?.defaultPriority ?? existing.default_priority,
          targetRoutineId: body?.targetRoutineId ?? existing.target_routine_id,
          autoTriage: body?.autoTriage ?? Boolean(existing.auto_triage),
          enabled: body?.enabled ?? Boolean(existing.enabled),
          createdAt: existing.created_at,
        },
        { nowMs: Date.now() }
      );
      this.sql.exec(
        "UPDATE webhook_sources SET label=?, subject=?, topic_tags_json=?, default_priority=?, target_routine_id=?, auto_triage=?, enabled=?, updated_at=? WHERE id=?",
        norm.label,
        norm.subject,
        JSON.stringify(norm.topicTags),
        norm.defaultPriority,
        norm.targetRoutineId,
        norm.autoTriage ? 1 : 0,
        norm.enabled ? 1 : 0,
        norm.updatedAt,
        id
      );
      const saved = this.listWebhookSources().find((s) => s.id === id);
      this.broadcast({ type: "ingestion_updated" });
      return jsonRes({ ok: true, source: saved });
    }
    if (ingestSrcMatch && request.method === "DELETE") {
      const id = ingestSrcMatch[1];
      this.sql.exec("DELETE FROM webhook_sources WHERE id = ?", id);
      this.broadcast({ type: "ingestion_updated" });
      return jsonRes({ ok: true, deleted: true, sources: this.listWebhookSources() });
    }

    const ingestWebhookMatch = pathname.match(/^\/api\/edge\/(?:proactive\/)?ingest\/(?:webhooks|webhook)\/([a-zA-Z0-9_-]{3,48})$/);
    if (ingestWebhookMatch && request.method === "POST") {
      const sourceId = ingestWebhookMatch[1];
      const rows = this.sql.exec("SELECT * FROM webhook_sources WHERE id = ?", sourceId).toArray();
      if (!rows.length) return jsonRes({ error: "Webhook source not found" }, 404);
      const row = rows[0];
      if (!row.enabled) return jsonRes({ error: "Webhook source is paused" }, 409);
      const authHdr = request.headers.get("Authorization") || "";
      const bearer = /^Bearer\s+(.+)$/i.test(authHdr) ? authHdr.replace(/^Bearer\s+/i, "").trim() : "";
      const provided = bearer || request.headers.get("X-Webhook-Secret") || url.searchParams.get("token") || "";
      if (!provided || !row.secret_hash || !(await constantTimeEqual(await this.sha256Hex(provided), row.secret_hash))) {
        return jsonRes({ error: "Invalid webhook secret" }, 401);
      }
      let topicTags = [];
      try { topicTags = JSON.parse(row.topic_tags_json || "[]"); } catch {}
      const sourceObj = normalizeWebhookSourceRecord({
        id: row.id,
        label: row.label,
        subject: row.subject,
        topicTags,
        defaultPriority: row.default_priority,
        targetRoutineId: row.target_routine_id,
        autoTriage: Boolean(row.auto_triage),
        enabled: Boolean(row.enabled),
      });
      const nowMs = Date.now();
      const body = await request.json().catch(() => ({}));
      const event = normalizeWebhookPayloadToEvent({
        source: sourceObj,
        body: body && typeof body === "object" ? body : {},
        nowMs,
      });
      const out = await this.ingestCanonicalEventAsync(event, {
        targetRoutineId: sourceObj.targetRoutineId,
        autoTriage: sourceObj.autoTriage,
      });
      if (!out.duplicate) {
        this.sql.exec(
          "UPDATE webhook_sources SET last_event_at_ms = ?, event_count = event_count + 1, updated_at = ? WHERE id = ?",
          nowMs,
          new Date(nowMs).toISOString(),
          sourceObj.id
        );
      }
      return jsonRes(
        {
          ok: true,
          duplicate: Boolean(out.duplicate),
          eventId: out.event.id,
          decision: out.decision,
          triageTier: out.tier1Verdict?.triageTier || "",
          wakeGated: Boolean(out.tier1Verdict?.wakeGated),
          gateReason: out.wakeGate?.gateReason || "",
          tier1Verdict: out.tier1Verdict,
          diffStatus: out.diffStatus,
          outboxId: out.outboxItem?.id || "",
          routineJobId: out.routineRun?.jobId || "",
        },
        out.duplicate ? 200 : 202
      );
    }

    if (pathname === "/api/edge/ingest/push/gmail" && request.method === "POST") {
      const expectedToken = String(this.env?.GMAIL_PUSH_VERIFICATION_TOKEN || this.env?.WORKSPACE_AUTH_SECRET || "").trim();
      if (!expectedToken) {
        return jsonRes({ error: "Push verification token not configured on worker." }, 503);
      }
      const authHdr = request.headers.get("Authorization") || "";
      const bearer = /^Bearer\s+(.+)$/i.test(authHdr) ? authHdr.replace(/^Bearer\s+/i, "").trim() : "";
      const provided = bearer || request.headers.get("X-Webhook-Secret") || url.searchParams.get("token") || "";
      if (!provided || !(await constantTimeEqual(provided, expectedToken))) {
        return jsonRes({ error: "Invalid Gmail push verification token." }, 401);
      }
      const body = await request.json().catch(() => ({}));
      const decoded = decodePubSubPushMessage(body);
      if (!decoded.ok) return jsonRes({ error: decoded.error }, 400);
      const pack = this.getActiveDomainPack("");
      const statuses = this.getWorkspaceVaultStatusesSync({ packId: pack.id, slotDefs: pack.workspaceSlots });
      const matchedSlot = decoded.emailAddress
        ? statuses.find((s) => s.connected && String(s.email || "").toLowerCase() === decoded.emailAddress)?.slot || ""
        : "";
      const out = await this.runWorkerEventIngestionPassAsync({
        force: true,
        targetSlot: matchedSlot,
        providers: ["gmail"],
        evaluateCues: false,
      });
      return jsonRes({ ok: true, slot: matchedSlot || "all", ...out }, 202);
    }

    if (pathname === "/api/edge/ingest/push/calendar" && request.method === "POST") {
      const channelId = String(request.headers.get("x-goog-channel-id") || "").trim();
      const channelToken = String(request.headers.get("x-goog-channel-token") || "").trim();
      const resourceState = String(request.headers.get("x-goog-resource-state") || "").trim().toLowerCase();
      if (!channelId || !channelToken) {
        return jsonRes({ error: "Missing Calendar watch channel headers." }, 401);
      }
      const rows = this.sql
        .exec("SELECT slot_id, watch_token_hash FROM ingestion_cursors WHERE provider = 'calendar' AND watch_channel_id = ?", channelId)
        .toArray();
      if (!rows.length || !rows[0].watch_token_hash || !(await constantTimeEqual(await this.sha256Hex(channelToken), rows[0].watch_token_hash))) {
        return jsonRes({ error: "Invalid Calendar watch channel token." }, 401);
      }
      if (resourceState === "sync") {
        return jsonRes({ ok: true, ack: "sync", slot: rows[0].slot_id }, 200);
      }
      const out = await this.runWorkerEventIngestionPassAsync({
        force: true,
        targetSlot: rows[0].slot_id,
        providers: ["calendar"],
        evaluateCues: false,
      });
      return jsonRes({ ok: true, slot: rows[0].slot_id, ...out }, 202);
    }

    // Web Push VAPID & Subscription endpoints
    if (pathname === "/api/edge/push/vapid-public-key" && request.method === "GET") {
      const v = await this.getOrCreateVapidKeys();
      return jsonRes({ ok: true, publicKey: v.publicKey });
    }

    if (pathname === "/api/edge/push/subscribe" && request.method === "POST") {
      const body = await request.json().catch(() => ({}));
      const sub = body.subscription || body;
      const endpoint = String(sub?.endpoint || "").trim();
      const p256dh = String(sub?.keys?.p256dh || "").trim();
      const auth = String(sub?.keys?.auth || "").trim();
      if (!/^https:\/\//i.test(endpoint) || !p256dh || !auth) {
        return jsonRes({ error: "Valid HTTPS Web Push subscription is required." }, 400);
      }
      const nowIso = new Date().toISOString();
      this.sql.exec(
        `INSERT INTO push_subscriptions (endpoint, p256dh, auth, label, created_at, updated_at)
         VALUES (?, ?, ?, ?, ?, ?)
         ON CONFLICT(endpoint) DO UPDATE SET p256dh=excluded.p256dh, auth=excluded.auth, label=excluded.label, updated_at=excluded.updated_at`,
        endpoint,
        p256dh,
        auth,
        String(body.label || "Browser Device").slice(0, 64),
        nowIso,
        nowIso
      );
      return jsonRes({ ok: true, subscribed: true });
    }

    if (pathname === "/api/edge/push/unsubscribe" && request.method === "POST") {
      const body = await request.json().catch(() => ({}));
      const endpoint = String(body.endpoint || "").trim();
      if (endpoint) this.sql.exec("DELETE FROM push_subscriptions WHERE endpoint = ?", endpoint);
      return jsonRes({ ok: true, subscribed: false });
    }

    if (pathname === "/api/edge/push/test" && request.method === "POST") {
      const res = await this.dispatchWebPush({
        title: "AI KB Duet Push Test",
        body: "Background alerts & approval notifications are active on this device.",
        kind: "test",
        url: "/?mode=home",
      });
      return jsonRes({ ok: true, ...res });
    }

    // -----------------------------------------------------------------------
    // P2: Outbox & Deliverables Queue Endpoints
    // -----------------------------------------------------------------------
    if (pathname === "/api/edge/outbox" && request.method === "GET") {
      const status = String(url.searchParams.get("status") || "active");
      const limit = Math.min(100, Math.max(1, Number(url.searchParams.get("limit")) || DEFAULT_OUTBOX_LIMIT));
      const items = this.listOutboxItems({ status, limit });
      const summary = buildOutboxDigestSummary(items);
      return jsonRes({ ok: true, items, summary });
    }

    if (pathname === "/api/edge/outbox" && request.method === "POST") {
      const body = await request.json().catch(() => ({}));
      if (!body || typeof body !== "object" || !String(body.title || "").trim()) {
        return jsonRes({ error: "title is required" }, 400);
      }
      const item = this.addOutboxItem(body);
      return jsonRes({ ok: true, item }, 201);
    }

    const obReadMatch = pathname.match(/^\/api\/edge\/outbox\/([a-zA-Z0-9_-]{4,64})\/read$/);
    if (obReadMatch && request.method === "POST") {
      return jsonRes(this.markOutboxItemRead(obReadMatch[1]));
    }

    const obDismissMatch = pathname.match(/^\/api\/edge\/outbox\/([a-zA-Z0-9_-]{4,64})\/dismiss$/);
    if (obDismissMatch && request.method === "POST") {
      return jsonRes(this.dismissOutboxItem(obDismissMatch[1]));
    }

    if (pathname === "/api/edge/outbox/clear" && request.method === "POST") {
      return jsonRes(this.clearOutbox());
    }

    // -----------------------------------------------------------------------
    // P2: Event Inbox & Follow-Up Endpoints
    // -----------------------------------------------------------------------
    if (pathname === "/api/edge/followups" && request.method === "GET") {
      const status = String(url.searchParams.get("status") || "pending");
      const limit = Math.min(100, Math.max(1, Number(url.searchParams.get("limit")) || 50));
      return jsonRes({ ok: true, followups: this.listFollowups({ status, limit }) });
    }

    if (pathname === "/api/edge/followups" && request.method === "POST") {
      const body = await request.json().catch(() => ({}));
      if (!body || typeof body !== "object" || !String(body.prompt || "").trim()) {
        return jsonRes({ error: "prompt is required" }, 400);
      }
      const item = this.addFollowup(body);
      return jsonRes({ ok: true, followup: item }, 201);
    }

    const fuDelMatch = pathname.match(/^\/api\/edge\/followups\/([a-zA-Z0-9_-]{4,64})$/);
    if (fuDelMatch && request.method === "DELETE") {
      return jsonRes(this.cancelFollowup(fuDelMatch[1]));
    }

    // -----------------------------------------------------------------------
    // P2: Local Companion Node Lease Endpoints
    // -----------------------------------------------------------------------
    if ((pathname === "/api/edge/node/status" || pathname === "/api/node/status") && request.method === "GET") {
      return jsonRes({ ok: true, ...this.getLocalNodeStatus() });
    }

    if ((pathname === "/api/edge/node/pair" || pathname === "/api/node/pair") && request.method === "POST") {
      const body = await request.json().catch(() => ({}));
      return jsonRes(this.pairLocalNode(body), 201);
    }

    if ((pathname === "/api/edge/node/renew-lease" || pathname === "/api/node/renew-lease") && request.method === "POST") {
      const body = await request.json().catch(() => ({}));
      return jsonRes(this.renewLocalNodeLease(body?.nodeId, body?.leaseMs));
    }

    if ((pathname === "/api/edge/node/revoke" || pathname === "/api/node/revoke") && request.method === "POST") {
      const body = await request.json().catch(() => ({}));
      return jsonRes(this.revokeLocalNode(body?.nodeId));
    }

    if ((pathname === "/api/edge/node/validate-command" || pathname === "/api/node/validate-command") && request.method === "POST") {
      const body = await request.json().catch(() => ({}));
      return jsonRes(validateLocalNodeCommand(String(body?.command || "")));
    }

    // Coordinator Dispatch & Dual-Order Final Filter on Edge
    if (pathname === "/api/edge/dispatch" && request.method === "POST") {
      const body = await request.json().catch(() => ({}));
      const goal = String(body.goal || "").trim().slice(0, 4000);
      if (!goal) return jsonRes({ error: "Goal prompt is required" }, 400);
      const gen = await this.callWorkerGeminiJson({
        model: DEFAULT_PRIMARY_TEXT_MODEL,
        thinkingLevel: "LOW",
        prompt: `Break this SBI PO 2027 study goal into 2 to 4 parallel specialist worker threads (quant, reasoning, english, ga):\nGoal: ${goal}`,
        responseSchema: {
          type: "OBJECT",
          properties: {
            planSummary: { type: "STRING" },
            tasks: {
              type: "ARRAY",
              items: {
                type: "OBJECT",
                properties: {
                  title: { type: "STRING" },
                  topicScope: { type: "STRING" },
                  prompt: { type: "STRING" },
                },
                required: ["title", "prompt"],
              },
            },
          },
          required: ["planSummary", "tasks"],
        },
      });
      if (!gen?.parsed?.tasks?.length) {
        return jsonRes({ error: "Unable to dispatch sub-tasks" }, 502);
      }
      return jsonRes({ ok: true, planSummary: gen.parsed.planSummary || "", tasks: gen.parsed.tasks.slice(0, 4) });
    }

    if (pathname === "/api/edge/filter" && request.method === "POST") {
      const body = await request.json().catch(() => ({}));
      const query = String(body.query || "").trim();
      const candidates = Array.isArray(body.candidates) ? body.candidates : [];
      if (!query || !candidates.length) return jsonRes({ ok: true, candidates, used: false });
      const pool = candidates.slice(0, 8);
      const dualGate = shouldRunDualOrderFilter(pool, { forceDualOrder: body.forceDualOrder === true });
      if (!dualGate.runFilter) {
        return jsonRes({ ok: true, candidates, used: false, reason: dualGate.reason });
      }
      const dual = buildDualOrderFilterPayloads(query, pool, { intent: body.intent || "search" });
      if (!dualGate.dualOrder) {
        const fwd = await this.callWorkerGeminiJson({
          prompt: dual.forward.prompt,
          responseSchema: dual.forward.responseSchema,
          thinkingLevel: dualGate.thinkingLevel,
        }).catch(() => null);
        if (!fwd?.parsed) return jsonRes({ ok: true, candidates, used: false });
        return jsonRes({ ok: true, candidates: fuseDualOrderFilterVerdicts(candidates, fwd.parsed, null), used: true, dualOrder: false });
      }
      const [fwd, rev] = await Promise.allSettled([
        this.callWorkerGeminiJson({ prompt: dual.forward.prompt, responseSchema: dual.forward.responseSchema, thinkingLevel: dualGate.thinkingLevel }),
        this.callWorkerGeminiJson({ prompt: dual.reverse.prompt, responseSchema: dual.reverse.responseSchema, thinkingLevel: dualGate.thinkingLevel }),
      ]);
      const fwdParsed = fwd.status === "fulfilled" ? fwd.value?.parsed : null;
      const revParsed = rev.status === "fulfilled" ? rev.value?.parsed : null;
      if (!fwdParsed && !revParsed) return jsonRes({ ok: true, candidates, used: false });
      return jsonRes({ ok: true, candidates: fuseDualOrderFilterVerdicts(candidates, fwdParsed, revParsed), used: true, dualOrder: Boolean(fwdParsed && revParsed) });
    }

    if (pathname === "/api/edge/workspace/schedule-digest" && (request.method === "GET" || request.method === "POST")) {
      if (request.method === "GET") {
        const raw = this.getMeta("scheduleDigestJson", "");
        if (raw) {
          try {
            const parsed = JSON.parse(raw);
            return jsonRes({ ok: true, digest: parsed, updatedAt: parsed?.updatedAt || "" });
          } catch {}
        }
        const vaultResp = await callB2Vault(this.env, this.getTenantB2Key("workspace/schedule_digest.json"), { method: "GET" }).catch(() => null);
        if (vaultResp?.ok) {
          const parsed = await vaultResp.json().catch(() => null);
          return jsonRes({ ok: true, digest: parsed, updatedAt: parsed?.updatedAt || "" });
        }
        return jsonRes({ ok: true, digest: null });
      }
      const raw = await request.json().catch(() => ({}));
      const nowIso = new Date().toISOString();
      const saved = await this.saveScheduleDigestPayload(raw, nowIso);
      return jsonRes({ ok: true, updatedAt: saved.updatedAt });
    }

    if (pathname === "/api/edge/domain-packs" && request.method === "GET") {
      return jsonRes({ ok: true, ...this.getDomainPacksState() });
    }

    if (pathname === "/api/edge/domain-packs/active" && request.method === "POST") {
      const body = await request.json().catch(() => ({}));
      const out = this.setActiveDomainPackId(String(body.packId || body.id || ""));
      return jsonRes(out, out.ok ? 200 : (out.status || 400));
    }

    if (pathname === "/api/edge/domain-packs/import" && request.method === "POST") {
      const body = await request.json().catch(() => ({}));
      const rawText = typeof body.rawText === "string"
        ? body.rawText
        : (typeof body.text === "string"
          ? body.text
          : (typeof body.content === "string" ? body.content : JSON.stringify(body.pack || body)));
      const out = this.importDomainPack(rawText, { activate: body.activate === true });
      return jsonRes(out, out.ok ? 200 : (out.status || 400));
    }

    if (pathname.startsWith("/api/edge/domain-packs/") && request.method === "PUT") {
      const targetId = decodeURIComponent(pathname.slice("/api/edge/domain-packs/".length)).trim();
      const body = await request.json().catch(() => ({}));
      const out = this.upsertDomainPack(body, targetId);
      return jsonRes(out, out.ok ? 200 : (out.status || 400));
    }

    if (pathname.startsWith("/api/edge/domain-packs/") && request.method === "DELETE") {
      const targetId = decodeURIComponent(pathname.slice("/api/edge/domain-packs/".length)).trim();
      const out = this.deleteOrResetDomainPack(targetId);
      return jsonRes(out, out.ok ? 200 : (out.status || 404));
    }

    if (pathname === "/api/edge/workspace/tokens/status" && request.method === "GET") {
      const reqPackId = request.headers.get("x-domain-pack-id") || url.searchParams.get("domainPackId") || "";
      const activePack = this.getActiveDomainPack(reqPackId);
      const statuses = await this.getWorkspaceVaultStatusesAsync({
        packId: activePack.id,
        slotDefs: activePack.workspaceSlots,
      });
      return jsonRes({
        ok: true,
        runtime: "worker",
        packId: activePack.id,
        statuses,
        connectedCount: statuses.filter((s) => s.connected).length,
        totalSlots: statuses.length,
      });
    }

    if (pathname === "/api/edge/workspace/tokens" && request.method === "POST") {
      const body = await request.json().catch(() => ({}));
      const reqPackId = request.headers.get("x-domain-pack-id") || body?.packId || body?.domainPackId || "";
      const activePack = this.getActiveDomainPack(reqPackId);
      const headerTokens = extractTransientWorkspaceTokens(request);
      const entries = [];
      if (Array.isArray(body?.slots)) {
        for (const item of body.slots) {
          if (item && typeof item === "object") entries.push(item);
        }
      } else if (body?.slot) {
        entries.push({
          slot: body.slot,
          accessToken: body.accessToken || body.token || headerTokens[String(body.slot).trim().toLowerCase()] || "",
          refreshToken: body.refreshToken || "",
          expiresAtMs: body.expiresAtMs,
          expiresInSec: body.expiresInSec,
          scopes: body.scopes,
          email: body.email,
          displayName: body.displayName,
          source: body.source || "",
          authMode: body.authMode || "",
        });
      }
      for (const [hdrSlot, hdrTok] of Object.entries(headerTokens)) {
        if (!entries.some((e) => String(e.slot || "").trim().toLowerCase() === hdrSlot && sanitizeAccessToken(e.accessToken || e.token))) {
          entries.push({ slot: hdrSlot, accessToken: hdrTok });
        }
      }
      if (!entries.length) {
        return jsonRes({ error: "No valid Google Workspace access tokens provided." }, 400);
      }
      const out = await this.upsertWorkspaceVaultTokensAsync(entries, {
        packId: activePack.id,
        slotDefs: activePack.workspaceSlots,
      });
      if (!out.ok) {
        return jsonRes({ error: "No matching Workspace slot tokens were stored." }, 400);
      }
      if (body?.triggerDigestRefresh === true) {
        const bgRefresh = this.refreshScheduleDigestFromVaultAsync({ force: true, packId: activePack.id }).catch(() => null);
        if (typeof this.ctx.waitUntil === "function") this.ctx.waitUntil(bgRefresh);
      }
      return jsonRes({ ok: true, runtime: "worker", ...out });
    }

    if (pathname === "/api/edge/workspace/oauth/status" && request.method === "GET") {
      const hasOfflineCreds = Boolean(String(this.env?.GOOGLE_CLIENT_ID || "").trim() && String(this.env?.GOOGLE_CLIENT_SECRET || "").trim());
      return jsonRes({
        ok: true,
        runtime: "worker",
        googleOfflineConfigured: hasOfflineCreds,
        firebaseFallbackAvailable: true,
      });
    }

    const wsTokDelMatch = pathname.match(/^\/api\/edge\/workspace\/tokens\/([a-zA-Z0-9_-]{1,24})$/);
    if (wsTokDelMatch && request.method === "DELETE") {
      const slot = decodeURIComponent(wsTokDelMatch[1]);
      const reqPackId = request.headers.get("x-domain-pack-id") || url.searchParams.get("packId") || url.searchParams.get("domainPackId") || "";
      const activePack = this.getActiveDomainPack(reqPackId);
      const out = await this.deleteVaultedSlotTokenAsync({ packId: activePack.id, slot });
      return jsonRes({ ok: true, runtime: "worker", ...out });
    }

    if (pathname === "/api/edge/workspace/sync-digest" && request.method === "POST") {
      const body = await request.json().catch(() => ({}));
      const reqPackId = request.headers.get("x-domain-pack-id") || body?.packId || body?.domainPackId || "";
      const out = await this.refreshScheduleDigestFromVaultAsync({
        force: body?.force !== false,
        packId: reqPackId,
      });
      return jsonRes({ ok: true, runtime: "worker", ...out });
    }

    if (pathname === "/api/edge/credentials" && request.method === "GET") {
      const targetUrl = String(url.searchParams.get("url") || "").trim();
      const entries = await this.listCredentialEntriesAsync({ targetUrl });
      const connectCfg = parseOnePasswordConnectConfig(this.env || {});
      return jsonRes({
        ok: true,
        runtime: "worker",
        entries,
        onepassword: {
          configured: connectCfg.connectConfigured,
          mode: connectCfg.connectConfigured ? "connect" : "unconfigured",
          serviceAccountConfigured: false,
          connectConfigured: connectCfg.connectConfigured,
          connectHost: connectCfg.connectHost || "",
        },
      });
    }

    if (pathname === "/api/edge/credentials" && request.method === "POST") {
      const body = await request.json().catch(() => ({}));
      const out = await this.upsertCredentialEntryAsync(body);
      if (!out.ok) return jsonRes({ error: out.error }, 400);
      return jsonRes({ ok: true, entry: out.entry, entries: out.entries }, body.id ? 200 : 201);
    }

    const credDelMatch = pathname.match(/^\/api\/edge\/credentials\/([a-zA-Z0-9_-]{4,64})$/);
    if (credDelMatch && request.method === "DELETE") {
      const out = await this.deleteCredentialEntryAsync(decodeURIComponent(credDelMatch[1]));
      return jsonRes({ ok: true, removed: out.removed, entries: out.entries });
    }

    if (pathname === "/api/edge/credentials/onepassword/status" && request.method === "GET") {
      const connectCfg = parseOnePasswordConnectConfig(this.env || {});
      return jsonRes({
        ok: true,
        runtime: "worker",
        configured: connectCfg.connectConfigured,
        mode: connectCfg.connectConfigured ? "connect" : "unconfigured",
        serviceAccountConfigured: false,
        connectConfigured: connectCfg.connectConfigured,
        connectHost: connectCfg.connectHost || "",
      });
    }

    if (pathname === "/api/edge/credentials/onepassword/items" && request.method === "GET") {
      const connectCfg = parseOnePasswordConnectConfig(this.env || {});
      if (!connectCfg.connectConfigured) {
        return jsonRes({
          ok: false,
          configured: false,
          items: [],
          error: "1Password Connect not configured on Worker (set OP_CONNECT_HOST & OP_CONNECT_TOKEN).",
        }, 503);
      }
      try {
        const vaultId = String(url.searchParams.get("vaultId") || "").trim();
        const items = await listConnectItems({
          host: connectCfg.connectHost,
          token: connectCfg.connectToken,
          vaultId,
        });
        return jsonRes({ ok: true, configured: true, mode: "connect", items });
      } catch (err) {
        return jsonRes({ ok: false, error: String(err?.message || "1Password Connect lookup failed.") }, 502);
      }
    }

    if ((pathname === "/api/edge/credentials/approval-challenge" || pathname === "/api/edge/approvals/challenge") && request.method === "POST") {
      const challenge = randomTokenBase64Url(32);
      const nowMs = Date.now();
      const chBody = await request.json().catch(() => ({}));
      const kind = pathname.endsWith("/approvals/challenge") ? "approval_action" : "credential_inject";
      const meta = {
        kind,
        jobId: String(chBody?.jobId || "").trim().slice(0, 64),
        approvalId: String(chBody?.approvalId || "").trim().slice(0, 80),
        toolName: String(chBody?.toolName || "").trim().slice(0, 120),
        argDigestSha256: String(chBody?.argDigestSha256 || "").trim().slice(0, 128),
        hardBlockCategory: String(chBody?.hardBlockCategory || "").trim().slice(0, 48),
        tainted: Boolean(chBody?.tainted),
      };
      this.sql.exec("DELETE FROM auth_challenges WHERE expires_at_ms < ?", nowMs);
      this.sql.exec(
        "INSERT INTO auth_challenges (challenge, kind, expires_at_ms, meta_json) VALUES (?, ?, ?, ?)",
        challenge,
        kind,
        nowMs + 180_000,
        JSON.stringify(meta)
      );
      const creds = this.sql.exec("SELECT credential_id, transports_json FROM passkeys").toArray();
      return jsonRes({
        ok: true,
        passkeyRequired: creds.length > 0,
        challenge,
        rpId: url.hostname,
        argDigestSha256: meta.argDigestSha256,
        allowCredentials: creds.map((c) => {
          let transports = [];
          try { transports = JSON.parse(c.transports_json || "[]"); } catch {}
          return { id: c.credential_id, type: "public-key", transports };
        }),
      });
    }

    if (pathname === "/api/edge/workspace/proxy" && request.method === "POST") {
      const body = await request.json().catch(() => ({}));
      const reqPackId = request.headers.get("x-domain-pack-id") || body.domainPackId || "";
      const activePack = this.getActiveDomainPack(reqPackId);
      const tokenHandles = await this.resolveMergedWorkspaceTokens(request, activePack);
      const tokensMap = this.resolveEnclaveWorkspaceTokens(tokenHandles);
      try {
        const out = await executeWorkspaceProxyAction({
          action: body.action || "",
          slot: body.slot || "",
          subject: body.subject || "",
          topicScope: body.topicScope || "",
          args: body.args && typeof body.args === "object" ? body.args : body,
          tokensMap,
          slotDefs: activePack?.workspaceSlots || null,
          pack: activePack || null,
          confirmed: body.confirmed === true,
        });
        return jsonRes(out);
      } catch (err) {
        if ((err?.status === 401 || /invalid credentials|expired|401/i.test(String(err?.message || ""))) && err?.slot) {
          await this.markVaultedSlotExpiredAsync({
            packId: activePack?.id || "",
            slot: err.slot,
            reason: String(err?.message || "Google Workspace access token expired (401)"),
          }).catch(() => {});
        }
        return jsonRes({ error: String(err?.message || "Workspace proxy failed"), slot: err?.slot || "", authExpired: err?.status === 401 }, err?.status || 400);
      }
    }

    if (pathname === "/api/edge/workspace/morning-brief" && (request.method === "GET" || request.method === "POST")) {
      const body = request.method === "POST" ? await request.json().catch(() => ({})) : {};
      const reqPackId = request.headers.get("x-domain-pack-id") || body?.domainPackId || url.searchParams.get("domainPackId") || "";
      const activePack = this.getActiveDomainPack(reqPackId);
      const focusSlot = String(url.searchParams.get("slot") || body?.focusSlot || "all");
      const forceRefresh =
        url.searchParams.get("refresh") === "1" ||
        url.searchParams.get("refresh") === "true" ||
        url.searchParams.get("force") === "1" ||
        url.searchParams.get("force") === "true" ||
        body?.refresh === true ||
        body?.force === true ||
        body?.syncDigest === true;
      const transientTokens = extractTransientWorkspaceTokens(request);
      const hasTransientOverride = Object.keys(transientTokens || {}).length > 0;
      if (!forceRefresh && !hasTransientOverride) {
        const cached = this.getPrewarmedMorningBrief(focusSlot, { packId: activePack?.id || "" });
        if (cached?.brief) {
          this.recordPrewarmCacheHit(["morning_brief:digest"], "worker_morning_brief_route");
          return jsonRes({
            ok: true,
            runtime: "worker",
            brief: cached.brief,
            prewarmed: true,
            warmedAt: cached.warmedAtMs ? new Date(cached.warmedAtMs).toISOString() : undefined,
            ageMs: cached.ageMs,
            workspaceVault: this.getWorkspaceVaultStatusesSync({ packId: activePack?.id }),
          });
        }
      }
      const tokenHandles = await this.resolveMergedWorkspaceTokens(request, activePack);
      const tokensMap = this.resolveEnclaveWorkspaceTokens(tokenHandles);
      let weakTopics = [];
      let recentMistakes = [];
      try {
        const rOut = await this.executeWorkerKbTool("get_weak_radar_and_clusters", {}, {});
        weakTopics = rOut?.toolResult?.recurringWeakTopics || [];
        recentMistakes = rOut?.toolResult?.recentMistakes || [];
      } catch {}
      const vaultStatuses = this.getWorkspaceVaultStatusesSync({ packId: activePack?.id, slotDefs: activePack?.workspaceSlots });
      const vaultProfileMap = Object.fromEntries(
        vaultStatuses.map((s) => [s.slot, { email: s.email, displayName: s.displayName, connected: s.connected }])
      );
      const brief = await executeMorningBriefSync({
        tokensMap,
        focusSlot,
        weakTopics,
        recentMistakes,
        connectedSlotProfiles: { ...vaultProfileMap, ...(body?.connectedSlotProfiles || {}) },
        slotDefs: activePack?.workspaceSlots || null,
        pack: activePack || null,
      });
      if (Array.isArray(brief?.authExpiredSlots) && brief.authExpiredSlots.length > 0) {
        for (const expSlot of brief.authExpiredSlots) {
          await this.markVaultedSlotExpiredAsync({
            packId: activePack?.id || "",
            slot: expSlot,
            reason: brief?.slotSummaries?.[expSlot]?.error || "Google Workspace access token expired (401)",
          }).catch(() => {});
        }
      } else if (!hasTransientOverride) {
        this.savePrewarmedMorningBrief({
          brief,
          focusSlot,
          packId: activePack?.id || "",
          source: "worker_live_route",
        });
        this.recordPrewarmCacheHit([], "worker_morning_brief_miss");
      }
      return jsonRes({
        ok: true,
        runtime: "worker",
        brief,
        prewarmed: false,
        workspaceVault: this.getWorkspaceVaultStatusesSync({ packId: activePack?.id }),
      });
    }

    if ((pathname === "/api/edge/web/extract" || pathname === "/api/browser/run") && request.method === "POST") {
      const body = await request.json().catch(() => ({}));
      try {
        const { decision } = this.selectWorkerSandboxRuntime({ isAutonomous: Boolean(body?.isAutonomous) });
        const extractPayload = {
          url: String(body?.url || ""),
          selector: String(body?.selector || ""),
          sessionId: String(body?.sessionId || ""),
          keepSession: Boolean(body?.keepSession),
          navigate: body?.navigate,
          maxChars: Number(body?.maxChars) || 12000,
          allowHttpFallback: Boolean(body?.allowHttpFallback),
        };
        let out = null;
        if (decision.adapter === "companion_node" && this.companionManager.isAvailable()) {
          out = await this.companionManager.runBrowserExtract(extractPayload).catch(() => null);
        }
        if ((!out || !out.ok) && this.hasRemoteSandboxBinding()) {
          out = await this.delegateToRemoteBrowserRunner("/api/browser/run", extractPayload).catch(() => null);
        }
        if (!out || !out.ok) {
          out = await fetchWorkerPublicHtml(String(body?.url || ""), {
            maxChars: Number(body?.maxChars) || 12000,
            allowLoopbackForTest: this.env.ALLOW_LOCAL_MCP_TEST === "1",
          });
        }
        const scan = await this.sanitizeWorkerInboundText(out.textMarkdown || "", {
          sourceKind: "web",
          sourceName: out.url,
          maxChars: Number(body?.maxChars) || 12000,
        });
        return jsonRes({
          ...out,
          textMarkdown: scan.wrappedText || out.textMarkdown,
          sanitizedText: scan.text || out.textMarkdown,
          securityFlagged: scan.flagged,
          ...(scan.flagged ? { securityNotice: scan.auditReason || scan.reasons.join("; ") } : {}),
        });
      } catch (err) {
        return jsonRes({ error: String(err?.message || "Edge web extraction failed") }, err?.status || 500);
      }
    }

    if ((pathname === "/api/edge/web/step" || pathname === "/api/browser/step") && request.method === "POST") {
      const body = await request.json().catch(() => ({}));
      try {
        const { decision } = this.selectWorkerSandboxRuntime({ isAutonomous: Boolean(body?.isAutonomous) });
        const stepPayload = {
          url: String(body?.url || ""),
          action: String(body?.action || "click"),
          selector: String(body?.selector || ""),
          somId: Number(body?.somId || 0),
          backendNodeId: Number(body?.backendNodeId || 0),
          x: body?.x ?? null,
          y: body?.y ?? null,
          key: String(body?.key || ""),
          deltaX: Number(body?.deltaX || 0),
          deltaY: Number(body?.deltaY || 0),
          sessionId: String(body?.sessionId || ""),
          navigate: body?.navigate,
          value: body?.value ?? body?.text ?? "",
          approved: body?.approved === true,
          submitConfirm: body?.submitConfirm === true,
          maxChars: Number(body?.maxChars) || 10000,
        };
        let out = null;
        if (decision.adapter === "companion_node" && this.companionManager.isAvailable()) {
          out = await this.companionManager.runBrowserStep(stepPayload);
        } else if (this.hasRemoteSandboxBinding()) {
          out = await this.delegateToRemoteBrowserRunner("/api/browser/step", stepPayload);
        } else {
          return jsonRes(
            {
              ok: false,
              runner: "http-fallback",
              error: "Interactive browser steps require a connected Remote Sandbox Runner (SANDBOX / SANDBOX_URL) or Companion Node.",
            },
            422
          );
        }
        if (!out || !out.ok) {
          return jsonRes(out || { ok: false, error: "Interactive browser step failed" }, 422);
        }
        const scan = await this.sanitizeWorkerInboundText(out.textMarkdown || "", {
          sourceKind: "web",
          sourceName: out.url || stepPayload.url,
          maxChars: Number(body?.maxChars) || 10000,
        });
        return jsonRes({
          ...out,
          textMarkdown: scan.wrappedText || out.textMarkdown,
          sanitizedText: scan.text || out.textMarkdown,
          securityFlagged: scan.flagged,
          ...(scan.flagged ? { securityNotice: scan.auditReason || scan.reasons.join("; ") } : {}),
        });
      } catch (err) {
        return jsonRes({ error: String(err?.message || "Edge interactive step failed") }, err?.status || 500);
      }
    }

    if ((pathname === "/api/edge/web/preview" || pathname === "/api/browser/preview") && request.method === "POST") {
      const body = await request.json().catch(() => ({}));
      try {
        const { decision } = this.selectWorkerSandboxRuntime({ isAutonomous: Boolean(body?.isAutonomous) });
        const previewPayload = {
          url: String(body?.url || ""),
          selector: String(body?.selector || ""),
          sessionId: String(body?.sessionId || ""),
          maxChars: Number(body?.maxChars) || 4000,
        };
        let out = null;
        if (decision.adapter === "companion_node" && this.companionManager.isAvailable()) {
          out = await this.companionManager.runBrowserExtract(previewPayload).catch(() => null);
        }
        if ((!out || !out.ok) && this.hasRemoteSandboxBinding()) {
          out = await this.delegateToRemoteBrowserRunner("/api/browser/preview", previewPayload).catch(() => null);
        }
        if (!out || !out.ok) {
          out = await fetchWorkerPublicHtml(String(body?.url || ""), {
            maxChars: Number(body?.maxChars) || 4000,
            allowLoopbackForTest: this.env.ALLOW_LOCAL_MCP_TEST === "1",
          });
        }
        return jsonRes({
          ok: Boolean(out?.ok),
          runner: out?.runner || "http-fallback",
          url: out?.url || String(body?.url || ""),
          title: out?.title || "",
          ...(out?.sessionId ? { sessionId: out.sessionId } : {}),
          screenshotDataUrl: out?.screenshotDataUrl || "",
          interactiveElements: Array.isArray(out?.interactiveElements) ? out.interactiveElements : [],
          ...(out?.screenshotDataUrl ? {} : { previewUnavailableReason: "Live visual rendering requires Remote Chromium Runner, Companion Node, or Express Chromium; extracted interactive DOM targets instead." }),
        });
      } catch (err) {
        return jsonRes({ error: String(err?.message || "Edge web preview failed") }, err?.status || 500);
      }
    }

    if (pathname === "/api/browser/takeover" && request.method === "GET") {
      return jsonRes({ ok: true, sessions: this.listTakeoverSessions() });
    }

    if (pathname === "/api/browser/takeover/open" && request.method === "POST") {
      const body = await request.json().catch(() => ({}));
      if (body?.url) {
        const urlCheck = validatePublicWebUrl(String(body.url), {
          allowLoopbackForTest: this.env.ALLOW_LOCAL_MCP_TEST === "1",
        });
        if (!urlCheck.ok) return jsonRes({ error: urlCheck.error || "Invalid URL" }, 400);
      }
      const session = this.openOrParkTakeoverSession({
        ...(body && typeof body === "object" ? body : {}),
        controller: "human",
      });
      return jsonRes({ ok: true, session }, 201);
    }

    const takeoverGetMatch = pathname.match(/^\/api\/browser\/takeover\/([a-zA-Z0-9_-]{4,80})$/);
    if (takeoverGetMatch && request.method === "GET") {
      const session = this.getTakeoverSession(takeoverGetMatch[1]);
      if (!session) return jsonRes({ error: "Takeover session not found" }, 404);
      return jsonRes({ ok: true, session });
    }
    if (takeoverGetMatch && request.method === "DELETE") {
      const res = this.closeTakeoverSession(takeoverGetMatch[1]);
      return jsonRes(res, res.ok ? 200 : 404);
    }

    const takeoverActMatch = pathname.match(/^\/api\/browser\/takeover\/([a-zA-Z0-9_-]{4,80})\/action$/);
    if (takeoverActMatch && request.method === "POST") {
      const body = await request.json().catch(() => ({}));
      const res = await this.performTakeoverHumanAction(takeoverActMatch[1], body || {});
      return jsonRes(res, res.ok ? 200 : 404);
    }

    const takeoverHandbackMatch = pathname.match(/^\/api\/browser\/takeover\/([a-zA-Z0-9_-]{4,80})\/handback$/);
    if (takeoverHandbackMatch && request.method === "POST") {
      const out = this.handBackTakeoverSession(takeoverHandbackMatch[1]);
      if (!out.ok) return jsonRes(out, 404);
      let resumedJob = null;
      if (out.session?.jobId) {
        const hbPack = this.getActiveDomainPack("");
        const resJob = await this.resumeWorkerJobById(out.session.jobId, {
          workspaceTokens: await this.resolveMergedWorkspaceTokens(request, hbPack),
        }).catch(() => null);
        if (resJob?.ok) resumedJob = resJob.job;
      }
      return jsonRes({ ok: true, session: out.session, ...(resumedJob ? { resumedJob } : {}) });
    }

    const buildWorkerPhoneOffDigest = async (sinceRaw = "") => {
      const nowMs = Date.now();
      const jobRows = this.sql
        .exec("SELECT job_id, thread_id, kind, status, model_used, error, updated_at, updated_at_ms FROM jobs ORDER BY updated_at_ms DESC LIMIT ?", DEFAULT_CLOUD_MAX_JOBS)
        .toArray();
      const jobs = jobRows.map((row) => ({
        jobId: String(row.job_id || ""),
        threadId: String(row.thread_id || ""),
        kind: String(row.kind || "chat"),
        status: String(row.status || ""),
        modelUsed: String(row.model_used || ""),
        error: String(row.error || ""),
        updatedAt: String(row.updated_at || ""),
        updatedAtMs: Number(row.updated_at_ms || 0),
      }));
      const runs = this.listDurableRuns({ limit: 64 });
      const remRows = this.sql
        .exec("SELECT id, fire_at_ms, status FROM reminders WHERE status IN ('pending', 'scheduled') ORDER BY fire_at_ms ASC LIMIT 16")
        .toArray();
      const rtRows = this.sql
        .exec("SELECT id, enabled, next_run_ms FROM routines WHERE enabled = 1 ORDER BY next_run_ms ASC LIMIT 24")
        .toArray();
      const pushRow = this.sql.exec("SELECT COUNT(*) AS cnt FROM push_subscriptions").toArray()[0];
      const pushSubscriptionCount = Math.max(0, Number(pushRow?.cnt || 0));
      let alarmAtMs = 0;
      try {
        alarmAtMs = Number(await this.ctx?.storage?.getAlarm?.()) || 0;
      } catch (err) {
        console.warn("[worker-continuity] getAlarm failed:", err);
      }
      const nextWakeAtMs = computeNextScheduledWakeMs({
        reminders: remRows,
        routines: rtRows.map((r) => ({ enabled: Number(r.enabled) === 1, nextRunAtMs: Number(r.next_run_ms || 0) })),
        alarmAtMs,
        fallbackIntervalMs: 60_000,
        nowMs,
      });
      const fallbackKeyCount = typeof collectGeminiKeys === "function" ? collectGeminiKeys(this.env).length : 0;
      const sinceMs = parseSinceTimestampMs(sinceRaw, 0);
      return buildPhoneOffCatchupDigest({
        jobs,
        runs,
        sinceMs,
        nowMs,
        uptimeSec: this.lastAlarmAtMs ? Math.max(0, Math.round((nowMs - Number(this.bootedAtMs || this.lastAlarmAtMs)) / 1000)) : 0,
        schedulerActive: true,
        retentionMs: DEFAULT_CLOUD_JOB_TTL_MS,
        maxJobs: DEFAULT_CLOUD_MAX_JOBS,
        lastBootAtMs: Number(this.bootedAtMs || 0),
        reaperStats: this.lastReaperStats || null,
        runtime: "worker",
        nextWakeAtMs,
        pushSubscriptionCount,
        fallbackKeyCount,
        checkpointing: true,
      });
    };

    if ((pathname === "/api/edge/runs/phone-off-digest" || pathname === "/api/runs/phone-off-digest") && request.method === "GET") {
      const digest = await buildWorkerPhoneOffDigest(url.searchParams.get("since") || "");
      return jsonRes({ workspaceId: this.workspaceId || "default-workspace", ...digest });
    }

    if ((pathname === "/api/edge/runs/wake-recovery" || pathname === "/api/runs/wake-recovery") && request.method === "POST") {
      const body = await request.json().catch(() => ({}));
      const recovery = await this.reapOrphanedRunsAndDrainQueue({ onBoot: false, launchDrained: true }).catch(() => null);
      await this.scheduleNextAlarm().catch(() => {});
      const digest = await buildWorkerPhoneOffDigest(body?.since || url.searchParams.get("since") || "");
      return jsonRes({ workspaceId: this.workspaceId || "default-workspace", recovery, ...digest });
    }

    if (pathname === "/api/edge/runs" && request.method === "GET") {
      const limit = Math.min(100, Math.max(1, Number(url.searchParams.get("limit")) || 24));
      const status = String(url.searchParams.get("status") || "").trim();
      return jsonRes({ ok: true, runtime: "worker", runs: this.listDurableRuns({ limit, status }) });
    }

    const runEventsMatch = pathname.match(/^\/api\/edge\/runs\/([a-zA-Z0-9_-]{6,80})\/events$/);
    if (runEventsMatch && request.method === "GET") {
      const runId = runEventsMatch[1];
      if (!VALID_RUN_ID_RE.test(runId)) return jsonRes({ error: "Invalid runId" }, 400);
      const afterSeq = Math.max(0, Number(url.searchParams.get("afterSeq") || request.headers.get("Last-Event-ID")) || 0);
      const limit = Math.max(1, Math.min(500, Number(url.searchParams.get("limit")) || 200));
      const run = this.getDurableRun(runId, { includeSteps: true, afterSeq, limit });
      if (!run) return jsonRes({ error: "Run not found" }, 404);
      const steps = Array.isArray(run.steps) ? run.steps : [];
      const events = this.listDurableRunEvents(runId, { afterSeq, limit });
      if (url.searchParams.get("format") === "json") {
        return jsonRes({ ok: true, run, steps, events });
      }
      const formatEventSse = (ev) => `id: ${ev.seq || 0}\nevent: ${ev.type || RUN_EVENT_TYPES.STEP}\ndata: ${JSON.stringify(ev)}\n\n`;
      if (url.searchParams.get("stream") === "1" && !isTerminalRunState(run.status)) {
        const { readable, writable } = new TransformStream();
        const writer = writable.getWriter();
        let closed = false;
        const writeFrame = (text) => {
          if (closed) return;
          void writer.write(enc.encode(text)).catch(() => { closed = true; });
        };
        writeFrame(`event: run\ndata: ${JSON.stringify({ run })}\n\n`);
        for (const ev of events) writeFrame(formatEventSse(ev));
        const unsub = this.subscribeDurableRunEvents(runId, (ev) => {
          writeFrame(formatEventSse(ev));
          if (ev?.type === RUN_EVENT_TYPES.SETTLED || isTerminalRunState(ev?.status)) {
            writeFrame(`event: done\ndata: ${JSON.stringify({ status: ev?.status || run.status, run: ev?.run || run })}\n\n`);
            unsub();
            if (!closed) {
              closed = true;
              void writer.close().catch(() => {});
            }
          }
        });
        request.signal?.addEventListener?.("abort", () => {
          unsub();
          if (!closed) {
            closed = true;
            void writer.close().catch(() => {});
          }
        }, { once: true });
        return new Response(readable, {
          status: 200,
          headers: {
            "Content-Type": "text/event-stream; charset=utf-8",
            "Cache-Control": "no-cache, no-transform",
          },
        });
      }
      const chunks = [
        `event: run\ndata: ${JSON.stringify({ run })}\n\n`,
        ...(events.length > 0 ? events.map(formatEventSse) : steps.map((step) => `id: ${step.seq}\nevent: step\ndata: ${JSON.stringify({ step })}\n\n`)),
        `event: done\ndata: ${JSON.stringify({ status: run.status, run })}\n\n`,
      ];
      return new Response(chunks.join(""), {
        status: 200,
        headers: {
          "Content-Type": "text/event-stream; charset=utf-8",
          "Cache-Control": "no-cache, no-transform",
        },
      });
    }

    const runArtifactGetMatch = pathname.match(/^\/api\/edge\/runs\/([a-zA-Z0-9_-]{6,80})\/artifacts\/([a-zA-Z0-9._-]{4,80})$/);
    if (runArtifactGetMatch && request.method === "GET") {
      const [, runId, artifactId] = runArtifactGetMatch;
      const art = this.getRunArtifact(artifactId, {
        runId,
        offsetChars: Number(url.searchParams.get("offsetChars")) || 0,
        maxChars: Number(url.searchParams.get("maxChars")) || 8000,
      });
      return jsonRes(art, art.ok ? 200 : 404);
    }

    const runArtifactsListMatch = pathname.match(/^\/api\/edge\/runs\/([a-zA-Z0-9_-]{6,80})\/artifacts$/);
    if (runArtifactsListMatch && request.method === "GET") {
      const runId = runArtifactsListMatch[1];
      return jsonRes({ ok: true, runId, artifacts: this.listRunArtifacts(runId) });
    }

    const runCancelMatch = pathname.match(/^\/api\/edge\/runs\/([a-zA-Z0-9_-]{6,80})\/cancel$/);
    if (runCancelMatch && request.method === "POST") {
      const runId = runCancelMatch[1];
      const run = this.getDurableRun(runId, { includeSteps: false });
      if (!run) return jsonRes({ error: "Run not found" }, 404);
      if (run.jobId) {
        const ctrl = this.activeJobControllers.get(run.jobId);
        if (ctrl) {
          try { ctrl.abort(new Error("Cancelled by user")); } catch {}
        }
        this.sql.exec("UPDATE jobs SET status = 'cancelled', pending_tool_json = '', paused_state_json = '', updated_at = ?, updated_at_ms = ? WHERE job_id = ?", new Date().toISOString(), Date.now(), run.jobId);
      }
      const cancelled = this.cancelDurableRun(runId);
      await this.reapOrphanedRunsAndDrainQueue({ onBoot: false, launchDrained: true }).catch(() => {});
      await this.scheduleNextAlarm().catch(() => {});
      return jsonRes({ ok: true, run: cancelled });
    }

    const runPolicyNarrowMatch = pathname.match(/^\/api\/edge\/runs\/([a-zA-Z0-9_-]{6,80})\/policy\/narrow$/);
    if (runPolicyNarrowMatch && request.method === "POST") {
      const runId = runPolicyNarrowMatch[1];
      if (!VALID_RUN_ID_RE.test(runId)) return jsonRes({ error: "Invalid runId" }, 400);
      const run = this.getDurableRun(runId, { includeSteps: false });
      if (!run) return jsonRes({ error: "Run not found" }, 404);
      const body = await request.json().catch(() => ({}));
      if (body.widen === true || body.approveWiden === true || body.allowWiden === true) {
        return jsonRes({
          ok: false,
          widenedAttempted: true,
          error: "Progent policies can only be monotonically narrowed via /policy/narrow. Widening requires Passkey re-authorization.",
        }, 409);
      }
      const delta = body.delta && typeof body.delta === "object" ? body.delta : body;
      const reason = String(body.reason || "Edge HTTP API monotonic confinement").slice(0, 220);
      const out = this.narrowDurableRunProgentPolicy(runId, delta, {
        actor: "user_api",
        reason,
        round: run.currentRound || 0,
      });
      if (!out?.ok) {
        return jsonRes({
          ok: false,
          widenedAttempted: Boolean(out?.widenedAttempted),
          rejectedWidenings: out?.rejectedWidenings || [],
          error: out?.error || "Unable to narrow Progent policy.",
          policy: out?.policy || run.progentPolicy || null,
        }, out?.widenedAttempted ? 409 : 400);
      }
      return jsonRes({
        ok: true,
        runId,
        policy: out.policy,
        run: out.run,
      });
    }

    const runPolicyGetMatch = pathname.match(/^\/api\/edge\/runs\/([a-zA-Z0-9_-]{6,80})\/policy$/);
    if (runPolicyGetMatch && request.method === "GET") {
      const runId = runPolicyGetMatch[1];
      if (!VALID_RUN_ID_RE.test(runId)) return jsonRes({ error: "Invalid runId" }, 400);
      const run = this.getDurableRun(runId, { includeSteps: false });
      if (!run) return jsonRes({ error: "Run not found" }, 404);
      return jsonRes({
        ok: true,
        runId,
        policy: run.progentPolicy || normalizeProgentPolicy({ runId }, runId),
      });
    }

    const runEvidenceMatch = pathname.match(/^\/api\/edge\/runs\/([a-zA-Z0-9_-]{6,80})\/evidence$/);
    if (runEvidenceMatch && request.method === "GET") {
      const runId = runEvidenceMatch[1];
      if (!VALID_RUN_ID_RE.test(runId)) return jsonRes({ error: "Invalid runId" }, 400);
      const run = this.getDurableRun(runId, { includeSteps: false });
      if (!run) return jsonRes({ error: "Run not found" }, 404);
      const chain = this.getDurableRunEvidenceChain(runId);
      return jsonRes(chain);
    }

    const runContextGraphMatch = pathname.match(/^\/api\/edge\/runs\/([a-zA-Z0-9_-]{6,80})\/context-graph$/);
    if (runContextGraphMatch && request.method === "GET") {
      const runId = runContextGraphMatch[1];
      if (!VALID_RUN_ID_RE.test(runId)) return jsonRes({ error: "Invalid runId" }, 400);
      const ctxGraph = this.getDurableRunContextGraph(runId);
      if (!ctxGraph) return jsonRes({ error: "Run not found" }, 404);
      return jsonRes(ctxGraph);
    }

    const runFocusMemMatch = pathname.match(/^\/api\/edge\/runs\/([a-zA-Z0-9_-]{6,80})\/focus-memory$/);
    if (runFocusMemMatch && request.method === "GET") {
      const runId = runFocusMemMatch[1];
      if (!VALID_RUN_ID_RE.test(runId)) return jsonRes({ error: "Invalid runId" }, 400);
      const focusMem = this.getDurableRunFocusMemory(runId);
      if (!focusMem) return jsonRes({ error: "Run not found" }, 404);
      return jsonRes(focusMem);
    }

    const runDtocMatch = pathname.match(/^\/api\/edge\/runs\/([a-zA-Z0-9_-]{6,80})\/dtoc-placeholders$/);
    if (runDtocMatch && request.method === "GET") {
      const runId = runDtocMatch[1];
      if (!VALID_RUN_ID_RE.test(runId)) return jsonRes({ error: "Invalid runId" }, 400);
      const dtocData = this.getDurableRunDtocPlaceholders(runId);
      if (!dtocData) return jsonRes({ error: "Run not found" }, 404);
      return jsonRes(dtocData);
    }

    const runContextPilotMatch = pathname.match(/^\/api\/edge\/runs\/([a-zA-Z0-9_-]{6,80})\/context-pilot$/);
    if (runContextPilotMatch && request.method === "GET") {
      const runId = runContextPilotMatch[1];
      if (!VALID_RUN_ID_RE.test(runId)) return jsonRes({ error: "Invalid runId" }, 400);
      const ctxPilot = this.getDurableRunContextPilot(runId);
      if (!ctxPilot) return jsonRes({ error: "Run not found" }, 404);
      return jsonRes(ctxPilot);
    }

    const runRacLineageMatch = pathname.match(/^\/api\/edge\/runs\/([a-zA-Z0-9_-]{6,80})\/rac-lineage$/);
    if (runRacLineageMatch && request.method === "GET") {
      const runId = runRacLineageMatch[1];
      if (!VALID_RUN_ID_RE.test(runId)) return jsonRes({ error: "Invalid runId" }, 400);
      const racData = this.getDurableRunRacLineage(runId);
      if (!racData) return jsonRes({ error: "Run not found" }, 404);
      return jsonRes(racData);
    }

    const runGetMatch = pathname.match(/^\/api\/edge\/runs\/([a-zA-Z0-9_-]{6,80})$/);
    if (runGetMatch && request.method === "GET") {
      const run = this.getDurableRun(runGetMatch[1], { includeSteps: true });
      if (!run) return jsonRes({ error: "Run not found" }, 404);
      return jsonRes({ ok: true, ...run });
    }

    if (pathname === "/api/edge/workspace/files" && request.method === "GET") {
      const dirPath = String(url.searchParams.get("path") || ".");
      const out = await this.listWorkspaceFiles(dirPath);
      return jsonRes(out, out.ok ? 200 : 400);
    }

    if (pathname === "/api/edge/workspace/file" && request.method === "GET") {
      const filePath = String(url.searchParams.get("path") || "").trim();
      if (!filePath) return jsonRes({ error: "path is required" }, 400);
      const out = await this.readWorkspaceFile(filePath, Number(url.searchParams.get("maxChars")) || 32000);
      return jsonRes(out, out.ok ? 200 : 404);
    }

    if (pathname === "/api/edge/workspace/write" && request.method === "POST") {
      const body = await request.json().catch(() => ({}));
      const out = await this.writeWorkspaceFile(body?.path || "", body?.content ?? "");
      return jsonRes(out, out.ok ? 200 : 400);
    }

    if (pathname === "/api/edge/workspace/snapshot" && request.method === "POST") {
      const out = await this.snapshotWorkspaceToVault();
      return jsonRes(out, 200);
    }

    if (pathname === "/api/edge/workspace/taint" && request.method === "GET") {
      const wsId = String(url.searchParams.get("workspaceId") || "default").trim() || "default";
      return jsonRes(this.getWorkspaceTaintStatusSync(wsId));
    }

    if (pathname === "/api/edge/workspace/taint/clear" && request.method === "POST") {
      const body = await request.json().catch(() => ({}));
      const wsId = String(body?.workspaceId || "default").trim() || "default";
      const targetPath = String(body?.path || "").trim();
      return jsonRes(this.clearWorkspaceTaintSync(wsId, targetPath));
    }

    if (pathname === "/api/edge/workspace/provenance" && request.method === "GET") {
      const manifest = this.getWorkspaceProvenanceManifestSync();
      return jsonRes(manifest);
    }

    if (pathname === "/api/edge/workspace/endorse" && request.method === "POST") {
      const body = await request.json().catch(() => ({}));
      const targetPath = String(body?.path || "").trim();
      if (!targetPath) return jsonRes({ error: "path is required" }, 400);
      const out = this.endorseWorkspaceArtifactSync(targetPath, {
        endorsementId: String(body?.endorsementId || `manual_${Date.now()}`),
        endorsedBy: String(body?.endorsedBy || "passkey_hitl"),
      });
      if (!out.ok) return jsonRes(out, out.tampered ? 409 : 404);
      return jsonRes(out);
    }

    if (pathname === "/api/edge/workspace/run" && request.method === "POST") {
      const body = await request.json().catch(() => ({}));
      const toolName = body?.language === "javascript" ? "wasm_run_js" : "wasm_run_python";
      const out = await this.executeWorkerSandboxTool(toolName, body || {});
      return jsonRes(out.sanitized, out.sanitized?.ok ? 200 : 400);
    }

    if (pathname === "/internal/cron-brief" && request.method === "POST") {
      const res = await this.runCronDailyBrief();
      return jsonRes(res);
    }

    return jsonRes({ error: "Not Found" }, 404);
  }
}
