import test from "node:test";
import assert from "node:assert/strict";
import { canAccessMcpApi, resolveMarketplaceConnectStrategy } from "./mcp-helpers";

test("canAccessMcpApi allows unchecked auth state and unlocked sessions", () => {
  assert.equal(canAccessMcpApi(null, { isLocalExpress: true, unlocked: false }), true);
  assert.equal(canAccessMcpApi({ checked: false }, { isLocalExpress: false, unlocked: false }), true);
  assert.equal(
    canAccessMcpApi({ checked: true, needsBootstrap: false }, { isLocalExpress: true, unlocked: true }),
    true
  );
  assert.equal(
    canAccessMcpApi({ checked: true, needsBootstrap: false }, { isLocalExpress: false, unlocked: true }),
    true
  );
});

test("canAccessMcpApi allows unbootstrapped local Express but keeps locked and remote sessions closed", () => {
  assert.equal(
    canAccessMcpApi({ checked: true, needsBootstrap: true }, { isLocalExpress: true, unlocked: false }),
    true
  );
  assert.equal(
    canAccessMcpApi({ checked: true, needsBootstrap: false }, { isLocalExpress: true, unlocked: false }),
    false
  );
  assert.equal(
    canAccessMcpApi({ checked: true, needsBootstrap: true }, { isLocalExpress: false, unlocked: false }),
    false
  );
});

test("resolveMarketplaceConnectStrategy routes curated and public connectors properly", () => {
  assert.deepEqual(
    resolveMarketplaceConnectStrategy({ providerId: "slack", curated: true, oauthConfigured: false, endpoint: "" }),
    { kind: "open_token_drawer", providerId: "slack" }
  );
  assert.deepEqual(
    resolveMarketplaceConnectStrategy({
      providerId: "notion",
      curated: true,
      oauthConfigured: true,
      oauthMode: "oauth21_dcr",
      endpoint: "https://mcp.notion.com/mcp",
    }),
    { kind: "registry_connect", providerId: "notion" }
  );
  assert.deepEqual(
    resolveMarketplaceConnectStrategy({
      providerId: "github",
      curated: true,
      oauthConfigured: true,
      oauthMode: "curated",
      endpoint: "https://api.githubcopilot.com/mcp/",
    }),
    { kind: "curated_oauth_url", providerId: "github" }
  );
  assert.deepEqual(
    resolveMarketplaceConnectStrategy({
      providerId: "context7",
      curated: false,
      oauthMode: "public",
      endpoint: "https://mcp.context7.com/mcp",
    }),
    { kind: "registry_connect", providerId: "context7" }
  );
});
