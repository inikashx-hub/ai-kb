import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import express from "express";

import {
  buildCredentialFillToolResult,
  deleteCredentialEntryFromVault,
  extractOriginSafe,
  generateTotpCode,
  isOriginAllowedForCredential,
  isValidBase32TotpSeed,
  listConnectItems,
  listRedactedCredentialEntries,
  maskUsernameHint,
  normalizeAllowedOrigins,
  parseOpReference,
  redactCredentialEntryForClient,
  resolveConnectItemCredentials,
  upsertCredentialEntryInVault,
} from "../web/lib/credential-vault-core.mjs";
import {
  WORKSPACE_TOKEN_AUTO_REFRESH_WINDOW_MS,
  createEmptyWorkspaceVault,
  needsVaultTokenRefresh,
  normalizeWorkspaceVaultStore,
  refreshGoogleOAuthAccessToken,
  summarizeVaultSlotStatuses,
  upsertVaultSlotRecords,
} from "../web/lib/workspace-vault-core.mjs";
import { createEdgeStateCore } from "../web/lib/edge-storage-core.mjs";
import {
  decryptSecretPayloadAsync,
  encryptSecretPayloadAsync,
  isEncryptedSecretEnvelope,
} from "../web/lib/security-core.mjs";
import {
  HARD_BLOCK_CATEGORIES,
  classifyHardBlockedAction,
  evaluateStandingRules,
} from "../web/lib/standing-rules-core.mjs";
import {
  buildWebCredentialApprovalRequest,
  isWebCredentialTool,
} from "../web/lib/web-runner-core.mjs";
import { doesApprovalRequireInput } from "../web/lib/duet-core.mjs";
import {
  buildGoogleWorkspaceOAuthStart,
  consumeOAuthState,
  exchangeGoogleWorkspaceOAuthCode,
  getGoogleWorkspaceOAuthStatus,
  renderOAuthCallbackHtml,
} from "../server-oauth-mcp.mjs";
import { createLocalEdgeRouter } from "../server-edge.mjs";
import { createBrowserSessionRuntime } from "../server-browser.mjs";

test("credential-vault-core: enforces strict origins, masks hints, and computes RFC 6238 TOTP", async () => {
  // Wildcard & non-http origins rejected
  assert.deepEqual(
    normalizeAllowedOrigins([
      "https://*.example.com",
      "javascript:alert(1)",
      "https://portal.university.edu/login?next=/home",
      "http://localhost:8080/signin",
    ]),
    ["https://portal.university.edu", "http://localhost:8080"]
  );
  assert.equal(extractOriginSafe("https://user:pass@portal.edu/"), "");
  assert.equal(
    isOriginAllowedForCredential("https://portal.university.edu/sso", ["https://portal.university.edu"]),
    true
  );
  assert.equal(
    isOriginAllowedForCredential("https://evil-portal.university.edu/sso", ["https://portal.university.edu"]),
    false
  );
  assert.equal(
    isOriginAllowedForCredential("https://portal.university.edu:8443/sso", ["https://portal.university.edu"]),
    false
  );

  // Username masking & op:// reference parsing
  assert.equal(maskUsernameHint("alice.student@university.edu"), "al***@university.edu");
  assert.deepEqual(parseOpReference("op://Private Vault/Portal/TOTP"), {
    valid: true,
    vault: "Private Vault",
    item: "Portal",
    section: "",
    field: "TOTP",
  });
  assert.equal(parseOpReference("not-an-op-ref").valid, false);

  // RFC 6238 SHA-1 vector with ASCII "12345678901234567890" -> Base32 "GEZDGNBVGY3TQOJQGEZDGNBVGY3TQOJQ" at t=59s -> 287082 (6 digits)
  assert.equal(isValidBase32TotpSeed("JBSWY3DPEHPK3PXP"), true);
  assert.equal(isValidBase32TotpSeed("BAD!189"), false);
  const otp = await generateTotpCode("GEZDGNBVGY3TQOJQGEZDGNBVGY3TQOJQ", {
    nowMs: 59_000,
    periodSec: 30,
    digits: 6,
  });
  assert.equal(otp.code, "287082");
  assert.equal(otp.validForSec, 1);
});

test("credential-vault-core: AES-256-GCM encryption + zero-exposure redaction guarantees", async () => {
  const secret = "test-cred-vault-secret-32-chars!!";
  const up = upsertCredentialEntryInVault(null, {
    label: "SBI Study Portal",
    allowedOrigins: ["https://portal.sbi.edu"],
    username: "student.quant@sbi.edu",
    password: "SuperSecretPassword!99",
    totpSecret: "JBSWY3DPEHPK3PXP",
  });
  assert.equal(up.ok, true);
  assert.equal(up.redacted.hasUsername, true);
  assert.equal(up.redacted.hasPassword, true);
  assert.equal(up.redacted.hasTotp, true);
  assert.equal(up.redacted.usernameHint, "st***@sbi.edu");

  const sealed = await encryptSecretPayloadAsync(up.vault, secret);
  assert.equal(isEncryptedSecretEnvelope(sealed), true);
  assert.equal(sealed.includes("SuperSecretPassword"), false);
  assert.equal(sealed.includes("JBSWY3DPEHPK3PXP"), false);

  const unsealed = await decryptSecretPayloadAsync(sealed, secret);
  const redactedList = listRedactedCredentialEntries(unsealed, { targetUrl: "https://portal.sbi.edu/login" });
  assert.equal(redactedList.length, 1);
  const serializedClient = JSON.stringify(redactCredentialEntryForClient(unsealed.entries[0]));
  assert.equal(serializedClient.includes("SuperSecretPassword"), false);
  assert.equal(serializedClient.includes("JBSWY3DPEHPK3PXP"), false);
  assert.equal(serializedClient.includes("student.quant@sbi.edu"), false);

  // Filtered out when targetUrl is another origin
  assert.equal(listRedactedCredentialEntries(unsealed, { targetUrl: "https://phish.sbi.edu/login" }).length, 0);

  // Tool output sent back to Gemini context contains ZERO secrets
  const toolOut = buildCredentialFillToolResult({
    ok: true,
    entry: unsealed.entries[0],
    origin: "https://portal.sbi.edu",
    fieldsInjected: ["username", "password", "totp"],
    totpGenerated: true,
  });
  const toolOutJson = JSON.stringify(toolOut);
  assert.equal(toolOutJson.includes("SuperSecretPassword"), false);
  assert.equal(toolOutJson.includes("JBSWY3DPEHPK3PXP"), false);
  assert.equal(toolOut.zeroExposure, true);
  assert.deepEqual(toolOut.fieldsInjected, ["username", "password", "totp"]);

  // Delete removes entry cleanly
  const del = deleteCredentialEntryFromVault(unsealed, up.entry.id);
  assert.equal(del.removed, true);
  assert.equal(del.vault.entries.length, 0);
});

test("credential-vault-core: 1Password Connect REST API list & otpauth TOTP resolution", async () => {
  const mockFetch = async url => {
    if (String(url).endsWith("/v1/vaults")) {
      return new Response(JSON.stringify([{ id: "v1", name: "Personal" }]), { status: 200 });
    }
    if (String(url).endsWith("/v1/vaults/v1/items")) {
      return new Response(
        JSON.stringify([
          {
            id: "item-1",
            title: "University SSO",
            category: "LOGIN",
            urls: [{ href: "https://sso.uni.edu/auth" }],
          },
        ]),
        { status: 200 }
      );
    }
    if (String(url).endsWith("/v1/vaults/v1/items/item-1")) {
      return new Response(
        JSON.stringify({
          id: "item-1",
          fields: [
            { purpose: "USERNAME", value: "uni.user@uni.edu" },
            { purpose: "PASSWORD", type: "CONCEALED", value: "OnePassSecret#42" },
            { purpose: "OTP", type: "OTP", value: "otpauth://totp/Uni?secret=JBSWY3DPEHPK3PXP" },
          ],
        }),
        { status: 200 }
      );
    }
    return new Response("Not Found", { status: 404 });
  };

  const items = await listConnectItems({
    host: "https://connect.internal.example",
    token: "connect-tok",
    fetchImpl: mockFetch,
  });
  assert.equal(items.length, 1);
  assert.deepEqual(items[0].allowedOrigins, ["https://sso.uni.edu"]);

  const resolved = await resolveConnectItemCredentials({
    host: "https://connect.internal.example",
    token: "connect-tok",
    reference: "op://Personal/University SSO/password",
    fetchImpl: mockFetch,
  });
  assert.equal(resolved.username, "uni.user@uni.edu");
  assert.equal(resolved.password, "OnePassSecret#42");
  assert.match(resolved.totpCode, /^\d{6}$/);
});

test("standing-rules & web-runner: browser_request_credential_fill is hard-blocked under 'credential' and never auto-approved", () => {
  assert.equal(isWebCredentialTool("browser_request_credential_fill"), true);
  assert.equal(HARD_BLOCK_CATEGORIES.some(c => c.id === "credential"), true);
  assert.equal(doesApprovalRequireInput({ category: "credential_injection" }), true);

  const cat = classifyHardBlockedAction("browser_request_credential_fill", {}, { category: "credential_injection" });
  assert.equal(cat.category, "credential");
  assert.equal(cat.hardBlocked, true);

  const matchCheck = evaluateStandingRules({
    toolName: "browser_request_credential_fill",
    meta: { category: "credential_injection" },
    rules: [{ id: "r1", enabled: true, toolName: "browser_request_credential_fill", category: "credential", predicates: {} }],
  });
  assert.equal(matchCheck.matched, false);
  assert.equal(matchCheck.hardBlocked, true);
  assert.equal(matchCheck.hardBlockCategory, "credential");

  const req = buildWebCredentialApprovalRequest({
    args: { url: "https://portal.uni.edu", entryId: "cred-1", fieldTypes: ["username", "password"] },
    candidateEntries: [{ id: "cred-1", label: "Uni", provider: "builtin", usernameHint: "st***@uni.edu" }],
  });
  assert.equal(req.approvalCategory, "credential_injection");
  assert.equal(req.pendingToolAction.category, "credential_injection");
  assert.equal(req.pendingToolAction.promotionEligible, false);
  assert.equal(req.pendingToolAction.hardBlocked, true);
});

test("workspace-vault-core & edge-storage-core: single-flight Google OAuth offline refresh & invalid_grant revocation", async () => {
  const now = 1_760_000_000_000;
  let { vault } = upsertVaultSlotRecords(
    createEmptyWorkspaceVault(now),
    [
      {
        slot: "maths",
        accessToken: "ya29.expiring-soon-access-token-123456",
        refreshToken: "1//0refresh-token-maths-secret-xyz",
        authMode: "google_offline",
        expiresInSec: 120, // inside 5-min auto-refresh window
        email: "maths@gmail.com",
      },
      {
        slot: "english",
        accessToken: "ya29.revoked-test-access-token-654321",
        refreshToken: "1//0revoked-refresh-token-english",
        authMode: "google_offline",
        expiresInSec: 120,
        email: "english@gmail.com",
      },
    ],
    { packId: "sbi-po-2027", nowMs: now }
  );

  // Redaction check: summarizeVaultSlotStatuses exposes authMode/hasRefreshToken without secret refreshToken
  const summary = summarizeVaultSlotStatuses(vault, { packId: "sbi-po-2027", nowMs: now });
  const summaryJson = JSON.stringify(summary);
  assert.equal(summaryJson.includes("1//0refresh-token"), false);
  assert.equal(summaryJson.includes("ya29."), false);
  const mathsSum = summary.find(s => s.slot === "maths");
  assert.equal(mathsSum.authMode, "google_offline");
  assert.equal(mathsSum.hasRefreshToken, true);
  assert.equal(mathsSum.autoRefreshEligible, true);

  assert.equal(needsVaultTokenRefresh(vault.packs["sbi-po-2027"].maths, now, WORKSPACE_TOKEN_AUTO_REFRESH_WINDOW_MS), true);

  // Direct refresh helper handles both success and invalid_grant
  const okRefresh = await refreshGoogleOAuthAccessToken({
    refreshToken: "1//0refresh-token-maths-secret-xyz",
    clientId: "cid",
    clientSecret: "csec",
    fetchImpl: async () =>
      new Response(JSON.stringify({ access_token: "ya29.fresh-token-abc", expires_in: 3600 }), { status: 200 }),
  });
  assert.equal(okRefresh.ok, true);
  assert.equal(okRefresh.accessToken, "ya29.fresh-token-abc");

  const badRefresh = await refreshGoogleOAuthAccessToken({
    refreshToken: "1//0revoked-refresh-token-english",
    clientId: "cid",
    clientSecret: "csec",
    fetchImpl: async () =>
      new Response(JSON.stringify({ error: "invalid_grant", error_description: "Token has been expired or revoked." }), { status: 400 }),
  });
  assert.equal(badRefresh.ok, false);
  assert.equal(badRefresh.revoked, true);

  // Edge storage single-flight test: two concurrent resolveVaultedTokensAsync calls -> only ONE refresh HTTP call for maths
  const metaStore = new Map();
  const mockSql = {
    get: (q, k) => {
      if (String(q).includes("FROM workspace_meta")) {
        return metaStore.has(k) ? { value: metaStore.get(k) } : null;
      }
      return null;
    },
    all: () => [],
    run: (q, ...args) => {
      if (String(q).includes("INSERT INTO workspace_meta")) {
        metaStore.set(args[0], String(args[1] ?? ""));
      }
      return { changes: 1 };
    },
  };
  let fetchCalls = 0;
  const storage = createEdgeStateCore({
    sql: mockSql,
    getEnv: () => ({ GOOGLE_CLIENT_ID: "cid", GOOGLE_CLIENT_SECRET: "csec" }),
    getSealKey: async () => "test-edge-storage-secret-32chars!",
    fetchImpl: async (_url, opts) => {
      fetchCalls += 1;
      const bodyStr = String(opts?.body || "");
      await new Promise(r => setTimeout(r, 15));
      if (bodyStr.includes("revoked-refresh-token-english")) {
        return new Response(JSON.stringify({ error: "invalid_grant", error_description: "Revoked" }), { status: 400 });
      }
      return new Response(JSON.stringify({ access_token: "ya29.single-flight-refreshed-999", expires_in: 3600 }), { status: 200 });
    },
  });
  await storage.saveWorkspaceVaultAsync(vault);

  const [r1, r2] = await Promise.all([
    storage.resolveVaultedTokensAsync({ packId: "sbi-po-2027", nowMs: now }),
    storage.resolveVaultedTokensAsync({ packId: "sbi-po-2027", nowMs: now }),
  ]);
  // One call for maths + one call for english = 2 HTTP calls total (not 4!)
  assert.equal(fetchCalls, 2);
  assert.equal(r1.maths, "ya29.single-flight-refreshed-999");
  assert.equal(r2.maths, "ya29.single-flight-refreshed-999");
  // English was revoked -> disconnected & no accessToken in resolved map
  assert.equal(r1.english, undefined);
  const stAfter = await storage.getWorkspaceVaultStatusesAsync({ packId: "sbi-po-2027", nowMs: now + 100 });
  const engAfter = stAfter.find(s => s.slot === "english");
  assert.equal(engAfter.connected, false);
  assert.equal(engAfter.needsReconnect, true);
  assert.equal(engAfter.hasRefreshToken, false);
});

test("server-oauth-mcp: Google Workspace offline OAuth start, state verification, exchange, and popup HTML", async () => {
  const env = {
    APP_URL: "https://workspace.example.com",
    GOOGLE_CLIENT_ID: "google-cid-123",
    GOOGLE_CLIENT_SECRET: "google-csec-456",
  };
  const st = getGoogleWorkspaceOAuthStatus(env);
  assert.equal(st.googleOfflineConfigured, true);
  assert.equal(st.redirectUri, "https://workspace.example.com/auth/callback");

  const start = buildGoogleWorkspaceOAuthStart({ slot: "maths", packId: "sbi-po-2027", loginHint: "u@gmail.com", env });
  const authUrl = new URL(start.url);
  assert.equal(authUrl.searchParams.get("access_type"), "offline");
  assert.equal(authUrl.searchParams.get("prompt"), "consent");
  assert.equal(authUrl.searchParams.get("redirect_uri"), "https://workspace.example.com/auth/callback");
  assert.equal(authUrl.searchParams.get("login_hint"), "u@gmail.com");

  // Wrong nonce rejected & fails closed
  const badState = consumeOAuthState(start.state, "wrong-cookie-nonce");
  assert.equal(badState, null);

  // Matching nonce succeeds once (replay fails)
  const start2 = buildGoogleWorkspaceOAuthStart({ slot: "maths", packId: "sbi-po-2027", loginHint: "u@gmail.com", env });
  const goodState = consumeOAuthState(start2.state, start2.nonce);
  assert.ok(goodState);
  assert.equal(goodState.kind, "workspace_google");
  assert.equal(goodState.slot, "maths");
  assert.equal(consumeOAuthState(start2.state, start2.nonce), null);

  const ex = await exchangeGoogleWorkspaceOAuthCode({
    code: "auth-code-789",
    env,
    fetchImpl: async url => {
      if (String(url).includes("oauth2.googleapis.com/token")) {
        return new Response(
          JSON.stringify({
            access_token: "ya29.offline-init-token",
            refresh_token: "1//0persistent-refresh-token",
            expires_in: 3599,
          }),
          { status: 200 }
        );
      }
      return new Response(JSON.stringify({ email: "maths@gmail.com", name: "Maths Slot" }), { status: 200 });
    },
  });
  assert.equal(ex.accessToken, "ya29.offline-init-token");
  assert.equal(ex.refreshToken, "1//0persistent-refresh-token");
  assert.equal(ex.email, "maths@gmail.com");

  const html = renderOAuthCallbackHtml(true, {
    kind: "workspace_google",
    slot: "maths",
    packId: "sbi-po-2027",
    email: "maths@gmail.com",
    hasRefreshToken: true,
  });
  assert.match(html, /WORKSPACE_OAUTH_SUCCESS/);
  assert.equal(html.includes("ya29."), false);
  assert.equal(html.includes("1//0persistent"), false);
});

test("server-edge & server-browser: /credentials CRUD, single-use Passkey challenge, and live-origin CDP injection", async t => {
  const edge = createLocalEdgeRouter({ dbPath: ":memory:", workspaceAuthSecret: "unit-test-vault-secret-32-bytes!" });
  const app = express();
  app.use(express.json());
  app.use("/api/edge", edge.router);
  const srv = app.listen(0, "127.0.0.1");
  await new Promise(resolve => srv.once("listening", resolve));
  t.after(() => new Promise(resolve => srv.close(resolve)));
  const port = srv.address().port;
  const baseUrl = `http://127.0.0.1:${port}/api/edge`;

  const originHeader = `http://127.0.0.1:${port}`;

  // Bootstrap passcode session
  const bootRes = await fetch(`${baseUrl}/auth/bootstrap`, {
    method: "POST",
    headers: { "Content-Type": "application/json", Origin: originHeader },
    body: JSON.stringify({ passcode: "test-passcode-123" }),
  });
  assert.ok(bootRes.status === 200 || bootRes.status === 201);
  const setCookie = bootRes.headers.get("set-cookie") || "";
  const cookieHeader = setCookie.split(";")[0];

  // Create credential with invalid TOTP -> 400
  const badTotp = await fetch(`${baseUrl}/credentials`, {
    method: "POST",
    headers: { "Content-Type": "application/json", Origin: originHeader, Cookie: cookieHeader },
    body: JSON.stringify({
      label: "Bad TOTP",
      allowedOrigins: ["https://portal.uni.edu"],
      username: "u",
      password: "p",
      totpSecret: "INVALID!1",
    }),
  });
  assert.equal(badTotp.status, 400);

  // Create valid credential
  const createRes = await fetch(`${baseUrl}/credentials`, {
    method: "POST",
    headers: { "Content-Type": "application/json", Origin: originHeader, Cookie: cookieHeader },
    body: JSON.stringify({
      label: "Campus Login",
      allowedOrigins: ["https://campus.uni.edu"],
      username: "alex@uni.edu",
      password: "MySecretPassword987",
      totpSecret: "JBSWY3DPEHPK3PXP",
    }),
  });
  assert.equal(createRes.status, 201);
  const createJson = await createRes.json();
  const credId = createJson.entry.id;
  assert.equal(JSON.stringify(createJson).includes("MySecretPassword987"), false);
  assert.equal(JSON.stringify(createJson).includes("JBSWY3DPEHPK3PXP"), false);

  // Server-side internal lookup retrieves full secret for CDP injection
  const lookup = await edge.getCredentialEntryForServerAsync({ entryId: credId, targetUrl: "https://campus.uni.edu/auth" });
  assert.equal(lookup.ok, true);
  const fullEntry = lookup.entry;
  assert.equal(fullEntry.username, "alex@uni.edu");
  assert.equal(fullEntry.password, "MySecretPassword987");

  // Approval challenge works cleanly & fails closed when un-enrolled
  const chRes = await fetch(`${baseUrl}/credentials/approval-challenge`, {
    method: "POST",
    headers: { "Content-Type": "application/json", Origin: originHeader, Cookie: cookieHeader },
    body: "{}",
  });
  assert.equal(chRes.status, 200);
  const chJson = await chRes.json();
  assert.equal(chJson.ok, true);
  assert.equal(chJson.passkeyRequired, true);
  assert.equal(chJson.enrollmentRequired, true);
  assert.equal(chJson.passkeyCount, 0);

  // Verify verifyCredentialApprovalPasskey rejects missing/forged assertions
  const forged = await edge.verifyCredentialApprovalPasskey({ headers: { host: `127.0.0.1:${port}` } }, { challenge: chJson.challenge, id: "missing" });
  assert.equal(forged.ok, false);

  // BrowserSessionRuntime injectCredentialsIntoSession: live href spoofed -> blocked BEFORE Input.insertText!
  const tmpProfiles = fs.mkdtempSync(path.join(os.tmpdir(), "aikb-cred-inj-"));
  t.after(() => fs.rmSync(tmpProfiles, { recursive: true, force: true }));
  const bRt = createBrowserSessionRuntime({ profilesRoot: tmpProfiles, sessionStore: edge });

  const insertedTexts = [];
  let mockedLiveHref = "https://phishing.attacker.example/login";
  const mockCdp = {
    send: async (method, params) => {
      if (method === "Runtime.evaluate") {
        const expr = String(params?.expression || "");
        if (expr === "location.href") return { result: { value: mockedLiveHref } };
        if (expr.includes("el.focus()")) return { result: { value: true } };
        return { result: { value: true } };
      }
      if (method === "Input.insertText") {
        insertedTexts.push(params?.text || "");
      }
      return {};
    },
  };

  const blockedInj = await bRt.injectCredentialsIntoSession("mock-sess", {
    url: "https://campus.uni.edu/login",
    allowedOrigins: fullEntry.allowedOrigins,
    entry: fullEntry,
    username: fullEntry.username,
    password: fullEntry.password,
    cdpOverride: { cdp: mockCdp, cdpSessionId: "tab-1" },
  });
  assert.equal(blockedInj.ok, false);
  assert.match(blockedInj.error, /allowedOrigins/i);
  assert.equal(insertedTexts.length, 0);

  // Now live tab is on matching exact origin -> injects username + password + TOTP via CDP without returning secrets!
  mockedLiveHref = "https://campus.uni.edu/auth";
  const otp = await generateTotpCode(fullEntry.totpSecret);
  const okInj = await bRt.injectCredentialsIntoSession("mock-sess", {
    url: "https://campus.uni.edu/auth",
    allowedOrigins: fullEntry.allowedOrigins,
    entry: fullEntry,
    username: fullEntry.username,
    password: fullEntry.password,
    totp: otp.code,
    fieldTypes: ["username", "password", "totp"],
    cdpOverride: { cdp: mockCdp, cdpSessionId: "tab-1" },
  });
  assert.equal(okInj.ok, true);
  assert.equal(okInj.zeroExposure, true);
  assert.deepEqual(okInj.fieldsInjected, ["username", "password", "totp"]);
  assert.deepEqual(insertedTexts, ["alex@uni.edu", "MySecretPassword987", otp.code]);
  assert.equal(JSON.stringify(okInj).includes("MySecretPassword987"), false);
  assert.equal(JSON.stringify(okInj).includes(otp.code), false);

  await bRt.dispose();

  // Delete entry removes from vault
  const delRes = await fetch(`${baseUrl}/credentials/${encodeURIComponent(credId)}`, {
    method: "DELETE",
    headers: { Origin: originHeader, Cookie: cookieHeader },
  });
  assert.equal(delRes.status, 200);
  const listAfter = await fetch(`${baseUrl}/credentials`, { headers: { Cookie: cookieHeader } });
  const listJson = await listAfter.json();
  assert.equal(listJson.entries.length, 0);
});

test("Phase-3 P2 audit: vault normalization strips control chars, refresh enforces timeout and narrows revoked check", async () => {
  const norm = normalizeWorkspaceVaultStore({
    packs: {
      "sbi-po-2027": {
        maths: {
          email: "user\r\n@example.com\x00",
          displayName: "Alice\nBob\x07",
          status: "expired",
        },
      },
    },
  });
  assert.equal(norm.packs["sbi-po-2027"].maths.email, "user@example.com");
  assert.equal(norm.packs["sbi-po-2027"].maths.displayName, "AliceBob");

  // Transient HTTP 400 invalid_request must NOT mark refresh token revoked
  const nonRevoked = await refreshGoogleOAuthAccessToken({
    refreshToken: "1//0valid-refresh-token-should-stay",
    clientId: "cid",
    clientSecret: "csec",
    fetchImpl: async () =>
      new Response(JSON.stringify({ error: "invalid_request", error_description: "Malformed request" }), { status: 400 }),
  });
  assert.equal(nonRevoked.ok, false);
  assert.equal(nonRevoked.revoked, false);

  // Timeout aborts hanging fetch
  const timedOut = await refreshGoogleOAuthAccessToken({
    refreshToken: "1//0valid-refresh-token-timeout-test",
    clientId: "cid",
    clientSecret: "csec",
    timeoutMs: 25,
    fetchImpl: async (_url, opts) =>
      new Promise((_resolve, reject) => {
        opts?.signal?.addEventListener("abort", () => reject(opts.signal.reason || new Error("aborted")));
      }),
  });
  assert.equal(timedOut.ok, false);
  assert.equal(timedOut.revoked, false);
  assert.match(timedOut.error, /timed out|abort/i);
});

