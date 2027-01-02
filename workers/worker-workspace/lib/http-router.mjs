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
  randomTokenBase64Url,
} from "../../../web/lib/duet-core.mjs";
import {
  DEFAULT_MAX_RUN_STEPS,
  DEFAULT_RUN_SLICE_ROUNDS,
  clampMaxRunSteps,
  clampSliceRounds,
} from "../../../web/lib/run-state-core.mjs";
import {
  validateAndAuthorizeToolApprovalCore,
} from "../../../web/lib/agent-runtime-core.mjs";
import {
  DEFAULT_FALLBACK_TEXT_MODELS,
  DEFAULT_PRIMARY_TEXT_MODEL,
} from "../../../web/lib/gemini-cascade-core.mjs";
import {
  addIfcDeclassificationToState,
  addIfcEndorsementToState,
  buildIfcDeclassificationRecord,
  buildIfcEndorsementRecord,
  normalizeRunIfcState,
} from "../../../web/lib/fides-ifc-core.mjs";
import {
  sanitizeTenantId,
} from "../../../web/lib/tenancy-core.mjs";
import {
  createSyncAndChatRouteHandler,
} from "./http-router-sync-and-chats.mjs";
import {
  createMcpAndRoutineRouteHandler,
} from "./http-router-mcp-and-routines.mjs";
import {
  createProactiveAndIngestRouteHandler,
} from "./http-router-proactive-and-ingest.mjs";
import {
  createWorkspaceAndBrowserRouteHandler,
} from "./http-router-workspace-and-browser.mjs";
import {
  createRunsAndSandboxRouteHandler,
} from "./http-router-runs-and-sandbox.mjs";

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
  buildTutorSystemInstruction,
  streamGeminiJob,
}) {
  const handleSyncAndChatRoutes = createSyncAndChatRouteHandler({
    ARTIFACT_OFFLOAD_THRESHOLD_BYTES,
    enc,
    makeUid,
    jsonRes,
    callB2Vault,
  });
  const handleMcpAndRoutineRoutes = createMcpAndRoutineRouteHandler({
    EDGE_BUILTIN_MCP_ID,
    collectGeminiKeys,
    jsonRes,
  });
  const handleProactiveAndIngestRoutes = createProactiveAndIngestRouteHandler({
    constantTimeEqual,
    jsonRes,
  });
  const handleWorkspaceAndBrowserRoutes = createWorkspaceAndBrowserRouteHandler({
    fetchWorkerPublicHtml,
    jsonRes,
    callB2Vault,
  });
  const handleRunsAndSandboxRoutes = createRunsAndSandboxRouteHandler({
    VALID_RUN_ID_RE,
    enc,
    collectGeminiKeys,
    jsonRes,
  });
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
    const url = new URL(request.url);
    const pathname = url.pathname;
    const skipEagerVaultLoad =
      pathname.startsWith("/api/edge/auth/") ||
      pathname === "/api/edge/ws" ||
      pathname === "/api/edge/ws-ticket" ||
      pathname === "/api/edge/health" ||
      pathname === "/api/project/health";
    if (!skipEagerVaultLoad) {
      await Promise.all([
        this.loadWorkspaceVaultAsync().catch(() => {}),
        this.loadCredentialVaultAsync().catch(() => {}),
      ]);
    }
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

    const isSecureReq = url.protocol === "https:" || url.hostname === "localhost" || url.hostname === "127.0.0.1";
    const allowedOriginsList = Array.from(
      new Set([
        url.origin,
        ...DEFAULT_ALLOWED_ORIGINS,
        ...String(this.env.ALLOWED_ORIGINS || "").split(/[\s,]+/).filter(Boolean),
      ])
    );
    const reqOriginHeader = String(request.headers.get("Origin") || "").trim();
    const isAllowedCustomOrigin = (orig) => {
      if (!orig) return false;
      const lower = orig.toLowerCase();
      if (allowedOriginsList.some((a) => String(a || "").trim().toLowerCase() === lower)) return true;
      return /^https:\/\/ais-(dev|pre)-[a-z0-9-]+\.[a-z0-9.-]+$/i.test(orig);
    };
    let validatedOriginHostname = "";
    if (reqOriginHeader && isAllowedCustomOrigin(reqOriginHeader)) {
      if (!allowedOriginsList.includes(reqOriginHeader)) {
        allowedOriginsList.push(reqOriginHeader);
      }
      try {
        validatedOriginHostname = new URL(reqOriginHeader).hostname.toLowerCase();
      } catch (err) {
        console.warn("[worker-http] origin parse skipped:", err?.message || err);
      }
    }
    const rpIdDefault = validatedOriginHostname || url.hostname;
    const expectedRpIds = Array.from(new Set([rpIdDefault, url.hostname, "localhost", "127.0.0.1"].filter(Boolean)));
    const hasOriginOrReferer = Boolean(request.headers.get("Origin") || request.headers.get("Referer"));
    const checkRequestOriginIfBrowser = () => {
      if (!hasOriginOrReferer) return { ok: true };
      return verifyCookieRequestOrigin(request.headers, allowedOriginsList);
    };

    try {
    // Auth & Passkey endpoints (public entrypoints + session-authenticated passkey management)
    if (pathname === "/api/edge/auth/status" && request.method === "GET") {
      const hasEnvSecret = Boolean(String(this.env.WORKSPACE_AUTH_SECRET || "").trim());
      const passcodeHash = this.getMeta("passcodeHash", "");
      const passkeyCount = this.getPasskeyCount();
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
        runtime: "cloudflare",
        workspaceId: this.workspaceId || "default-workspace",
        authenticated,
        method,
        expiresAtMs,
        needsBootstrap: !hasEnvSecret && !passcodeHash && passkeyCount === 0,
        passkeyCount,
      });
    }

    if (pathname === "/api/edge/auth/bootstrap" && request.method === "POST") {
      const originCheck = checkRequestOriginIfBrowser();
      if (!originCheck.ok) return jsonRes({ error: "Invalid request origin." }, 403);
      const hasEnvSecret = Boolean(String(this.env.WORKSPACE_AUTH_SECRET || "").trim());
      if (hasEnvSecret || this.getMeta("passcodeHash", "") || this.getPasskeyCount() > 0) {
        return jsonRes({ error: "Workspace owner is already configured. Please sign in." }, 409);
      }
      const body = await request.json().catch(() => ({}));
      const passcode = String(body.passcode || "");
      if (passcode.length < 6) return jsonRes({ error: "Passcode must be at least 6 characters." }, 400);
      const hash = await hashPasscode(passcode);
      this.setMeta("passcodeHash", hash);
      const sess = await issueSessionCookie("passcode", body.label || "Initial Browser");
      return new Response(
        JSON.stringify({ ok: true, authenticated: true, method: "passcode", expiresAtMs: sess.expiresAtMs, sessionToken: sess.token }),
        {
          status: 201,
          headers: { "Content-Type": "application/json; charset=utf-8", "Cache-Control": "no-store", "Set-Cookie": sess.cookieHeader },
        }
      );
    }

    if (pathname === "/api/edge/auth/passkey/bootstrap-options" && request.method === "POST") {
      const originCheck = checkRequestOriginIfBrowser();
      if (!originCheck.ok) return jsonRes({ error: "Invalid request origin." }, 403);
      const hasEnvSecret = Boolean(String(this.env.WORKSPACE_AUTH_SECRET || "").trim());
      if (hasEnvSecret || this.getMeta("passcodeHash", "") || this.getPasskeyCount() > 0) {
        return jsonRes({ error: "Workspace owner is already configured. Please sign in." }, 409);
      }
      const body = await request.json().catch(() => ({}));
      const attachment = body.attachment === "any" ? "any" : "platform";
      const requireUserVerification = attachment === "platform" || body.userVerification === "required";
      const challenge = randomTokenBase64Url(32);
      const userHandle = randomTokenBase64Url(16);
      const nowMs = Date.now();
      this.sql.exec("DELETE FROM auth_challenges WHERE expires_at_ms < ?", nowMs);
      this.sql.exec(
        "INSERT INTO auth_challenges (challenge, kind, expires_at_ms, meta_json) VALUES (?, 'bootstrap_register', ?, ?)",
        challenge,
        nowMs + 180_000,
        JSON.stringify({ userHandle, attachment, requireUserVerification })
      );
      return jsonRes({
        ok: true,
        challenge,
        rp: { id: rpIdDefault, name: "AI KB — SBI PO 2027" },
        user: { id: userHandle, name: "owner@ai-kb", displayName: "Study Owner" },
        pubKeyCredParams: [
          { type: "public-key", alg: -7 },
          { type: "public-key", alg: -257 },
        ],
        authenticatorSelection: {
          ...(attachment === "platform" ? { authenticatorAttachment: "platform" } : {}),
          residentKey: "preferred",
          userVerification: requireUserVerification ? "required" : "preferred",
        },
        timeout: 60000,
        excludeCredentials: [],
      });
    }

    if (pathname === "/api/edge/auth/passkey/bootstrap-verify" && request.method === "POST") {
      const originCheck = checkRequestOriginIfBrowser();
      if (!originCheck.ok) return jsonRes({ error: "Invalid request origin." }, 403);
      const body = await request.json().catch(() => ({}));
      const challenge = String(body.challenge || "").trim();
      const chRows = this.sql
        .exec("SELECT meta_json FROM auth_challenges WHERE challenge = ? AND kind = 'bootstrap_register' AND expires_at_ms >= ?", challenge, Date.now())
        .toArray();
      if (!chRows.length) return jsonRes({ error: "Expired or invalid fingerprint setup challenge." }, 400);
      this.sql.exec("DELETE FROM auth_challenges WHERE challenge = ?", challenge);
      let meta = {};
      try {
        meta = JSON.parse(chRows[0].meta_json || "{}");
      } catch (err) {
        console.warn("[worker-http] bootstrap challenge meta parse:", err?.message || err);
      }
      const userHandle = String(meta.userHandle || "owner");
      const attachment = meta.attachment === "any" ? "any" : "platform";
      const requireUserVerification = Boolean(meta.requireUserVerification || attachment === "platform");
      const resp = body.response || {};
      const ver = await verifyPasskeyRegistrationResponse({
        clientDataJSONB64U: resp.clientDataJSON,
        attestationObjectB64U: resp.attestationObject,
        expectedChallenge: challenge,
        expectedOrigins: allowedOriginsList,
        expectedRpIds,
        requireUserVerification,
      });
      if (!ver.ok) return jsonRes({ error: ver.error || "Fingerprint verification failed." }, 400);
      const hasEnvSecret = Boolean(String(this.env.WORKSPACE_AUTH_SECRET || "").trim());
      if (hasEnvSecret || this.getMeta("passcodeHash", "") || this.getPasskeyCount() > 0) {
        return jsonRes({ error: "Workspace owner is already configured. Please sign in." }, 409);
      }
      const transports = Array.isArray(resp.transports) ? resp.transports : attachment === "platform" ? ["internal"] : [];
      const defaultLabel = attachment === "platform" ? "This Device Fingerprint" : "Security Passkey";
      const label = String(body.label || defaultLabel).trim().slice(0, 64) || defaultLabel;
      const nowIso = new Date().toISOString();
      this.sql.exec(
        `INSERT INTO passkeys (
          credential_id, user_handle, label, public_key_spki, algorithm, sign_count,
          transports_json, attachment, user_verified, require_user_verification, created_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        ver.credentialId,
        userHandle,
        label,
        ver.publicKeySpki,
        ver.algorithm,
        ver.signCount,
        JSON.stringify(transports),
        attachment,
        ver.userVerified ? 1 : 0,
        requireUserVerification ? 1 : 0,
        nowIso
      );
      const sess = await issueSessionCookie("passkey", label);
      return new Response(
        JSON.stringify({
          ok: true,
          authenticated: true,
          method: "passkey",
          expiresAtMs: sess.expiresAtMs,
          sessionToken: sess.token,
          passkey: {
            id: ver.credentialId,
            label,
            attachment,
            userVerified: Boolean(ver.userVerified),
            transports,
            createdAt: nowIso,
          },
        }),
        {
          status: 201,
          headers: { "Content-Type": "application/json; charset=utf-8", "Cache-Control": "no-store", "Set-Cookie": sess.cookieHeader },
        }
      );
    }

    if (pathname === "/api/edge/auth/login" && request.method === "POST") {
      const originCheck = checkRequestOriginIfBrowser();
      if (!originCheck.ok) return jsonRes({ error: "Invalid request origin." }, 403);
      const body = await request.json().catch(() => ({}));
      const passcode = String(body.passcode || "");
      const envSecret = String(this.env.WORKSPACE_AUTH_SECRET || "").trim();
      const storedHash = this.getMeta("passcodeHash", "");
      if (!envSecret && !storedHash) {
        if (this.getPasskeyCount() > 0) {
          return jsonRes(
            {
              error: "No backup passcode is set for this workspace yet. Sign in with your enrolled fingerprint or passkey, then add a backup passcode.",
              needsBootstrap: false,
            },
            400
          );
        }
        return jsonRes({ error: "Workspace not initialized yet. Claim passcode first.", needsBootstrap: true }, 400);
      }
      const valid = envSecret ? await constantTimeEqual(passcode, envSecret) : await verifyPasscodeHash(passcode, storedHash);
      if (!valid) return jsonRes({ error: "Incorrect workspace passcode." }, 401);
      const sess = await issueSessionCookie("passcode", body.label || "Browser Session");
      return new Response(
        JSON.stringify({ ok: true, authenticated: true, method: "passcode", expiresAtMs: sess.expiresAtMs, sessionToken: sess.token }),
        {
          status: 200,
          headers: { "Content-Type": "application/json; charset=utf-8", "Cache-Control": "no-store", "Set-Cookie": sess.cookieHeader },
        }
      );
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
          "Set-Cookie": formatSessionCookieHeader("", { clear: true, isSecure: isSecureReq }),
        },
      });
    }

    if (pathname === "/api/edge/auth/passkey/login-options" && request.method === "POST") {
      const body = await request.json().catch(() => ({}));
      const requestedUv = body.userVerification === "required" ? "required" : "preferred";
      const challenge = randomTokenBase64Url(32);
      const nowMs = Date.now();
      this.sql.exec("DELETE FROM auth_challenges WHERE expires_at_ms < ?", nowMs);
      this.sql.exec(
        "INSERT INTO auth_challenges (challenge, kind, expires_at_ms, meta_json) VALUES (?, 'login', ?, ?)",
        challenge,
        nowMs + 180_000,
        JSON.stringify({ requireUserVerification: requestedUv === "required" })
      );
      const creds = this.sql.exec("SELECT credential_id, transports_json FROM passkeys").toArray();
      return jsonRes({
        ok: true,
        challenge,
        rpId: rpIdDefault,
        userVerification: requestedUv,
        timeout: 60000,
        allowCredentials: creds.map((c) => {
          let transports = [];
          try {
            transports = JSON.parse(c.transports_json || "[]");
          } catch (err) {
            console.warn("[worker-http] passkey transports parse:", err?.message || err);
          }
          return { id: c.credential_id, type: "public-key", ...(transports.length ? { transports } : {}) };
        }),
      });
    }

    if (pathname === "/api/edge/auth/passkey/login-verify" && request.method === "POST") {
      const originCheck = checkRequestOriginIfBrowser();
      if (!originCheck.ok) return jsonRes({ error: "Invalid request origin." }, 403);
      const body = await request.json().catch(() => ({}));
      const credentialId = String(body.id || body.rawId || "").trim();
      const challenge = String(body.challenge || "").trim();
      const chRows = this.sql.exec("SELECT * FROM auth_challenges WHERE challenge = ? AND kind = 'login' AND expires_at_ms >= ?", challenge, Date.now()).toArray();
      if (!chRows.length) return jsonRes({ error: "Expired or invalid passkey challenge." }, 400);
      this.sql.exec("DELETE FROM auth_challenges WHERE challenge = ?", challenge);
      let chMeta = {};
      try {
        chMeta = JSON.parse(chRows[0].meta_json || "{}");
      } catch (err) {
        console.warn("[worker-http] login challenge meta parse:", err?.message || err);
      }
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
        expectedRpIds,
        publicKeySpki: pk.public_key_spki,
        algorithm: Number(pk.algorithm || -7),
        previousSignCount: Number(pk.sign_count || 0),
        requireUserVerification: Boolean(chMeta.requireUserVerification || pk.require_user_verification),
      });
      if (!ver.ok) return jsonRes({ error: ver.error || "Passkey assertion failed." }, 401);
      this.sql.exec(
        "UPDATE passkeys SET sign_count = ?, user_verified = CASE WHEN ? = 1 THEN 1 ELSE user_verified END WHERE credential_id = ?",
        ver.signCount,
        ver.userVerified ? 1 : 0,
        credentialId
      );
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

    // Authenticated passkey enrollment, passcode backup & listing endpoints
    if (pathname === "/api/edge/auth/passcode" && request.method === "POST") {
      const body = await request.json().catch(() => ({}));
      const passcode = String(body.passcode || "");
      if (passcode.length < 6) {
        return jsonRes({ error: "Passcode must be at least 6 characters." }, 400);
      }
      const hash = await hashPasscode(passcode);
      this.setMeta("passcodeHash", hash);
      return jsonRes({ ok: true });
    }

    if (pathname === "/api/edge/auth/passkeys" && request.method === "GET") {
      const rows = this.sql
        .exec("SELECT credential_id, label, algorithm, transports_json, attachment, user_verified, created_at FROM passkeys ORDER BY created_at DESC")
        .toArray();
      return jsonRes({
        ok: true,
        passkeys: rows.map((r) => {
          let transports = [];
          try {
            transports = JSON.parse(r.transports_json || "[]");
          } catch (err) {
            console.warn("[worker-http] passkey list transports parse:", err?.message || err);
          }
          return {
            id: r.credential_id,
            label: r.label,
            algorithm: Number(r.algorithm),
            attachment: String(r.attachment || (transports.includes("internal") ? "platform" : "any")),
            userVerified: Boolean(r.user_verified),
            transports,
            createdAt: r.created_at,
          };
        }),
      });
    }

    if (pathname === "/api/edge/auth/passkey/register-options" && request.method === "POST") {
      const body = await request.json().catch(() => ({}));
      const attachment = body.attachment === "any" ? "any" : "platform";
      const requireUserVerification = attachment === "platform" || body.userVerification === "required";
      const challenge = randomTokenBase64Url(32);
      const nowMs = Date.now();
      const userHandle = randomTokenBase64Url(16);
      this.sql.exec("DELETE FROM auth_challenges WHERE expires_at_ms < ?", nowMs);
      this.sql.exec(
        "INSERT INTO auth_challenges (challenge, kind, expires_at_ms, meta_json) VALUES (?, 'register', ?, ?)",
        challenge,
        nowMs + 180_000,
        JSON.stringify({ userHandle, attachment, requireUserVerification })
      );
      const existing = this.sql.exec("SELECT credential_id, transports_json FROM passkeys").toArray();
      return jsonRes({
        ok: true,
        challenge,
        rp: { id: rpIdDefault, name: "AI KB — SBI PO 2027" },
        user: { id: userHandle, name: "owner@ai-kb", displayName: "Study Owner" },
        pubKeyCredParams: [
          { type: "public-key", alg: -7 },
          { type: "public-key", alg: -257 },
        ],
        authenticatorSelection: {
          ...(attachment === "platform" ? { authenticatorAttachment: "platform" } : {}),
          residentKey: "preferred",
          userVerification: requireUserVerification ? "required" : "preferred",
        },
        timeout: 60000,
        excludeCredentials: existing.map((c) => {
          let transports = [];
          try {
            transports = JSON.parse(c.transports_json || "[]");
          } catch (err) {
            console.warn("[worker-http] register exclude transports parse:", err?.message || err);
          }
          return { id: c.credential_id, type: "public-key", ...(transports.length ? { transports } : {}) };
        }),
      });
    }

    if (pathname === "/api/edge/auth/passkey/register-verify" && request.method === "POST") {
      const body = await request.json().catch(() => ({}));
      const challenge = String(body.challenge || "").trim();
      const chRows = this.sql.exec("SELECT meta_json FROM auth_challenges WHERE challenge = ? AND kind = 'register' AND expires_at_ms >= ?", challenge, Date.now()).toArray();
      if (!chRows.length) return jsonRes({ error: "Expired or invalid registration challenge." }, 400);
      this.sql.exec("DELETE FROM auth_challenges WHERE challenge = ?", challenge);
      let meta = {};
      try {
        meta = JSON.parse(chRows[0].meta_json || "{}");
      } catch (err) {
        console.warn("[worker-http] register challenge meta parse:", err?.message || err);
      }
      const userHandle = String(meta.userHandle || "owner");
      const attachment = meta.attachment === "any" ? "any" : "platform";
      const requireUserVerification = Boolean(meta.requireUserVerification || attachment === "platform");
      const resp = body.response || {};
      const ver = await verifyPasskeyRegistrationResponse({
        clientDataJSONB64U: resp.clientDataJSON,
        attestationObjectB64U: resp.attestationObject,
        expectedChallenge: challenge,
        expectedOrigins: allowedOriginsList,
        expectedRpIds,
        requireUserVerification,
      });
      if (!ver.ok) return jsonRes({ error: ver.error || "Passkey registration failed." }, 400);
      const transports = Array.isArray(resp.transports) ? resp.transports : attachment === "platform" ? ["internal"] : [];
      const defaultLabel = attachment === "platform" ? "This Device Fingerprint" : "Passkey Device";
      const label = String(body.label || defaultLabel).trim().slice(0, 64) || defaultLabel;
      const nowIso = new Date().toISOString();
      this.sql.exec(
        `INSERT INTO passkeys (
          credential_id, user_handle, label, public_key_spki, algorithm, sign_count,
          transports_json, attachment, user_verified, require_user_verification, created_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        ver.credentialId,
        userHandle,
        label,
        ver.publicKeySpki,
        ver.algorithm,
        ver.signCount,
        JSON.stringify(transports),
        attachment,
        ver.userVerified ? 1 : 0,
        requireUserVerification ? 1 : 0,
        nowIso
      );
      return jsonRes(
        {
          ok: true,
          passkey: {
            id: ver.credentialId,
            label,
            attachment,
            userVerified: Boolean(ver.userVerified),
            transports,
            createdAt: nowIso,
          },
        },
        201
      );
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

    const syncChatRes = await handleSyncAndChatRoutes.call(this, request, url, pathname);
    if (syncChatRes) return syncChatRes;

    // Foreground SSE chat streaming (/api/edge/chat & /api/project/chat)
    const isForegroundChat = (pathname === "/api/edge/chat" || pathname === "/api/project/chat") && request.method === "POST";
    if (isForegroundChat) {
      if (!collectGeminiKeys(this.env).length) {
        return jsonRes({ error: "GEMINI_API_KEY is not configured on Worker 1", code: "MISSING_API_KEY" }, 503);
      }
      if (typeof streamGeminiJob !== "function") {
        return jsonRes({ error: "Foreground streaming is not available on this worker." }, 501);
      }
      const body = await request.json().catch(() => null);
      if (!body || typeof body !== "object") {
        return jsonRes({ error: "Invalid JSON body" }, 400);
      }
      const rawInputMsgs = Array.isArray(body.messages)
        ? body.messages
        : (Array.isArray(body.contents) ? body.contents : []);
      const contents = [];
      let totalChars = 0;
      const MAX_CHAT_CHARS = 180_000;
      for (const m of rawInputMsgs.slice(-40)) {
        if (!m || typeof m !== "object") continue;
        const role = m.role === "model" || m.role === "assistant" ? "model" : "user";
        const parts = [];
        if (Array.isArray(m.parts)) {
          for (const p of m.parts.slice(0, 8)) {
            if (p && typeof p.text === "string" && p.text.trim()) {
              const clipped = p.text.slice(0, 60_000);
              if (totalChars + clipped.length <= MAX_CHAT_CHARS) {
                parts.push({ text: clipped });
                totalChars += clipped.length;
              }
            }
          }
        } else if (typeof m.text === "string" && m.text.trim()) {
          const clipped = m.text.slice(0, 60_000);
          if (totalChars + clipped.length <= MAX_CHAT_CHARS) {
            parts.push({ text: clipped });
            totalChars += clipped.length;
          }
        }
        if (parts.length) contents.push({ role, parts });
      }
      if (!contents.length) {
        return jsonRes({ error: "messages array is required" }, 400);
      }

      const activePack = this.getActiveDomainPack(request.headers.get("x-domain-pack-id") || body.domainPackId || "");
      const systemInstruction = typeof buildTutorSystemInstruction === "function"
        ? buildTutorSystemInstruction({
          instructions: String(body.instructions || "").slice(0, 12_000),
          projectMemory: String(body.projectMemory || "").slice(0, 12_000),
          sources: Array.isArray(body.sources) ? body.sources.slice(0, 24) : [],
          threadRole: body.role === "side" ? "side" : "worker",
          preferArtifact: Boolean(body.preferArtifact),
          toolsEnabled: false,
          activePack,
        })
        : String(body.instructions || "").slice(0, 12_000);

      const primaryModel = String(body.primaryModel || body.model || DEFAULT_PRIMARY_TEXT_MODEL).trim().slice(0, 80) || DEFAULT_PRIMARY_TEXT_MODEL;
      const fallbackModels = Array.isArray(body.fallbackModels) && body.fallbackModels.length
        ? body.fallbackModels.map((m) => String(m || "").trim().slice(0, 80)).filter(Boolean).slice(0, 4)
        : DEFAULT_FALLBACK_TEXT_MODELS;
      const requestedThinkingLevel = String(body.thinkingLevel || "HIGH").trim().toUpperCase().slice(0, 16) || "HIGH";
      const workerOffset = Math.abs(Number(this.nextKeyOffset || 0));
      this.nextKeyOffset = (workerOffset + 1) % 64;

      const redactKeyText = (msg) =>
        String(msg || "Gemini streaming error")
          .replace(/([?&]key=)[^&\s]+/gi, "$1[redacted]")
          .slice(0, 400);

      let streamClosed = false;
      const stream = new ReadableStream({
        cancel: () => {
          streamClosed = true;
        },
        start: async (controller) => {
          const send = (payload) => {
            if (streamClosed || request.signal?.aborted) return;
            try {
              controller.enqueue(enc.encode(`data: ${JSON.stringify(payload)}\n\n`));
            } catch (enqueueErr) {
              streamClosed = true;
              void enqueueErr;
            }
          };
          try {
            const result = await streamGeminiJob({
              env: this.env,
              contents,
              systemInstruction,
              primaryModel,
              fallbackModels,
              requestedThinkingLevel,
              workerOffset,
              signal: request.signal,
              onMeta: (meta) => send({ meta }),
              onChunk: (chunk) => send({ chunk }),
            });
            send({ done: true, model: result?.model || primaryModel });
          } catch (err) {
            if (!request.signal?.aborted) {
              send({ error: redactKeyText(err?.message || err), done: true });
            }
          } finally {
            if (!streamClosed) {
              streamClosed = true;
              try {
                controller.close();
              } catch (closeErr) {
                void closeErr;
              }
            }
          }
        },
      });

      return new Response(stream, {
        status: 200,
        headers: {
          "Content-Type": "text/event-stream; charset=utf-8",
          "Cache-Control": "no-cache, no-transform",
          "Connection": "keep-alive",
          "X-Accel-Buffering": "no",
        },
      });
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
          this.verifyActionApprovalPasskey(url, allowedOriginsList, assertion, {
            ...(expectedMeta || {}),
            expectedRpIds,
          }),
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

    const mcpRoutineRes = await handleMcpAndRoutineRoutes.call(this, request, url, pathname);
    if (mcpRoutineRes) return mcpRoutineRes;

    const proactiveIngestRes = await handleProactiveAndIngestRoutes.call(this, request, url, pathname);
    if (proactiveIngestRes) return proactiveIngestRes;

    const wsBrowserRes = await handleWorkspaceAndBrowserRoutes.call(this, request, url, pathname);
    if (wsBrowserRes) return wsBrowserRes;

    const runsSandboxRes = await handleRunsAndSandboxRoutes.call(this, request, url, pathname);
    if (runsSandboxRes) return runsSandboxRes;

    return jsonRes({ error: "Not Found" }, 404);
    } catch (err) {
      console.error("[worker-http] Unhandled route error:", err?.stack || err?.message || err);
      return jsonRes({ error: String(err?.message || "Workspace request failed.") }, Number(err?.status) || 500);
    }
  }
}
